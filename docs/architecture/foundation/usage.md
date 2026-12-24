# Aina 後端底座：用法

給在底座上加功能的人看。設計的理由在 `rationale.md`，資料表在 `schema.sql`，模組和分層在 `module-map.md`，文件、試算表、資料庫、檔案庫的起點在 `kinds-contract.md`。程式在 `server/src/`，和這份不同時以程式和 `rationale.md` 的 Implementation reconciliation 為準。

## 一句話

所有動作都是一份 `defineAction`。HTTP 是一條泛用路由 `POST /api/actions/:name`，MCP 工具表從同一份名單導出。動作本體拿不到資料庫連線：讀取拿到 `ReadView`，寫入拿到 `WriteTx`，而 `WriteTx` 只能用 `tx.put` 和 `tx.del` 改受追蹤的資料列。committer 在同一個同步 SQLite 交易裡擷取前後內容、蓋版本、檢查衝突、更新全文索引、寫暫存紀錄表。交易提交後，暫存紀錄搬到 `log.db`。

```
HTTP  ─┐                               ┌─ gate.open(session, projectId, need) → Handle（已授權、帶可見範圍）
MCP   ─┼→ invoke(def, session, raw) ───┤
測試  ─┘                               ├─ read:     def.run(view, input)
                                       ├─ write:    commit(handle, meta, basis, tx => def.run(tx, input))
                                       │              └ put/del → 擷取前後 → 蓋 _rev → 衝突檢查 → FTS → _aina_outbox
                                       └─ platform: def.run(ctx, input)   專案狀態、還原點、撤銷、搜尋
                                       提交後 drain：_aina_outbox → log.db（INSERT OR IGNORE，以修改編號為主鍵）
```

## 核心詞彙

- `Session { actor, via }`：一次呼叫的身分。只有 `auth/` 造得出來。`actor` 是 `human`、`agent`（帶 `owner`）或 `automation`（帶 `authorizedBy`）。`via` 是來源，例如 `{ kind: 'mcp' }`、`{ kind: 'app', appId }`。人透過 app 做事時 actor 是那個人。
- `Handle`：`Gate.open` 的產物。拿到它代表授權已經判斷過，裡面帶著角色和可見範圍。沒有其他匯出的方式能拿到專案連線。
- `Rev`：專案時鐘的值。每次寫入交易取一個新值，蓋在每個寫到的列的 `_rev`。讀取回傳 `basis`，就是讀到時的時鐘值。
- `floor`：倒回時設定的下限。列的有效版本是 `max(_rev, floor)`。
- 受追蹤的表：用 `defineTable` 宣告的表。文件的區塊、試算表的格子、節點的標題和位置，各是一列，各有 `_rev`。

## 衝突規則

寫入時帶 `basis`。這次交易寫到的列，加上用 `tx.depend` 登記的列，任何一個的有效版本大於 `basis` 就整次退回 `conflict`，回應裡附上每一列現在的內容。committer 先套用再檢查，所以連帶寫到的列也會被檢查到。

- 兩個人改不同的列，互不影響。
- 改同一列的後者被退回，拿到現在的內容。
- 倒回後 `floor` 大於任何倒回前讀到的 `basis`，舊版本寫入一定被退回。
- 定位函式（試算表的 `addressRange`、文件的 `findSpan`、樹的祖先鏈）自動登記依賴，動作作者不用記得。
- 被刪除的列留著刪除時的版本（`_aina_tombstones`）。用刪除前讀到的 `basis` 寫回同一個主鍵，會和改一列一樣被退回。
- `basis` 比專案目前的時鐘還新是錯的輸入，回 `invalid`，不會被當成「永遠不衝突」。
- 寫到或依賴的列只要有一列屬於呼叫者看不到的節點，整次回 `not_found`。這個檢查在衝突檢查之前，所以 `conflict` 的內容一定是呼叫者看得到的列。

## 表的規則

資料一定要成立的條件，寫在 `defineTable` 的 `rules`，由 committer 對每一次寫入檢查：動作、撤銷，和之後任何新的寫入路徑。規則拿到這一列寫入前後的內容和一個讀取器（看得到整個專案寫入後的狀態，不套可見範圍），回傳錯誤訊息或 `null`。任何一列不成立，整次退回 `not_allowed`。

```ts
// server/src/core/nodes.ts
function noCycle({ before, after }: NodeChange, read: RuleReader): string | null {
  if (!after || after.parent_id === null || after.parent_id === before?.parent_id) return null
  // 從新的父節點往上走，走到自己就是環
  …
}
export const nodesTable = defineTable({ …, rules: [parentExists, noCycle, noOrphans] })
```

一列的內容會寫著別的節點或檔案的編號時，`shown` 寫成 `(row, to) => row`，把這個讀者看不到的拿掉。衝突、撤銷衝突和修改紀錄回傳整列之前都會經過它（rationale 248），範例是 `server/src/kinds/database/tables.ts`。

規則要宣告在「哪張表的改變會破壞它」那張表上。刪掉父節點會讓子節點失去父節點，所以「不能留下孤兒」寫在節點被刪除時（`after` 是 `null`）。試算表的「格子的列欄編號必須在配置裡」同理，寫在配置列的規則：配置寫回後消失的編號上還有格子，就不成立。

撤銷時，沒人動過的列因為規則退回，會變成 `undo_conflict` 的一項，帶 `rule` 說明原因，使用者可以選 `keep`。選 `revert` 硬要還原仍然退回 `not_allowed`。

## 呼叫點 1：改名一個節點，從 HTTP 和 MCP 各呼叫一次

動作只定義一次，在 `server/src/tree/actions.ts`：

```ts
export const renameNode = defineAction({
  name: 'tree.rename_node',
  summary: text.actions.renameNode,
  mcp: { tool: 'rename_node' },
  scope: 'project',
  role: 'use',
  effect: 'write',
  input: z.object({ projectId: ProjectIdSchema, basis: BasisSchema, nodeId: NodeIdSchema, title: TitleSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, title: '京都行程' },
  run(tx, input) {
    const node = tx.node(input.nodeId)               // 看不到或不存在 → not_found
    tx.put(nodesTable, { ...node, title: input.title })
    return shape(tx.node(input.nodeId))
  },
})
```

網頁送出：

```http
POST /api/actions/tree.rename_node
Cookie: aina_login=<登入代碼>
Origin: https://aina.example
Content-Type: application/json

{ "projectId": "prj_…", "nodeId": "nd_…", "title": "每日行程", "basis": 12 }
```

Agent 送出的 MCP 呼叫：

```json
{ "name": "rename_node",
  "arguments": { "projectId": "prj_…", "nodeId": "nd_…", "title": "每日行程", "basis": 12,
                 "reason": "使用者要求改名", "task_id": "rename-pass", "model": "claude-sonnet-5" } }
```

兩邊共用輸入 schema（MCP 的 inputSchema 由它加上 `reason`、`task_id`、`model`、`dry_run` 導出）、權限需求、reason 規則、`invoke` 裡唯一的授權和交易流程、`run` 本體，以及 committer 的版本檢查和紀錄。不同的只有身分從哪裡來和結果怎麼渲染。Agent 少了 `reason` 會在 `invoke` 被擋下，錯誤附上 `example`。

## 呼叫點 2：新增一個動作

要碰的檔案：

| 檔案 | 改什麼 |
|---|---|
| `server/src/<模組>/actions.ts` | 新增一個 `defineAction` 並匯出 |
| `server/src/registry.ts` | 名單加一行。漏加時 `registry.test.ts` 會掃檔案系統找到它並失敗 |
| `server/src/<模組>/<模組>.test.ts` | 行為測試 |
| `server/src/core/text.ts` | 介面文字 |

不用碰：HTTP 路由、MCP 工具表、權限表、紀錄、搜尋索引、撤銷。契約測試會自動對新動作跑一次「範例通過 schema、HTTP 和 MCP 各跑一次、沒權限和不存在的回應逐位元組相同」。

## 呼叫點 3：只授權 A 專案的 token 讀 B 專案的節點

```ts
test('只授權 A 的 token 讀 B 的節點，回應和專案不存在逐位元組相同，B 的檔案沒被打開', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const a = await w.createProject(ann, '旅行安排')
  const b = await w.createProject(ann, '資產管理')
  await w.ok(ann.session, 'tree.create_node', { projectId: b, basis: 0, parentId: null, kind: 'doc', title: '帳戶' })
  w.reopen()                                          // 關掉所有專案連線，從乾淨的狀態開始數

  const agent = w.agent(ann, 'Rakazo')
  const scoped = w.agentSession(agent, { projects: [a] })

  const real = await w.http(scoped, 'projects.get', { projectId: b })
  const ghost = await w.http(scoped, 'projects.get', { projectId: w.unknownProjectId() })
  expect(real).toEqual(ghost)
  expect(w.openCount(b)).toBe(0)
})
```

測試不啟動 HTTP 伺服器。`w.http` 用 Hono 的 `app.request()`，`w.mcp` 用 SDK 的 `InMemoryTransport`，`w.invoke` 直接呼叫轉接器呼叫的同一個函式。資料是暫存資料夾裡真的 SQLite 檔。

## 人怎麼登入

人用 cookie，Agent 用 `Authorization: Bearer`。請求帶 `Authorization` 時只看 token，不看 cookie。`/mcp` 只接受 Bearer。

- 登入狀態存在 aina.db 的 `logins`，cookie `aina_login` 裝的是隨機代碼，資料庫只存雜湊值。cookie 是 `HttpOnly`、`SameSite=Lax`、不設 `Domain`。這個請求的 `Origin` 是 `https://` 時加 `Secure`，所以同一台伺服器用 HTTPS 和區網 HTTP 兩個網址開都能登入。用 HTTPS 的網址打開時，名稱是 `__Host-aina_login` 和 `__Host-aina_sso`，網頁所在的子網域不能替 Aina 塞 cookie（決定 13）。
- 登入成功時另外設 `aina_device`（`Path=/auth`、`HttpOnly`、`SameSite=Strict`，400 天）：這個瀏覽器登入過哪些帳號。帶著它的密碼嘗試另外計次，陌生人打錯不會讓本人等（rationale 第 83 條）。
- 閒置 30 天或登入滿 180 天就失效，數字在 `auth/logins.ts` 的 `loginPolicy`。帳號停用後下一個請求就失效，因為每次都經過 `humanSession()`。
- 每個請求的 `Host` 都要是 Aina 被打開的網址之一，GET 也一樣：有設定網址（設定 `origins`，環境變數 `AINA_ORIGIN`，可以好幾個）時是那些網址的主機，沒設定時是 `localhost`、`127.0.0.1`、`[::1]` 加上實際監聽的埠。不符回 403 和說明怎麼加網址的純文字，擋 DNS rebinding。只有 `/healthz` 不檢查。代理要原樣轉送 `Host`，`X-Forwarded-Host` 一律不讀。
- GET、HEAD 以外沒帶 `Authorization` 的請求一定要帶 `Origin`，而且是上面那些網址之一。兩個檢查都在 `adapters/http.ts` 開頭的中介層，新路由不用自己做。不符或沒帶回 403 `bad_origin`。
- 來源位址預設是連線的位址。放在反向代理後面時設 `proxies`（環境變數 `AINA_TRUSTED_PROXIES`，幾層代理的數字，或代理的 IP／CIDR 清單），才會讀 `X-Forwarded-For`。
- 每個回應都有 CSP（`script-src 'self'; style-src 'self'`，沒有 inline）、`frame-ancestors 'none'`、`X-Content-Type-Options: nosniff` 和 `Referrer-Policy: same-origin`。伺服器頁面的樣式和程式在 `/auth/page.css`、`/auth/page.js`。
- 失效的 cookie 會收到 401 和清除 cookie 的 `Set-Cookie`。

還沒有身分時的端點，在 `adapters/http.ts`，不是動作：

| 端點 | 做什麼 |
|---|---|
| `GET /auth/methods` | `{ password, passkey, sso, ssoOnly }`：全站有沒有開密碼登入、這個網址能不能用 passkey、SSO 的名稱（`{ name }`，沒設定時 null）、是不是只允許 SSO。只允許 SSO 時前兩個是 false |
| `POST /auth/password` | `{ username, password }`。成功 200 並設定 cookie；帳號不存在、密碼錯、帳號停用都回同一個 401 `invalid_credentials`；次數用完或驗證排隊已滿回 429 `throttled` 加 `Retry-After`，這時密碼沒有被驗證；全站關掉密碼登入回 403 `password_login_disabled`。密碼在比對前轉成 NFKC |
| `POST /auth/passkey/options` | passkey 登入的挑戰（`PublicKeyCredentialRequestOptionsJSON`），5 分鐘內有效。挑戰是伺服器簽過的，不存在資料庫，所以不限次數。不能用 passkey 時 404 |
| `POST /auth/passkey` | 瀏覽器的 `credential.toJSON()`。成功 200 並設定 cookie；不認得的 passkey 404 `unknown_credential`；驗證失敗 401 `passkey_failed`，同一位址失敗太多次回 429。每個挑戰只能用一次 |
| `GET /auth/login/<代碼>` | 一次性登入連結的確認頁，不會用掉連結 |
| `POST /auth/login/<代碼>` | 用掉連結，設定 cookie，303 導回 `/` |
| `GET /auth/setup/<代碼>` | 建立第一個管理員的表單（伺服器產生的 HTML） |
| `POST /auth/setup/<代碼>` | 表單送出：`username`、`displayName`、`timezone`（選填）。成功時設定 cookie，303 導回 `/`；欄位錯誤回 422 和附錯誤說明的表單 |
| `GET /auth/invite/<代碼>` | 接受邀請的表單：顯示名稱，加上密碼或 passkey 其中一種。全站關掉密碼登入時只有 passkey |
| `POST /auth/invite/<代碼>` | 用密碼接受：`username`（邀請沒指定時）、`displayName`、`password`、`timezone`。成功 303 導回 `/`，新帳號還沒有專案。名稱已有人用時回 422，每張邀請最多回答 5 次，之後作廢；關掉密碼登入時回 403 |
| `POST /auth/invite/<代碼>/passkey/options`、`…/passkey` | 用 passkey 接受：先拿建立 passkey 的挑戰（帶帳號欄位，這一步不查名稱），再送 `credential.toJSON()`；名稱已有人用時這一步回 409，同樣計入 5 次 |
| `GET /auth/reset/<代碼>`、`POST /auth/reset/<代碼>` | 重設連結：設新密碼（`password`），或走 `…/passkey/options` 和 `…/passkey` 新增一把 passkey。完成後原本的密碼、所有 passkey、所有 SSO 連結（包括以前解除的）、所有登入和認得的瀏覽器都清掉，只留新設的那一種，並寫進帳號安全紀錄。產生連結的管理員已不是啟用中的管理員時連結失效。關掉密碼登入時只能用 passkey |
| `POST /auth/sso/start` | `{ purpose: 'login', returnTo?, timezone }`，或 `{ purpose: 'link' }`（要已經登入）。回 `{ ok, url }`，由頁面自己前往 `url`；同時設 10 分鐘的 `aina_sso` cookie（`SameSite=Lax`；HTTP 時只送到 callback，HTTPS 時是 `__Host-` 開頭，一定要送到整個網址）。身分服務連不上回 503 `sso_unavailable`，沒有設定 SSO 回 404 |
| `POST /auth/invite/<代碼>/sso`、`POST /auth/reset/<代碼>/sso` | 用 SSO 接受邀請（帶帳號欄位）或完成重設，回應同上 |
| `GET /auth/sso/callback` | 身分服務導回來的網址。成功 303 到 `returnTo`、`/settings/login`（連結）或 `/`（邀請和重設）。失敗 303 回出發的頁面，帶 `?sso=<原因>`，原因是 `auth/sso.ts` 的 `SsoFailure`。停用、不在群組（包括靠群組建立帳號後離開的人）、被名冊關掉都是同一個 `not_allowed` |


`/app/<名稱>/` 底下是 Agent 寫的 APP（決定 26）。它不讀登入 cookie，除了發頁面的那一刻：

| 位址 | 用途 |
|---|---|
| `GET /app/<名稱>/…`、`GET /app/<名稱>/preview/<第幾版>/…` | APP 的頁面。瀏覽器直接打開時是外框頁，在 iframe 裡時是 APP。沒登入時走 `/open-app?to=<路徑>`，登入後回來 |
| `POST …/_aina/api/<動作>` | 標了 `app` 的動作。`Authorization: Bearer <頁面的憑證>`，回應和 `/api/actions` 相同 |
| `POST …/_aina/renew` | 換一把新的憑證，回 `{ token, expiresIn, fileKey, page }` |
| `GET …/_aina/me`、`POST …/_aina/error` | 打開的人是誰；APP 自己回報的錯誤 |
| `GET …/_aina/file/<頁面>/<期限>/<簽章>/<檔案>/<版本>` | 檔案庫的一個檔案，版本 `0` 是目前的。自己資料夾裡的都可以，其他的要宣告 `files: true`。`?download` 是下載 |
| `PUT …/_aina/uploads/<上傳>?offset=<位置>` | 上傳的一段，最多 4 MB。由 `files.start_own_upload` 開始，檔案進 APP 自己的資料夾（決定 25） |
| `GET …/_aina/p/<鑰匙>/<檔案>` | 這一版的程式、樣式和圖片 |

其他路由一律拒絕 `Origin: null`，和不是頁面導覽的跨站請求。每個 `/app/` 的回應都從 `adapters/apps.ts` 的 `handle` 送出並蓋上 `adapters/app-policy.ts` 的標頭，新增路由時不用自己加。

Agent 還沒有 token 時用下面三個位址連接（決定 18）。它們不讀 cookie，沒有 `Origin` 也收，因為 `curl` 不會送；瀏覽器送來的 `Origin` 不對時照樣拒絕。內容最大 4 KB。

| 位址 | 用途 |
|---|---|
| `GET /connect.md` | 給 Agent 讀的步驟：先選 OAuth 或裝置授權，再照著做。裡面的網址就是讀它時用的網址。`?l=ja` 指定語言 |
| `POST /api/connect` | 表單 `name`、`system`。回 RFC 8628 的 `device_code`、`user_code`、`verification_uri`、`verification_uri_complete`、`expires_in`、`interval`。`verification_uri_complete` 是這個申請自己的網址 `/connect/代碼`。欄位不對回 400 `invalid_request`，太多次回 429 加 `Retry-After` |
| `POST /api/connect/token` | 表單 `grant_type`、`device_code`。回 `access_token`、`token_type`、`mcp_url`，有到期日時加 `expires_in`。其他回 400：`authorization_pending`、`slow_down`、`access_denied`、`expired_token`（也包括不存在）、`invalid_grant`（已經交出過） |

支援 MCP OAuth 的 Agent，和只收 MCP 網址的工具，走 OAuth 的授權碼加 PKCE（決定 43）。下面的網址都是打開 Aina 的那一個。`/mcp` 和 `/oauth/register` 和上面一樣，沒有 `Origin` 也收，`Origin` 不對時拒絕。

| 位址 | 用途 |
|---|---|
| `/mcp` | 沒有 token 或 token 無效時回 401，`WWW-Authenticate: Bearer resource_metadata="…"`，帶了無效的 token 時加 `error="invalid_token"` |
| `GET /.well-known/oauth-protected-resource`、`…/oauth-protected-resource/mcp` | RFC 9728 |
| `GET /.well-known/oauth-authorization-server` | RFC 8414。其他 `/.well-known/…` 一律 404 |
| `POST /oauth/register` | RFC 7591。JSON `redirect_uris`（`https:` 或本機的 `http:`）、`client_name`（選填）。回 201 和 `client_id`。登記的內容就在 `client_id` 裡，伺服器不存。不收的導回網址會丟掉，回應只列收下的，一個都不剩才回錯誤。不合的回 400 `invalid_redirect_uri` 或 `invalid_client_metadata`。內容最大 6 KB |
| `GET /oauth/authorize` | `response_type=code`、`client_id`、`redirect_uri`、`state`、`code_challenge`、`code_challenge_method=S256`。302 到 `/connect/代碼`。申請有問題時回 400 的網頁（太多次是 429 加 `Retry-After`），不導回 `redirect_uri`。`redirect_uri` 的主機和 Aina 任何一個網址相同、或 `Sec-Fetch-Dest` 不是 `document` 時也一樣。使用者同意後才導回 |
| `POST /api/connect/token` | 表單 `grant_type=authorization_code`、`code`、`client_id`、`redirect_uri`、`code_verifier`。成功的回應同上。對不上、過期或用過都是 400 `invalid_grant`。內容最大 6 KB |

連結無效、已用過、過期，或建立管理員時已經有帳號，回應都是同一個 404 頁面，逐位元組相同。次數限制的鍵和數字在 `auth/limits.ts`。

產生連結：

```sh
bun run --cwd server login-link ann      # 伺服器執行中也能用，15 分鐘內有效，只能用一次
bun run --cwd server reset-link ann      # 重設連結，24 小時內有效，只能用一次
```

全新的資料夾第一次啟動時，啟動紀錄會印出建立管理員的連結。已經有帳號之後不再印。

帳號的動作（只有人能用，不在 MCP 工具表）：

| 動作 | 輸入 | 輸出 |
|---|---|---|
| `account.me` | `{}` | `{ username, displayName, isAdmin, timezone, notice }`。`notice` 是還沒確認過的重設（`{ kind, by, device, ip, at }`），沒有時是 null |
| `account.logout` | `{}` | `{}`，目前這個 cookie 失效 |
| `account.list_logins` | `{}` | `{ logins: [{ id, device, ip, createdAt, lastUsedAt, current }] }`，最近用過的在前 |
| `account.logout_others` | `{}` | `{ ended }`，目前這個以外的登入全部失效 |
| `account.end_login` | `{ loginId }` | `{ logins }`，那一台登出後剩下的。別人的登入回 `not_found` |
| `account.update_profile` | `{ displayName, timezone }` | 同 `account.me` |
| `account.security` | `{}` | `{ sso, hasPassword, passwordLogin, rpId, userHandle, passkeys: [{ id, credentialId, name, createdAt, lastUsedAt }] }`；`rpId` 是 null 時這個網址不能用 passkey。`sso` 是 `{ name, only, link }`，沒有設定 SSO 時 null；`link` 是 `{ label, linkedAt, lastUsedAt, managed }` 或 null |
| `account.set_password` | `{ currentPassword?, newPassword }` | `{ ended }`。已經有密碼時要附目前的密碼；其他裝置的登入全部失效 |
| `account.remove_password` | `{}` | 同 `account.security`。最後一種登入方式不能移除 |
| `account.passkey_options` | `{}` | 建立 passkey 的挑戰 |
| `account.add_passkey` | `{ credential }`（`credential.toJSON()`） | 同 `account.security`，名稱是目前登入的裝置 |
| `account.rename_passkey` | `{ passkeyId, name }` | 同 `account.security` |
| `account.remove_passkey` | `{ passkeyId }` | 同 `account.security` |
| `account.unlink_sso` | `{}` | 同 `account.security`。最後一種登入方式不能解除。連結走 `POST /auth/sso/start` |
| `account.security_log` | `{}` | `{ events: [{ id, kind, by, device, ip, label, at }] }`，最新的在前，最多 200 筆。`by` 是 `self`、`admin`、`idp`（帶當時的名稱）或 `server`。沒有動作能改或刪 |
| `account.dismiss_notice` | `{}` | `{}`，`account.me` 的 `notice` 變回 null |

移除密碼時結束所有用密碼開的登入，移除 passkey 時結束用那一把開的，解除 SSO 時結束用 SSO 開的，目前這個登入留著。

管理動作（`admin.*`，宣告 `adminOnly`：只有啟用中的管理員看得到，其他人不論送什麼輸入都回 `not_found`）。管理員在介面上看不到別人的專案內容，但能用重設連結接管任何帳號；每次重設、停用、啟用都會寫進對方的帳號安全紀錄：

| 動作 | 輸入 | 輸出 |
|---|---|---|
| `admin.list_users` | `{}` | `{ users: [{ id, username, displayName, isAdmin, disabled, disabledBy, sso, hasPassword, passkeys, createdAt, lastSeenAt }], resetLinks: [{ id, userId, username, displayName, createdBy, createdAt, expiresAt }], invites: [...] }` |
| `admin.create_invite` | `{ username: string \| null, isAdmin }` | `{ path, expiresAt }`，`path` 只回這一次，7 天內有效 |
| `admin.revoke_invite` | `{ inviteId }` | `{}` |
| `admin.create_reset_link` | `{ userId }` | `{ path, expiresAt }`，24 小時內有效。停用的帳號不能產生 |
| `admin.revoke_reset_link` | `{ linkId }` | `{}`，寫進對方的帳號安全紀錄 |
| `admin.set_disabled` | `{ userId, disabled }` | `{}`。停用時登入立刻失效，給他的重設和登入連結作廢，Agent token 在停用期間回 401；不能停用自己。對身分服務停用的帳號（`disabledBy: 'idp'`）再停用一次，會改成由管理員停用，身分服務就不能恢復它 |
| `admin.set_admin` | `{ userId, isAdmin }` | `{}`。至少留一位啟用中的管理員 |
| `admin.settings`、`admin.update_settings` | `{}`、`{ passwordLogin }` | `{ passwordLogin }`。要關掉時，這個網址必須能用 passkey 或有設定 SSO，而且每個啟用中的帳號都要有 passkey 或 SSO 連結，否則回 `not_allowed` 並列出還沒有的人。關掉後伺服器指令的一次性連結仍然可以用 |
| `admin.sso` | `{}` | `{ sso }`：身分服務、群組、只允許 SSO 的狀態、還沒連結的帳號、SCIM 的網址、token 的產生者和最後使用時間、token 是不是只能停用（`limited`）、名冊人數、被拒絕停用的人。沒有設定時 null。不含任何密鑰 |
| `admin.set_sso_only` | `{ only }` | 同 `admin.sso`。打開時，目前這個登入必須是 15 分鐘內用 SSO 開的，否則回 `not_allowed` |
| `admin.issue_scim_token` | `{}` | `{ token, endpoint }`，`token` 只回這一次，舊的立刻失效 |
| `admin.revoke_scim_token` | `{}` | `{}` |

測試 SSO 用 `testing/idp.ts` 的 `startIdp()`：真的 HTTP 和簽章，行為照 Pocket ID v3.3.0，可以弄壞 ID token、加 claim、換掉 userinfo 的回應、換金鑰、停機、變慢，`idp.sync()` 照 Pocket ID 的順序送 SCIM。用 `createWorld(undefined, { origins: [site], sso: idp.config({ group: 'family' }) })` 接上。

### SCIM

`/scim/v2` 是給身分服務用的 SCIM 2.0，線路格式在 `adapters/scim.ts`，規則在 `auth/directory.ts`。只接受管理頁產生的 token（`aina_scim_…`），這個 token 不能呼叫其他端點，Agent token 也不能呼叫 SCIM，兩邊都回 401。

- `Users`、`Groups`：GET（`filter` 只支援 `userName`、`externalId`、`displayName` 的 `eq`，`startIndex`、`count`）、POST、PUT、PATCH、DELETE。另有唯讀的 `ServiceProviderConfig`。
- 使用者的 `externalId` 必填、不能改，而且要等於 OIDC 的 `sub`。
- `active: false` 和 DELETE 立刻停用連結過的帳號。會停用最後一位啟用中的管理員時回 409，不停用任何人，管理頁顯示是誰。
- `active: true` 恢復身分服務停用的帳號，但不恢復管理員身分。
- token 綁定產生時的 issuer。產生它的人不再是啟用中的管理員時，讓人啟用或加入名冊的請求回 403，停用照常。
- PATCH 略過 Aina 不用的屬性，其他操作照常生效。

測試裡的 `w.user()` 和 `w.humanSession()` 會建立真的登入狀態，`w.login(userId)` 回傳 cookie 代碼。

## 成員、Agent 和 token

`members.*` 和 `agents.*` 都是 `humanOnly`、不在 MCP 工具表；`projects.rename`、`projects.set_icon`、`projects.retire_draft` 在 MCP 上：前兩個給擁有者的 Agent 用，最後一個給建立草稿的 Agent 用。沒有權限、專案不存在、看不到的 Agent 一律回 `not_found`。這些動作只讀寫 aina.db，每一筆改動在同一個交易裡排進 `event_outbox`，之後寫進專案的 log.db，所以專案紀錄看得到誰加了誰、改了什麼角色。

| 動作 | 輸入 | 輸出 |
|---|---|---|
| `members.list` | `{ projectId }` | `{ you, owner, memberAgents, members: [{ userId, username, displayName, role }] }`。成員都看得到。AI 夥伴的設定在 `projects.list` 的 `agentAccess: { mine, owner }`，只給人 |
| `members.add` | `{ projectId, username, role }` | 同 `members.list`。只有擁有者；帳號名稱要完整（大小寫不分），不存在和停用的帳號回同一個 `not_allowed`。已經是成員的退回，改角色用 `members.set_role` |
| `members.set_role`、`members.remove` | `{ projectId, userId, role? }` | 同 `members.list`。下一個請求生效，包括這個人的 Agent |
| `members.leave` | `{ projectId }` | `{}`。擁有者不能離開，要先移交 |
| `members.transfer` | `{ projectId, userId }` | `{}`。對方要已經是成員；原擁有者改成「開發」 |
| `members.set_agent_access` | `{ projectId, access: 'write' \| 'read' \| 'private' }` | `{ agentAccess: { mine, owner } }`。任何成員都能設定，管他自己全部的 AI 夥伴；擁有者的設定管專案裡所有的 AI 夥伴。實際權限取兩者較嚴的（[決定 41](../../decisions/41-agent-access.md)） |
| `members.set_member_agents` | `{ projectId, allowed }` | 同 `members.list`。擁有者決定成員能不能帶自己的 Agent，預設關。關掉時成員的 Agent 下一個請求就被拒，再打開就回來 |
| `members.notices` | `{}` | `{ notices: [{ projectId, projectName, role, addedBy, at }] }`：別人把你加進、你還沒按「知道了」的專案。移交後原擁有者自己的那筆不算 |
| `members.dismiss_notice` | `{ projectId }` | `{}` |
| `members.candidates` | `{ query? }` | `{ people: [{ userId, username, displayName, image? }], more }`：這台伺服器上啟用中的其他帳號，一次最多 30 個，`more` 說還有沒有。沒給 `query` 時常一起用專案的在前；給了就只留顯示名稱或帳號名稱含有它的，帳號名稱完全相同的排最前。只給登入的人，AI 夥伴、APP、自動化和檢視連結的訪客都叫不到（[決定 60](../../decisions/60-pick-people.md)） |
| `projects.rename`、`projects.set_icon` | `{ projectId, name, ignoreSimilar? }`、`{ projectId, icon }` | 專案資料。擁有者本人，或擁有者對這個專案可以寫入的 Agent，草稿和使用中都一樣。Agent 改名和建立草稿用同一個相似名稱檢查（`actions/similar.ts`），排除這個專案自己 |
| `projects.retire_draft` | `{ projectId }` | 專案資料。草稿的擁有者或建立它的 Agent |
| `agents.list` | `{}` | `{ mcpUrl, agents: [{ id, name, system, canCreateProjects, canBrowse, createdAt, tokens }] }`，只有自己的 Agent。`system` 是它自己回報的執行環境，手動建立的是 `null` |
| `agents.create`、`agents.update` | `{ name }`、`{ agentId, name, canCreateProjects, canBrowse }` | `{ id }`、`{}`。建立和用瀏覽器都預設開啟 |
| `agents.revoke` | `{ agentId }` | `{}`。所有 token 失效 |
| `agents.issue_token` | `{ agentId, name, projects: 'all' \| ProjectId[], expiresAt }` | `{ tokenId, token, mcpUrl }`，`token` 只回這一次，資料庫只存雜湊 |
| `agents.revoke_token` | `{ tokenId }` | `{}`，下一個請求就回 401 |
| `agents.open_connection` | `{ code }` | 一個連接申請：`{ name, system, code, ip, requestedAt, expiresAt, stage }`。`stage` 是 `waiting`、`approved`（Agent 還沒來拿 token）、`connected` 或 `refused`。`returnsTo` 是同意後瀏覽器會回到的網站，用 prompt 連接的是 null。沒有這個代碼、過期、被別人處理過都是同一個 `not_found`；猜錯太多次回 `not_allowed` |
| `agents.approve_connection` | `{ code, agent: { agentId } \| { name }, expiresAt }` | 同上，多一個 `returnUrl`：帶授權碼、要導回去的網址，用 prompt 連接的是 null。全部成功或什麼都沒做。同一個人再按一次不會多建，只換一個新的授權碼 |
| `agents.refuse_connection` | `{ code }` | 同上 |

`mcpUrl` 是設定的第一個網址加 `/mcp`。Token 列表的「最近使用」記錄來源（`MCP` 或 `API`、IP、User-Agent 的第一段），同一個來源十分鐘內只寫一次。

## 文件

Agent 用 Markdown 讀寫，網頁編輯器用區塊 JSON，存在同一張表，每個頂層區塊一列（`kinds-contract.md`）。

```ts
const doc = await w.ok(agent, 'doc.read', { projectId, nodeId })            // { basis, markdown, blocks: [{ id, start, end }] }
await w.ok(agent, 'doc.replace_span', { projectId, nodeId, basis: doc.basis,
  find: '第二天去嵐山。', replace: '第二天去奈良。', reason: '使用者改了行程' })
await w.ok(agent, 'doc.insert_blocks', { projectId, nodeId, basis: doc.basis,
  afterBlockId: doc.blocks[0].id, markdown: '## 午餐\n\n吃湯豆腐。', reason: '…' })
```

- 每塊各自有版本。Agent 拿舊的 `basis` 改別人剛改過的那一塊會回 `conflict`；改另一塊照常成功。
- 讀了原樣寫回：什麼都不寫、不留紀錄。
- 用文字或位置找到的區塊會被 `tx.depend`：結構改過（那一塊被刪了）之後，用舊位置插入會被退回。
- 存不下的形狀（顏色、底線、`javascript:` 連結、太大的區塊）回 `invalid`，`issues` 說明哪裡、為什麼。

## 其他常見呼叫

```ts
// 讀取：effect 'read'，不開寫入交易。回傳的 basis 是之後寫入要帶的版本
await w.ok(session, 'projects.get', { projectId })

// 撤銷一筆（changeId）或整組（groupId，從 history.list_changes 拿，例如 'task:chg_…'）。
// 有衝突時不寫入，回 undo_conflict 列出衝突；帶 resolutions 再呼叫一次
await w.invoke(session, 'history.undo', { projectId, groupId, reason: '…' })
await w.invoke(session, 'history.undo', {
  projectId, groupId,
  resolutions: [{ table: '_aina_nodes', key: [nodeId], choice: 'keep' }],   // 或 'revert'
})

// 倒回整個專案：只有擁有者，只有人。回傳 before，倒回到它就是反悔
await w.ok(session, 'timemachine.rewind', { projectId, pointId })

// 看某個還原點當時的樹（唯讀）
await w.ok(session, 'timemachine.tree_at', { projectId, pointId })

// 用畫面平常的讀取動作讀當時的內容，再把這一份換回去（決定 35）。只有人，basis 用看的時候拿到的
const { basis } = await w.ok(session, 'timemachine.node_at', { projectId, pointId, nodeId })
await w.ok(session, 'timemachine.read_at', { projectId, pointId, action: 'doc.blocks', input: { nodeId } })
await w.ok(session, 'timemachine.restore_node', { projectId, pointId, nodeId, basis })
```

實際程式裡呼叫的是同一個函式 `aina.invoke(def, session, input)`，`w.ok` 和 `w.invoke` 只是依名稱找到 `def`。

### Agent 寫的網頁

```sh
git clone http://agent:<token>@localhost:3000/git/<專案>.git   # 帳號隨意，密碼是 Agent token，要「開發」以上
```

| 網頁網址上的路徑 | 做什麼 |
|---|---|
| `POST /_aina/api/<動作>` | 標了 `app` 的動作。`projectId` 由伺服器填。`Origin` 一定要是這個網頁自己的網址 |
| `GET /_aina/me` | 現在是誰、是不是預覽、能不能寫 |
| `GET /_aina/files/<檔案>/<版本>` | 檔案庫的檔案，要宣告 `files: true` |
| `POST /_aina/error` | 執行時的錯誤，`get_app` 看得到 |
| `GET /_aina/open`、`GET /_aina/enter` | 登入：出發，和帶著代碼回來 |
| 其他 | 建好的檔案，或網頁的 HTML |

測試用 `server/src/testing/apps.ts`：`serveWorld()` 開一個真的 HTTP 伺服器，`checkout()` 用真的 git，`visitor()` 照瀏覽器的方式登入網頁。

### 內容種類常用的幾個擴充

- **要先非同步算好才寫的動作**：寫入動作加 `prepare(view, input, ctx)`（可以 `await`，在交易外；`ctx` 有 `principal`、`handle` 和 `services.files`、`exports`、`apps`），回傳值是 `run(tx, input, prepared)` 的第三個參數。試算表的 `edit_sheet` 用它跑伺服器上的 Univer 和重算公式。準備時讀到的東西在交易前被別人改了，衝突檢查照常退回。
- **替專案存東西在 `data.db` 外面**：刪除專案時要跟著走（決定 36）。`aina.db` 的表在自己的 `store/*.ts` 匯出 `ProjectRows`，加進 `store/belongings.ts` 的 `projectRows`；漏掉時 `belongings.test.ts` 會失敗，`projects/delete.test.ts` 的 `full()` 也要替它放一列。`dataPaths` 多一個位置時，`places` 沒寫會編譯不過。記憶體裡或別的程式裡還拿著專案的東西時，寫一個 `forget(專案)`，填進 `app.ts` 的 `keepers`；新的服務沒填會編譯不過。別的程式（終端機、瀏覽器）會寫的位置，在 `places` 標 `by`，由它的 `forget` 刪，aina 不走進去。
- **會清掉很多內容的寫入**：寫入動作加 `restorePointBefore(view, input)`，回傳 `true` 時先建一個自動還原點再寫。寫入被退回或什麼都沒改時，那個點會拿掉。資料庫帶 `discard: true` 刪除欄位、改型態或換選項時用它。
- **算出來的值**（公式結果、縮圖之類）：`defineTable({ derived: true, … })`。沒有版本、不記紀錄、不撤銷，寫入仍受可見範圍檢查。內容撤銷後由種類自己重算。
- **讀上傳的檔案**：平台動作和 `prepare` 用 `ctx.services.files.read(handle, { fileId, version? }, { maxBytes })`，拿到路徑和 `stream()`。版本的內容不會變，所以可以慢慢讀。檔案怎麼上傳和下載見 `kinds-contract.md` 的「檔案庫」。
- **新節點的初始內容**：`registerNodeInit(kind, (tx, nodeId) => …)`，在 `registry.ts` 註冊，`tree.create_node` 在同一個交易裡呼叫。
- **紀錄要寫給人看的說明**：`tx.detail({ change: '<種類>', … })`，`history.list_changes` 回傳在 `detail`（太長時摘要裡沒有，帶 `changeId` 查才有，[決定 62](../../decisions/62-agent-feedback.md)）。種類先加進 `core/change.ts` 的 `ChangeDetail`，並在 `detailAudience` 寫誰讀得到：只談這個節點內容的（試算表的 `sheet`：改了哪些格、插入或刪除哪些列欄）給 `everyone`，看得到這筆修改的 Agent 就讀得到；會帶出別的節點或成員的給 `people`。只有「開發」以上才該知道的給 `developers`（Agent 也算）或 `developing_people`（不含 Agent，例如誰暫停了它、它連得到哪些網站）。
- **編輯器問「變了沒」**：`view.changedAt(nodeId)` 回這個節點最後被改的版本（含倒回）。
- **樹變了沒**：`view.treeChangedAt()` 回樹最後被改的版本，只給看得到全部節點的人；其他讀者拿到的是 `basis()`。網頁每 2 秒用 `projects.versions` 問一次。

## 瀏覽器

- Agent 的七個工具是 `browser_open`、`browser_read`、`browser_act`、`browser_screenshot`、`browser_devtools`、`request_help`、`request_approval`。預設開啟。主人用 `agents.update` 關掉後工具表裡沒有它們，直接呼叫回 `not_found`；只讀的專案裡也是 `not_found`。`browser_open` 的 `app` 用 Agent 自己的身分打開專案裡的 APP（[決定 17](../../decisions/17-browser-devtools.md)）；`/_aina/` 底下的答案和人拿到的是同一段程式（`adapters/apps.ts` 的 `serve`），要改就改那裡。
- 畫面是 `GET /api/browser/live/<專案>` 的 WebSocket：文字是狀態，二進位是 JPEG。只收人的登入，要有正確的 `Origin`，權限收回就斷線。
- 瀏覽器只能連公開的網址，和管理員在設定開放的內網位址（`admin.open_address`）。測試用的本機網站從伺服器的 `AINA_BROWSER_ALLOW_PRIVATE` 放行，寫 `主機:埠`。
- 範圍、威脅和部署見 `docs/decisions/11-browser.md`。

## 終端機

- AI 夥伴的六個工具是 `run_command`、`check_command`、`read_file`、`write_file`、`edit_file`、`copy_file`，要「開發」。參數照 pi 的名稱（決定 30）。`run_command` 最多等 `waitSeconds` 秒，還沒結束就回編號，用 `check_command` 接著等或停止。
- 輸出每次只回還沒讀過的部分，太長留頭尾，重複的行合併，完整的用 `all: true` 拿。被擋下的連線列在 `blocked`，附上請誰允許什麼。
- 畫面是 `GET /api/terminal/live/<專案>` 的 WebSocket，檢查和瀏覽器的相同。權限收回就斷線，那個人的 shell 也會結束。
- 測試：`server/src/terminal/host.test.ts` 真的跑指令，macOS 用 `sandbox-exec`，Linux 要在有那七項 capability 的容器裡跑（`AINA_TERMINAL_TEST=1`）。
- 專案有 APP 時，第一次用到就把 repo 放在 `~/app`（`terminal/checkout.ts`）。裡面的 git 連 `http://aina.internal/app.git`：專案的代理認得這個名稱，交給 `terminal/door.ts` 核對指令的鑰匙，再由 `serveGit`（`actions/terminal.ts`）重新檢查權限並交給 `adapters/git.ts`。要改 git 的規則，改 `apps/` 和 `adapters/git.ts`，兩邊一起生效。
- `pnpm` 走同一扇門的 `/npm/`，由 `serveNpm` 交給 `apps/packages/mirror.ts`（決定 32）。鑰匙在代理的帳號密碼裡，因為 pnpm 下載壓縮檔時不帶 `Authorization`。拒絕的原因用 `door_answer` 的 `note` 寫進指令的輸出，pnpm 自己只印狀態碼。
- 離線就有的套件是 `app-kit/package.json`。加一個就改那裡，跑 `bun install`，映像和 Mac 都會有。
- 測試：`terminal/door.test.ts` 是真的指令配假的 aina，`work-in-place.test.ts` 是真的 aina 配假的終端機程式，`web/scripts/verify-work-in-place.ts` 是全部真的。
- 範圍、隔離和部署見 `docs/decisions/16-terminal.md` 和 `30-work-in-place.md`。

## 撤銷和分組

- 修改紀錄有三個讀法。Agent 的 `history.list_changes` 預設只給摘要，帶 `changeId` 或 `groupId` 才給改前改後，回應有大小上限和 `next`（`history/digest.ts`）。人的畫面要整列時用 `history.read_changes`，只要最近改了什麼用 `history.recent`，這兩個沒有 MCP 工具。
- 分組：同一個身分、同一個 `task_id`（或都沒帶）的連續修改，每筆和上一筆相隔在 24 小時（沒帶 `task_id` 是 10 分鐘）內就是同一組。兩個 Agent 用同一個 `task_id` 不會併成一組，同一個字串隔超過 24 小時再用也是新的一組。組的編號是 `task:<第一筆修改編號>` 或 `auto:<第一筆修改編號>`，從 `history.list_changes` 拿。
- 撤銷整組時，每一列從最新那筆修改往回逐筆比對：這一列必須剛好是那筆修改留下的內容才往回退一步。別人夾在組內兩筆修改之間的修改也算衝突，不會被默默還原。
- Agent 刪除看得到的節點時，底下不給 Agent 看的節點跟著進垃圾桶。不擋下來，因為擋下來等於告訴 Agent 底下有東西。Agent 的回應和它讀到的紀錄，和刪除一個沒有隱藏子節點的節點完全一樣；人讀到的那筆修改帶 `detail: { change: 'hidden_along', nodes }`，網頁顯示「連帶 N 個不給 Agent 看的節點」。撤銷這筆，整個子樹一起回來。數字在寫入時算（`changes/committer.ts` 的 `hiddenAlong`），早就在垃圾桶裡的不算。
- 讀修改紀錄、還原點和還原點當時的樹要「使用」以上，「檢視」的人看不到歷史。
- 事件的 `detail` 用 `change` 區分種類，誰讀得到寫在 `core/change.ts` 的 `detailAudience`。Agent 讀不到成員和 Agent 進出的事件。它讀得到的修改仍然寫著是誰改的：看得到內容的 Agent 也看得到那段內容的作者，沒改過內容的成員不會出現。新增一種事件要在那張表加一行，否則編譯不過。
- Agent 撤銷時只看得到、也只會撤銷它看得到的列。看不到的列不出現在 `undo_conflict`，也不會被改。

## 錯誤

- 沒有權限、不存在、身分上限不夠用的動作（例如 Agent 呼叫 `retire_project`），一律回同一個 `not_found`。MCP 工具表只列這個身分的上限用得到的工具。
- 未預期的例外回 `{ code: 'internal', message: '伺服器發生錯誤' }`，HTTP 500。完整訊息和堆疊只寫在伺服器紀錄，不回給呼叫者。
- 搜尋的結果先套可見範圍才取 `limit`，回傳不含分數。排序只看標題和查詢字串本身。
