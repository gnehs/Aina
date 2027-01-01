# 設計理由：Aina 後端底座

## Problem

Aina 要讓人（網頁）、Agent（MCP）、之後的 app（SDK）和 cron、webhook 改同一份專案資料。每一筆修改都要過同一套權限，留下同一種紀錄，能撤銷，能偵測衝突，也要能跟著整個專案倒回。限制來自規格第 2、8、11、13 節和 `docs/decisions/`：每個專案一個 `data.db`，加一個不會倒回的 `log.db`，跨兩個檔沒有原子交易。沒有權限一律回「找不到」，管理員看不到內容。倒回後舊版本一定失效。runner 碰不到 `projects/`。難的地方在於這些規則碰的是同一個點，也就是一次寫入。只要它們分散在各個動作裡，每多一個動作就多一個忘記的機會。

## Usage (caller's view)

見 `usage.md`。三個呼叫點：同一份 `defineAction` 導出的 HTTP 和 MCP、新增一個動作要碰的檔案、不啟動 HTTP 的隔離測試。

## Shape

**資料結構先行。** 四個核心型別決定其餘的一切。

1. `Session { actor, via }`：有品牌，只有 `auth/` 造得出來。`Actor` 是 `human`、`agent`（帶 `owner`）、`automation`（帶 `authorizedBy`）的窮舉聯集，每種非人類的身分都綁著一個人，那個人的權限就是上限。app 不是一種 Actor：人透過 app 做事時，actor 是那個人，`via` 是 `{ kind: 'app', appId }`。`invoke`、`Gate.open` 都要求 `Session`，沒帶身分的呼叫寫不出來。
2. `Handle`：唯一拿得到專案連線的東西，只有 `Gate.open` 產生，內部呼叫純函式 `decide()`。`storeOf` 只開放給 `changes/`、`snapshots/`、`fts/`，由分層測試強制。handle 帶著 `Visibility`，`ReadView` 的每次讀取都經過它，kind 拿不到 raw SQL。需要擁有者的能力要求擁有者的 handle，忘了檢查會編譯不過（實際型別見 Implementation reconciliation 第 14 條）。
3. `TableDef` 和受追蹤的資料列：內容只能經由 `tx.put` 和 `tx.del` 改變。每張表宣告一次主鍵、所屬節點和選用的搜尋文字。committer 是唯一蓋版本的地方：擷取前後內容、蓋 `_rev`、檢查衝突、更新全文索引、寫暫存紀錄表，對所有內容種類只有一份程式。
4. `Rev` 和 `floor`：版本的單位是受追蹤的列。衝突規則只有一條：寫到的列和登記為依賴的列，任何一個的有效版本 `max(_rev, floor)` 大於 `basis` 就整次退回。倒回把 `floor` 設成新的時鐘值，所以手上拿著倒回前版本的人一定被擋下。

**資料流。** 轉接器把線路格式解析成原始物件，加上 Session，交給 `invoke`。`invoke` 依動作的 wire schema 驗證輸入，檢查 Agent 的 `reason`，依 `scope` 開 handle，再依 `effect` 分派：`read` 拿 `ReadView`，`write` 在 `commit` 的同步交易裡跑 `run(tx, input)`，`platform` 拿到平台能力（專案狀態、還原點、撤銷、搜尋）。committer 在同一個 SQLite 交易裡做完擷取、蓋版本、衝突檢查、FTS、暫存紀錄。提交後 drain 把暫存紀錄以 `INSERT OR IGNORE` 依修改編號搬進 log.db 再刪除。驗證只在 `invoke` 前端做一次，裡面信任型別。

**單一寫入者靠的是同步交易。** `bun:sqlite` 是同步的。寫入交易是一個不含 `await` 的函式，在 Bun 的單執行緒裡別的請求插不進來。每個專案只有一條連線，不需要 mutex。倒回的換檔也寫成同步，同一個 JS turn 內完成 drain、checkpoint、關閉、rename、重開。runner、browser 不開這些檔案，只透過平台 API。

**崩潰與重複。** 每個中斷點都收斂。提交前當機，什麼都沒寫。提交後當機，暫存紀錄還在，重開時 drain。搬到 log.db 後當機，修改編號是主鍵，重搬被忽略。換檔途中當機，journal 記著準備好的新檔雜湊，啟動時比對 `data.db` 的雜湊判斷換檔是否完成。還原點裡沒有殘留的暫存紀錄，因為建立前先 drain，換檔前再清空一次。

**節點種類。** 新增一種節點是一個資料夾，加上共用清單裡的幾行（實際位置見 Implementation reconciliation 第 35 條）。

**生命週期。** 狀態轉換寫成一張表。封存的專案 `Gate.open(..., { mode: 'write' })` 回 `read_only`，讀取和搜尋照常。改狀態寫 aina.db，事件在同一個交易寫進 aina.db 的 `event_outbox`，再搬到專案的 log.db，和內容修改同一套保證。

**時光機。** 還原點藏在介面後面：建立、列出、取出某個時間點的唯讀資料、倒回、刪除。內容依頁切塊去重加 zstd，存在 `snapshots/points.db`（決定 15-8，實作見 Implementation reconciliation 第 61 條），清單和每個影像的雜湊在 log.db。倒回先建一個 `before_rewind` 還原點，反悔就是倒回到那一點。自動還原點由排程建立和清理（第 62 條）。

**搜尋。** FTS5 在 data.db，和內容同一個交易更新，跟著倒回一起動。中文在 JS 先做雙字切分，查詢走同一個函式。跨專案搜尋只對 `gate.readable(session)` 的 handle 查詢，看不到的專案不會被打開。「不給 Agent 看」的節點由 handle 的可見範圍過濾，連標題都不出現。

**migration。** 三套各自只能新增：aina、project、log。內容種類各自帶自己的一套（`project.<kind>`），平行開發時編號不會撞。`migrations.lock.json` 記下每個已發布檔的雜湊，檔案被改或被刪時測試失敗。有未套用的 migration 時，先把那個檔複製到 `data/pre-migration/`，成功才套用，保留最近 3 份。

**測試。** `invoke` 是一個普通的 async 函式。`createWorld()` 用暫存資料夾建出真的 aina.db、data.db、log.db。HTTP 用 Hono 的 `app.request()`，MCP 用 SDK 的 `InMemoryTransport`，都不開網路。`decide()` 用表格測試窮舉。強制終止用環境變數指定的終止點，在子程序裡 `SIGKILL` 自己，再由父程序重開檢查不變式。

## Synthesis decision

依 `docs/decisions/04-foundation-design.md`。

四個模型各交一份底座設計，由獨立評審逐項打分：候選 1（Patch）27 分、候選 2（ChangeSet）26 分、候選 3（受追蹤表）20 分、候選 4（dispatch）17 分。協調者原本傾向候選 3，因為寫動作的人最不容易出錯。評審指出候選 3 的倒回有破洞並經查證：倒回只把節點版本拉高，寫入比對的卻是格子自己的版本，倒回前讀到的舊版本寫得進去。所以基底採用候選 1，候選 3 的優點用移植保留。

四個候選獨立得出同一個骨架，直接採用：動作只定義一次、身分是偽造不出來的型別、拿連線必經授權、修改和紀錄同交易寫暫存表再搬移、版本取自專案共用的時鐘並以列為單位。

定案的形狀：

1. 動作定義一次。`defineAction` 是唯一的定義，HTTP 泛用路由、MCP 工具、輸入驗證、權限需求、`reason` 規則、試跑都從它導出。動作名單用測試比對檔案系統。
2. 身分是「誰」加「透過什麼」。app 不是 Actor。
3. 拿專案資料只有 `Gate.open` 一個入口，handle 帶著可見範圍，讀取一律經過 view。
4. 版本的單位是受追蹤的列。kind 用 `defineTable` 宣告表，寫入只能用 `tx.put` 和 `tx.del`。這是從候選 1 的 Patch 改過來的地方。
5. committer 是唯一蓋版本的地方。
6. 衝突規則只有一條，先套用再檢查。
7. 依賴由定位函式自動登記。每種有位置定位的 kind 必須附「結構改變後舊位置被退回」的測試。
8. 撤銷是通用的，衝突用值比較。
9. 倒回靠 `floor`，新時鐘取 `max(log.db 最大值, data.db 時鐘) + 1`。換檔前清空暫存紀錄表，換檔寫 journal，啟動時用雜湊對帳。倒回前自動建還原點。
10. 還原點藏在介面後面，第一版完整複製。
11. 紀錄搬移可以重跑。
12. 磁碟分兩個根目錄，`blobs/` 在 `projects/<id>/` 底下。
13. 升級前自動複製。

移植：候選 2 的 committer 統一蓋版本、值比較的撤銷、對每個寫到的列再檢查一次節點可見、倒回的時鐘算法、四個強制終止點的測試。候選 3 的受追蹤列和 `tx.put`、`tx.del`、每個動作的契約測試、「沒權限的專案檔案沒被打開」的斷言、分層規則寫成資料。候選 4 的換檔雜湊對帳。

這一輪不做：防重複寫入的紀錄表、「誰正在編輯」的狀態、徹底清除、解析器。原因見 04。

## Tradeoffs accepted

- 我們接受寫入交易必須同步，換來不需要鎖的單一寫入者。代價是大量匯入會卡住事件迴圈，匯入要分批寫入。
- 我們接受建立還原點在唯一的連線上同步執行，換來快照和最後一次提交完全一致。1 GiB 的專案第一個還原點約停 8 秒，之後每個約 1.5 秒（第 61 條的量測）。
- 我們接受「先套用再檢查」，換來連帶寫到的列也受衝突檢查。代價是衝突時要回滾已經做的寫入，成本只有一次 SQLite 回滾。
- 我們接受 `basis` 是單一個時鐘值，而不是每列各帶一個版本，換來動作的輸入形狀簡單。效果相同：一列在讀取後被改過，它的 `_rev` 一定大於讀取時的時鐘。
- 我們接受 log.db 比 data.db 晚一點（drain 在提交後），換來寫入路徑只開一個檔案。
- 我們接受 FTS 放在 data.db、會跟著倒回，換來索引永遠和內容一致。

## Alternatives considered

- **每個動作手寫 HTTP 路由和 MCP 工具，共用一個 service 函式。** 每個動作三個地方要同步，權限和 reason 規則靠每個 service 記得。輸給名單導出。
- **候選 1 原本的 Patch。** 每種內容寫自己的讀寫集合和反轉。撤銷、衝突、紀錄的正確性分散在每個 kind 的 Patch 裡。受追蹤的列把這些收回 committer，kind 只宣告表。
- **SQLite trigger 或 session extension 自動抓修改。** 動作作者的介面更小，但行為藏在資料庫裡，依賴（A1 位置依賴列欄配置）表達不了。
- **節點級的單一版本號。** 人在試算表一角打字就會讓 Agent 在另一角的寫入全部退回。
- **倒回時逐列改寫版本號。** 候選 3 的破洞就在這裡：只改了節點的版本。`floor` 一個值讓所有列一次失效，不必擔心漏掉哪張表。

## Implementation reconciliation

實作時每次偏離設計都記在這裡，說明為什麼共用契約仍然成立。程式在 `server/src/`，和這份文件不同時以程式為準。

編號接在 Synthesis decision 的 1 到 13 後面，和它們不重複，引用時寫「第 N 條」。新的一條接在目前最大的編號後面，不要另起一組，也不要重用刪掉的編號。

**型別和授權**

14. `Handle<'owner'>` 改成 `Handle<Mode, Role>`。Mode 有 `read`、`write`、`manage` 三種。`write` 遇到封存專案回 `read_only`。`manage` 是擁有者的控制動作（封存、取消封存、倒回、刪還原點），不管專案狀態都能開，否則封存的專案沒辦法取消封存。需要擁有者的服務函式參數寫成 `Handle<'manage','owner'>`，宣告的角色太低會編譯不過，和原設計的保證一樣。
15. Agent 和自動化的角色上限是 `develop`，只有人能當 `owner`。`decide()` 的窮舉測試在 `core/access.test.ts`，2,000 多種組合。admin 旗標完全不參與授權。
16. `humanOnly` 的動作（倒回、刪除還原點）對非人類回 `not_found`，也不出現在 MCP 工具清單。帳號層級的動作用 `availableTo(actor)` 做同樣的事，例如沒有建立權限的 Agent 看不到 `create_project`。
17. 讀取動作的 `run` 多一個參數 `ctx: { project, role }`，`projects.get` 要回傳專案資訊。

**寫入和版本**

18. 一次寫入只帶一個 `basis` 數字，不是每列各帶一個。衝突逐列檢查：每個寫到或依賴的列，`max(_rev, floor) > basis` 就退回。不同列互不影響，所以不需要逐列的 basis。
19. committer 的可見檢查從「改之前節點看得到」改成「改之前節點**碰得到**」：存在，而且 Agent 的情況下它和祖先都沒有 `agent_hidden`，刪除狀態不算。原本的規則會擋掉 `restore_node`，因為被刪的節點在改之前看不到。新增的列仍要求落在看得到的節點上。
20. 不追蹤讀取。依賴只有動作或定位函式明確呼叫的 `tx.depend`。`move_node` 依賴新父節點和它整條祖先鏈。
21. `move_node` 同時處理換父節點和同層排序（`afterId`，null 是排第一個），沒有獨立的 reorder 動作。兩個同時會形成循環的搬移，後到的那個在套用時就看到最新狀態，被「不能搬到自己底下」的規則擋下，不需要靠版本衝突。
22. `AnyTable` 和 `eraseTable()` 把具體列型別抹掉，給 committer 和撤銷用。這樣不需要變異數轉型（variance cast）。

**紀錄和事件**

23. 平台事件（建立、封存、取消封存）寫在 aina.db 的 `event_outbox`，和狀態變更同一個交易，再搬進專案的 log.db。這些事件的 `rev` 是 0。倒回事件的 `rev` 是倒回後的新時鐘值。
24. `restore_journal` 多一欄 `event`，存完成時要寫進 `changes` 的倒回事件。啟動對帳時，若判定換檔已完成，事件和 journal 狀態在同一個 log.db 交易裡寫入。
25. 分組的鍵是身分加 `task_id`（或沒帶），再加時間：每筆和同一組的上一筆相隔在 10 分鐘（沒帶 `task_id`）或 24 小時（帶了）內。組的編號是 `task:<第一筆修改編號>` 或 `auto:<第一筆修改編號>`，不能從 `task_id` 猜，要從 `list_changes` 拿。原本 `task:<task_id>` 會讓兩個 Agent 用同一個字串、或同一個字串隔月再用，都併成一組。「撤銷整組」仍可能比使用者以為的多，網頁要先列出組內的修改再確認。
26. 撤銷是一個 `platform` 動作，內部用 `commit(handle, meta, 'unchecked', …)`。不比版本，只比值。修改收據放在回傳值的 `change`。

**時光機**

27. 多一個動作 `timemachine.tree_at`，把「取出某個時間點的唯讀資料」開放成讀整棵樹。還原點複製出來的檔先套用目前的 migration，自己不再做升級前複製，因為它本身就是暫存的複本。
28. 保留規則是純函式 `snapshots/retention.ts` 的 `retentionDrops(points, now, dayOf)`，「一天」怎麼切由呼叫端傳入，預設 UTC。排程見第 62 條，它用伺服器的時區切日。
29. 封存前自動建一個 `before_retire` 還原點。

**轉接器和 migration**

30. HTTP 是一條泛用路由 `POST /api/actions/<name>`。回應一律是 `{ ok: true, value, change? }` 或 `{ ok: false, error }`。狀態碼：not_found 404、forbidden 403、invalid 422，其他錯誤 409，沒登入 401。沒權限和不存在用的是同一個凍結物件，位元組完全相同。
31. MCP 用 SDK 的低階 `Server`，自己處理 ListTools 和 CallTool。工具的 JSON Schema 由 `z.toJSONSchema` 產生，參數原封不動交給 `invoke`，所以 MCP 和 HTTP 的錯誤訊息一樣。正式環境是無狀態的 Streamable HTTP，每個請求建一個 server。
32. wire 輸入用 strict：多送的欄位會被退回。`reason`、`task_id`、`model`、`dry_run` 只在會修改的動作上接受。`dry_run` 只支援 `write` 類動作。
33. 升級前複製的資料夾命名是 `data/pre-migration/<時間>-<標籤>/<標籤>.db`，同一個標籤保留 3 份。
34. 強制終止點的程式在 `store/failpoint.ts`，committer、drain、換檔共用。

**節點種類**

35. 原設計的 `kinds/registry.ts` 拆成兩處。`core/kinds.ts` 的 `nodeKinds` 是樹接受的節點種類，tree 不能 import `kinds/`。`registry.ts` 的 `trackedTables` 是撤銷和 schema 測試用的表清單。沒有做 `defineKind`，因為這一輪沒有任何 kind 實作，留給第一個 kind 的子代理依需要加。doc、sheet、database 已經在 `nodeKinds` 裡，所以 `create_node` 現在就能建這三種節點，只是還沒有內容表。

**登入**

36. 人的身分多一個欄位 `loginId`：human Actor 是 `{ kind: 'human', userId, loginId }`，和 agent 帶 `tokenId` 同一個做法。登出、登入裝置清單、登出其他裝置都要知道目前是哪一個登入狀態，放在 Actor 上就不會出現「Agent 帶著登入代碼」這種不合法的組合。`humanSession(aina, login, via)` 收的是登入狀態，不是使用者編號，所以每個 human Session 都對得到 `logins` 的一列。測試的 `w.humanSession()` 也建立真的登入狀態。
37. 登入儀式和每個請求分開。儀式（現在只有一次性連結，之後是密碼、passkey、OIDC）驗證憑證後呼叫 `auth/logins.ts` 的 `startLogin()` 建立登入狀態並拿到 cookie 代碼；之後每個請求用 `sessionFromLogin()` 查雜湊、檢查到期，最後進 `humanSession()`。新的登入方式只要寫自己的驗證，結尾呼叫 `startLogin()`。
38. 一次性連結和登入狀態都是 32 bytes 隨機值，資料庫只存 SHA-256。這些值熵夠高，不需要慢雜湊；密碼才需要 argon2id。`login_links.purpose` 沒有 CHECK，之後的重設連結直接加新的值。
39. 一次性登入連結的 GET 只顯示確認頁，按「登入」送出 POST 才用掉並設定 cookie，和建立管理員、邀請、重設連結同一個做法。原本 GET 直接兌換，會自動預覽網址的聊天軟體可能先把連結用掉；現在連結會傳給別人（重設連結），這個代價不再能接受。
40. 建立第一個管理員的表單由伺服器產生 HTML（`adapters/pages.ts`），不靠 `web/`，所以還沒建置前端也能完成第一次設定。文字在 `core/text.ts`。
41. 改變狀態的請求（GET、HEAD 以外）沒帶 `Authorization` 的，一律比對 `Origin`，由 `adapters/http.ts` 開頭的一個中介層統一處理，不再逐個路由記得呼叫（第 89 條）。讀取動作也是 POST，所以也比對。沒帶 `Origin` 或 `null` 視同不符。帶 Bearer 的請求不比對，因為 token 不會被瀏覽器自動帶上，跨站頁面也加不了這個標頭。
42. `last_used_at` 最多 10 分鐘寫一次，不讓每個讀取都寫 aina.db。裝置清單的「最後使用」因此最多差 10 分鐘。
43. 來源位址預設取自連線本身（`Bun.serve` 的 `requestIP`）。放在反向代理後面時要用 `AINA_TRUSTED_PROXIES` 宣告，才會讀 `X-Forwarded-For`（第 84 條）。沒宣告卻收到代理標頭時，位址視為「不知道」：裝置清單不顯示，登入次數也不以位址計，啟動後第一次遇到時在紀錄印一次警告。

**伺服器指令和 aina.db**

44. `login-link` 這類指令是另一個程序，伺服器可能正在跑。底座的「單一寫入者」指的是每個專案的 `data.db` 只有一條連線，靠同步交易不用鎖。aina.db 不靠這個假設：伺服器不快取 aina.db 的任何東西，每個請求重新讀；寫入一律走 `Db.tx` 的 `BEGIN IMMEDIATE`；連線開 WAL 和 `busy_timeout = 5000`。所以第二個程序寫 aina.db 時由 SQLite 的檔案鎖排隊，伺服器下一個請求就讀得到。指令只寫一列 `login_links`，交易很短。
45. 指令不開專案檔，不跑 migration，也不建立 aina.db（`app.ts` 的 `inAinaDb()`）。它在同一個 `BEGIN IMMEDIATE` 交易裡先確認 aina.db 沒有待套用的 migration，再寫入。有待套用的就拒絕，請人先用新版本啟動伺服器。這樣指令不會在伺服器升級途中寫進一個結構不對的資料庫；升級前的複製（`VACUUM INTO`）也是在待套用時才做，所以兩者不會同時發生。
46. 指令分派在 `server/src/cli.ts`，一張指令表，`package.json` 每個指令一行 script 指向同一個入口。之後的重設連結等指令加在表裡。
47. 連結的網址用 `AINA_ORIGIN` 的第一個值，沒設定時是 `http://localhost:<PORT>`。從別台電腦連線時要設定 `AINA_ORIGIN`，否則印出的連結打不開，連線也會被拒絕（第 114 條）。

**底座審查後的修正**

獨立審查找到一批真的漏洞。下面每一條記根本原因和現在的形狀，目的是讓之後照範例寫的人也不會犯同一類錯。

48. 規則跟著資料表走。原本「樹不能有環」「不能搬進自己子孫」只寫在 `move_node` 裡，撤銷把舊值寫回去時不經過動作，於是做得出環，之後沿父節點鏈走的程式無限迴圈，單執行緒的伺服器整個停住。現在 `defineTable` 有 `rules`，committer 對每一列改變（插入、修改、刪除）檢查，任何寫入路徑都逃不掉。規則讀到的是寫入後、未套可見範圍的整個專案（`RuleReader`），只回傳 `core/text.ts` 的固定訊息。樹宣告三條：父節點存在、不成環、刪除時不能留下子節點。`move_node` 裡的檢查拿掉，由規則負責。這取代 `15-9` 為試算表另做 `undoGuard` 的想法：它就是配置表的一條規則。
49. 撤銷遇到規則退回時，沒人動過的列變成 `undo_conflict` 的一項並帶 `rule`，呼叫者可以 `keep`。理由是使用者要的是「能撤銷的都撤銷，不能的告訴我」，而不是整次失敗。呼叫者已經明說 `revert` 的列仍然退回 `not_allowed`。撤銷「建立」遇到別人後來加的子節點，因此是衝突，不會再留下找不到的孤兒。
50. 沿父節點鏈走的程式（`reachable`）記得走過的節點，遇到環丟出錯誤，由 `invoke` 轉成 `internal`。資料壞了是錯誤，不能讓整個行程停住。規則保證新的寫入不會再做出環，這是給舊資料的保險。
51. 撤銷整組改成逐筆倒著比對（決定 04 第 8 點的值比較，套用到每一步）。原本同一列只取組內最早的修改前和最晚的修改後，別人夾在中間的修改在最後那筆之前，比對看不到，會被默默還原。
52. 回應只由呼叫者看得到的資料決定。這是一條原則，不是逐個端點補：committer 先檢查寫到和依賴的每一列都碰得到，才做衝突檢查，所以 `conflict` 的內容不會是隱藏的列；撤銷和修改紀錄經過同一個 `historyView`，看不到的列不存在，Agent 撤銷時只撤銷它看得到的列，`list_changes` 的 `limit` 數的是看得到的修改；還原點的檢視把「現在」碰不到的節點也藏起來；搜尋先套可見範圍才取 `limit`。契約測試對每個動作用 Agent 探測隱藏節點的標題。人看得到所有列，包括已經不存在的節點的列（撤銷「建立」之後），所以「撤銷那次撤銷」做得到；Agent 無法確認不存在的節點當時能不能看，這些列對它不存在，它撤銷不了別人撤銷掉的建立。已知剩下的一點：Agent 撤銷一個節點的建立時，若有人在底下加了隱藏的子節點，回應會說「底下還有其他節點」，Agent 因此知道有隱藏的子節點存在（看不到內容）。
53. 搜尋不回傳分數，排序只用標題和查詢字串本身（標題裡查詢字詞佔的比例）。bm25 的分數用整個索引的統計算，包含已刪除和隱藏的列，分數或依分數的排序都會隨看不到的內容改變。代價是排序比 bm25 粗。FTS 只負責比對，比對到的全部取出再過濾，標題索引的量撐得住；之後索引文件內容時要重新看這裡。
54. 版本檢查的三個洞。`basis` 比目前時鐘大是不合法的輸入，在 committer 開頭退回 `invalid`。被刪除的列在 `_aina_tombstones` 留下刪除時的版本，列不存在時用它比對，所以試算表刪列後用舊位置寫回不會被當成新的一列接受；列重新出現時刪掉這筆，倒回時整張清空，因為新的 `floor` 已經大於所有舊版本。這張表會隨刪除一直長，目前接受，每個刪除過的主鍵一列。寫入動作一定有 `basis`：`defineAction` 的型別要求寫入 schema 有 `basis: BasisSchema`（`actions/define.test.ts` 用 `@ts-expect-error` 釘住），`invoke` 執行期也要求，`commit` 的第三個參數是 `Rev | 'unchecked'`，`'unchecked'` 只給撤銷用，沒有「沒帶就跳過」這條路。
55. 兄弟節點可能共用同一個排序位置：復原和撤銷把節點放回原位，原位可能已經有人。放置節點時，和前一個節點同位置的兄弟一起往後挪，插入不再丟例外；`restore_node` 遇到同位置會給新位置。通用撤銷仍可能留下同位置，排序以 `(pos, id)` 決定，下一次插入時修好。
56. 未預期的例外在 `invoke` 統一記到伺服器紀錄，回應是固定的 `internal`（HTTP 500）。原本 HTTP 回 500，MCP 卻把例外訊息（含檔案路徑）原樣交給 Agent。
57. `Session` 和 `Handle` 一樣有執行期登記。`mintSession` 移到 `core/actor.ts`，鑄造時放進 WeakSet，`Gate.open`、`gate.readable`、`invoke` 和帳號層級的服務都檢查。分層規則限制只有 `auth/` 能 import `mintSession`，分層測試現在也看得到 `import * as`、預設匯入、`export *`、`require()` 和反引號的 `import()`，從算出來的路徑載入模組本身就算違規。
58. `aina.db`、`data.db`、`log.db` 的提交改成 `synchronous = FULL` 加 `fullfsync`。WAL 加 `NORMAL` 的提交不 fsync，斷電後兩個檔各自掉最後幾筆，修改和紀錄對不上，時鐘可能重用同一個 rev。量測：M5 Pro、APFS、系統負載 4 到 5，`createWorld` 裡同一節點連續 `rename_node`（每次經過 invoke，一次寫入有三次提交：data.db、log.db、清暫存紀錄），每種跑 3 次。`NORMAL` 約每秒 4,500 到 5,100 筆，`FULL` 約 2,700 到 3,000 筆，`FULL` 加 `fullfsync` 約 450 到 560 筆。最後一種在 macOS 才真的把磁碟快取寫出去，Linux 忽略 `fullfsync`。強制終止點的 SIGKILL 測不到這件事（作業系統留著已交出的寫入），所以 `crash.test.ts` 直接檢查三個檔的設定。
59. token 的專案限制和「不限」分開存（aina migration 0003 的 `project_scope`）。空的專案清單是一個專案都不能用，原本會變成不限。限定專案的 token 不能建立專案。到期時間不是合法時間時，建立 token 時就拒絕；讀到不合法的到期時間（token、登入、閒置、一次性連結）一律當作已過期，比較統一走 `core/time.ts` 的 `isPast`。
60. 每個身分有角色上限（`ceilingOf`：人是 owner，Agent 和自動化是 develop）。需要的角色超過上限的專案動作，對這個身分不存在：不在 MCP 工具表，呼叫回 `not_found`。`decide()` 用同一個函式。
61. 還原點的儲存換成決定 15-8 的依頁切塊去重加 zstd。和 15-8 不同的地方：
    - **倒回照舊換檔**，不用 `sqlite3 .restore`（15-8 最後一節「併入時的補充」）。取出的檔案頁首第 18、19 位元組寫成 1（rollback journal），準備和 migration 都用 `openDb(path, 'scratch')`（`journal_mode = DELETE`），所以 `incoming/` 不再留下 `-wal` 和 `-shm`。開啟專案時在對帳之後清空 `incoming/`。
    - **頁面影像不用 `serialize()`**。建立時先 drain、對 data.db 做完整的 `wal_checkpoint(TRUNCATE)`（`Db.checkpoint()` 沒做完就丟例外），再逐批讀 data.db 檔案本身。這段是同步的，沒有別人寫 data.db，所以檔案就是最後一次提交的一致影像。取出也逐批寫。記憶體和資料庫大小無關。
    - **雜湊放在 log.db**。`restore_points.sha256` 原本是快照檔的雜湊，現在是頁面影像的雜湊。取出時邊寫邊算，不符就刪掉檔案、回 `not_allowed`（`text.rules.restorePointDamaged`）。倒回先取出並驗證目標，才建 `before_rewind`，所以壞掉的點被拒絕時什麼都沒改。log.db 的雜湊和 points.db 的內容分開存，points.db 的清單壞掉也會被抓到。
    - **先寫 points.db，再寫 log.db**。當機停在中間，points.db 多一個沒列出的點，下次開啟或回收時清掉；不會有列出了卻沒有內容的點。回收以 log.db 的清單為準，同一筆 points.db 交易裡刪掉沒列出的點和沒人用的塊。塊的編號用 `AUTOINCREMENT`，刪掉的編號不會被新塊重用。
    - **points.db 的快取上限**。預設的 `cache_size`（2000 頁，64 KiB 頁就是 128 MiB）加上 `cache_spill` 預設值，讓 1 GiB 專案的第一個還原點在一筆交易裡留著約 450 MiB 的髒頁。改成 `cache_size = -8192`、`cache_spill = 128`（`openPointsDb`）。
    - 檔案雜湊（`sha256File`）改成每次讀 1 MiB，倒回和啟動對帳不再把整個 data.db 讀進記憶體。
    - **（已拿掉）舊格式轉換**。見第 750 條。
    量測（M5 Pro、APFS、load average 3.7 到 4.6，`experiments/restore-points/engine-1gb.ts`，每一步各自一個程序，`/usr/bin/time -l` 的 maximum resident set size）：1 GiB 的資料庫（26 萬列，一半隨機十六進位一半重複文字），第一個還原點 8.4 秒、峰值 71 MiB、points.db 323 MiB；改 100 列後的下一個點 1.5 到 1.7 秒、峰值 62 MiB、多 1.3 MiB；取出 1.8 秒、峰值 69 MiB；串流算整個檔的雜湊 0.38 秒、峰值 20 MiB。同一個檔案用 `serialize()` 要 0.23 秒、峰值 1052 MiB。測試裡的小專案（4.6 MiB 的 data.db）連續 30 個改一個節點的還原點，snapshots/ 共 3.0 MiB。
62. 自動還原點的排程（`snapshots/schedule.ts`）。`main.ts` 啟動時跑一次，之後每 5 分鐘 `tick()`。每個專案：data.db 的時鐘比最新的還原點新，而且最近的 `hourly` 點滿一小時，才建一個 `hourly` 點；接著套用保留規則，刪掉的點立刻回收。判斷用的東西都在 log.db 和 data.db，重啟後照常。時鐘由 `openAina(dir, { now })` 注入，測試不等真的時間。排程是平台自己做事，沒有 Session，所以 `app.ts` 直接把 `stores.get` 交給它，不經過 Gate。一個專案失敗不影響其他專案，錯誤寫進伺服器紀錄。
63. 密碼、passkey、邀請和重設連結都是登入儀式（第 37 條）：各自驗證，結尾呼叫 `startLogin()`。儀式集中在 `auth/web.ts` 的 `createWebAuth()`，HTTP 轉接器只呼叫它。OIDC 照同樣的方式加一組方法。
64. 帳號設定和管理動作需要雜湊密碼、驗證 passkey、產生邀請，但 `actions/` 不能 import `auth/`。這些能力用 `actions/services.ts` 的 `CredentialOps` 型別描述，`app.ts` 把 `auth/` 的實作接進去。動作只拿得到這幾個函式，拿不到 aina.db 的憑證欄位。
65. 密碼登入不論帳號存不存在，都驗證一次 argon2id 雜湊（帳號不存在時用一個固定的誘餌雜湊），回應是同一個 401 `invalid_credentials`，逐位元組相同。停用的帳號也是這個回應。次數限制原本是「失敗後延遲」，在驗證完才記一次，同時送出的幾百個猜測全部被驗證；而且陌生人打錯就能把本人鎖住。現在的設計見第 83 條。
66. passkey 的 RP ID 是 `AINA_ORIGIN` 中第一個瀏覽器允許 WebAuthn 的網址（HTTPS 或 localhost）的主機名稱，沒有的話 passkey 整個關閉：`/auth/methods` 回 `passkey: false`，所有 passkey 端點回 404，登入頁和設定頁說明原因。挑戰值是 32 bytes 隨機值，資料庫只存雜湊（`passkey_challenges`），5 分鐘到期，用 `DELETE … RETURNING` 取出所以只能用一次。驗證時不要求 user verification，`userVerification: 'preferred'`，因為帳號只有這一個因素時也接受沒有螢幕鎖的安全金鑰。最後一種登入方式不能移除；全站關掉密碼登入時，密碼不算一種登入方式。
67. 邀請連結和重設連結都只存 SHA-256，只能用一次。邀請 7 天，存在 `invites`；重設連結 24 小時，存在 `login_links`（`purpose = 'reset'`，第 38 條預留的值）。用 passkey 接受邀請時，帳號編號在產生挑戰時就決定並放進挑戰的 payload，因為 passkey 的 user handle 要在建立前給瀏覽器。完成重設時，不論用密碼還是 passkey，原本的密碼、所有 passkey、所有登入和認得的瀏覽器都清掉，只留新設的那一種（第 87 條）。原本 passkey 重設會留下舊 passkey，等於重設沒有收回任何東西。
68. 停用帳號時同時刪掉這個帳號的所有登入狀態，Agent token 不刪，但每個請求檢查擁有者，擁有者停用期間 token 回 401。重新啟用後 token 恢復，人要重新登入。不能停用自己；取消管理員時至少要留一位啟用中的管理員（同一個交易裡數）。
69. 管理動作（`admin.*`）是帳號層級的動作，宣告 `adminOnly`，所以 `humanOnly`、不在 MCP 工具表，非管理員呼叫在讀輸入之前就回 `not_found`（第 90 條）。它們只讀寫 aina.db 的帳號、邀請、重設連結和設定。「管理員看不到別人的專案內容」只是介面和動作的邊界，不是安全邊界：管理員可以產生任何帳號的重設連結，用它登入那個帳號。我們能提供的是紀錄，不是阻擋（第 87 條）。全站設定只有 `password_login` 一項，存在 `settings` 表，關掉有前提（第 88 條）；之後「只允許 SSO」開啟時也要把它關掉。
70. 伺服器產生的頁面（建立管理員、確認登入、邀請、重設、連結無效）的樣式和程式是兩個外部檔（`/auth/page.css`、`/auth/page.js`），由 `adapters/pages.ts` 產生，顏色對照 `web/` 的變數，不依賴前端建置。這樣 CSP 可以是 `script-src 'self'; style-src 'self'`，不需要 nonce（第 91 條）。全站的 `Referrer-Policy` 是 `same-origin`，不是 `no-referrer`：後者會讓同源的 POST 帶 `Origin: null`，被第 41 條的比對擋掉。網址裡帶代碼的頁面本來就只連到同源的資源，`same-origin` 不會把網址送給別站。

71. 成員和 Agent 的管理集中在 `actions/sharing.ts` 的 `createSharing()`，動作只是薄薄一層。它們讀寫 aina.db，沒有專案交易，所以不經過 committer；改動和事件用 `aina.withEvent()` 在同一個交易裡寫進 `event_outbox`，再 `drainEvents()` 搬到專案的 log.db。權限的檢查仍然是 `Gate.open`：管理動作要 `manage` 加 `owner`，讀成員名單用平台讀取。
72. 加成員送的是完整的帳號名稱，不存在和停用都回同一個 `not_allowed`（`text.rules.noSuchUsername`）。帳號名稱建立後不能改，所以從清單選到的人就是加進去的人，同名也不會認錯。規格要「分享給已經有帳號的人時，直接選名字」，同一個站的人互相知道名稱本來就是設計的一部分，所以登入的人可以用 `members.candidates` 列出和搜尋這台伺服器上啟用中的帳號（[決定 60](../../decisions/60-pick-people.md)）。原本「十分鐘內試錯 10 個名稱就先退回」的節流拿掉了：它防的是用加成員來查帳號名稱，現在直接查得到，擋了只會讓打錯字的人加不了人。查到的人會被加進專案，下次打開 Aina 會看到「誰把你加進哪個專案、什麼角色」（`members.notices`，`members.seen_at` 記看過沒），按「知道了」才消失，也可以自己離開。規格寫的「邀請連結」由管理員的邀請（決定 05）負責，分享視窗只加已經有帳號的人。
73. 移除、降級成員時刪掉 grant，不另外處理 Agent：`decide()` 本來就用主人的角色當 Agent 的上限，所以下一個請求 Agent 也跟著降。擁有者要限制別人的 Agent，見決定 41。管理員沒有特權：成員和 Agent 動作都只看呼叫者自己在專案的角色，`agents.list` 只列自己的 Agent。
74. 一個 Agent 可以有多把 token，每把有名稱、到期、限定專案。規格寫「每個 Agent 一把 token」；多把是為了讓同一個 Agent 在兩台電腦上各用一把，撤銷其中一把不影響另一把。明文只在 `agents.issue_token` 的回應出現一次，`agents.test.ts` 掃整個資料夾的每個檔確認找不到它。
75. Token 最近使用的來源需要用戶端 IP，但 Hono 拿不到 Bun 的 socket。`main.ts` 在 `fetch` 裡呼叫 `aina.rememberClientIp(request, ip)`，`app.ts` 用和登入相同的 `clientAddress()`（第 84 條）換成用戶端位址，再用 `WeakMap` 以 request 為鍵記住，驗證 token 時讀出。來源不變時十分鐘內只寫一次 `tokens.last_used_*`，避免每個請求都寫 aina.db。
76. Agent 建立的專案（規格 §3）：要 `can_create_projects`；草稿最多 5 個；名稱和看得到的專案的雙字重疊達一半時回 `not_allowed` 列出相似專案，Agent 確認後帶 `ignoreSimilar: true` 再建。建立的理由存在 `projects.created_reason`，草稿頁面顯示並標明是 Agent 自稱。擁有者自己改內容、加成員或按「保留」時轉成使用中；30 天自動封存沒做。
77. （已取消）單一節點「不給 Agent 看」的動作。Agent 的權限改成只以專案為單位，見 `docs/decisions/06-agent-access-per-project.md`。
78. 前端新畫面都在新檔案：`ui/share/`（分享視窗、節點頁的 Agent 可見開關、修改紀錄的理由）、`ui/agents/`（Agent 頁），既有頁面只各加一個掛載點。瀏覽器情境在 `web/scripts/verify-members.ts`，用 `@modelcontextprotocol/sdk` 的客戶端走真的 HTTP。
79. 修改紀錄的 `detail` 有型別：`core/change.ts` 的 `ChangeDetail`，每種用 `change` 區分，`detailAudience` 逐種寫誰讀得到。`everyone` 是建立、狀態、改名、圖示、倒回；`people` 是成員和 Agent 的進出、角色、移交。Agent 和自動化讀 `history.list_changes` 時，`people` 的事件整筆不出現，連做這件事的人也不出現，因為 Agent 本來就不能列出專案裡有誰。表的型別是 `{ [K in ChangeDetail['change']]: … }`，新增一種沒寫進去就編譯不過。舊的事件沒有 `change`，`readDetail` 依形狀認出建立、狀態和倒回，認不出的只給人看。內容修改的 `actor` 照舊給 Agent 看：那是這筆內容是誰改的，和成員名單不同。
80. 規格的「檢視：看不到歷史」以前沒守住：`history.list_changes`、`timemachine.list_restore_points`、`timemachine.tree_at` 要的是「檢視」。現在三個都要「使用」，網頁對檢視的人不顯示最近修改、還原點和時光機（`domain.ts` 的 `canSeeHistory`）。
81. Agent 刪除看得到的父節點時，底下隱藏的子樹一起進垃圾桶（審查第 4 項）。拒絕會讓 Agent 知道底下有東西，所以照做。數字由 committer 在寫入時算，不在 `tree.delete_node` 裡算：Agent 的 `tx` 看不到隱藏節點，committer 才看得到整棵樹，而且之後任何把節點丟進垃圾桶的寫入都會經過它。結果記在那筆修改的 `detail`（`hidden_along`，只給人看）。
82. （逐一授權和移出的部分已經被[決定 41](../../decisions/41-agent-access.md) 取代，`agentRole()`、`agent_blocks` 和 `members.unblock_agent` 都拿掉了。「成員可以帶自己的 Agent」這個設定照舊。）規格寫「只有專案擁有者能分享」，Agent 是分享的對象，所以預設只有擁有者的 Agent 進得來（審查第 1 項）。專案多一個擁有者的設定 `projects.member_agents`（預設關）：打開時成員可以從 Agent 頁帶自己的 Agent，角色不超過自己。這條規則寫在 `core/access.ts` 的 `agentRole()`，`decide()`、`members.list`、`agents.list` 都用它，所以關掉設定不刪授權、下一個請求就進不來，再打開就回來。擁有者移出成員的 Agent 時記進 `agent_blocks`，主人自己加不回來，要擁有者用 `members.unblock_agent` 解除。移交和這條合在一起：原擁有者變成「開發」的成員，他的 Agent 就照成員的規則，新擁有者沒打開設定時立刻進不來，打開後回來，上限是原擁有者現在的「開發」。以前「移交後原擁有者的 Agent 降為開發」只是這條規則在設定打開時的樣子。升級時，已經有成員帶 Agent 進來的專案把設定打開，讓那些 Agent 留著，分享視窗用「成員帶進來的」標出來；這個功能剛併入，沒有真的資料要保護，擁有者看到後可以關掉。migration 是 `aina/0007_sharing_controls.sql`，第 72 條的 `grants.seen_at` 也在裡面。

**登入審查後的修正**

登入和帳號管理的安全審查找到 11 個問題。每一條記根本原因和現在的形狀。aina migration 0006 加了這一輪需要的欄位和表。

83. **登入次數限制。** 舊的限制在驗證完才記失敗，所以同時送出的猜測不受限制；而且只以帳號和位址計，陌生人打錯 5 次就能讓本人也等。現在（`auth/limits.ts`、`auth/passwords.ts`）：
    - 先扣次數再驗證。每個鍵是一個會慢慢補回的桶，嘗試一進來就從它的每個鍵各扣一次，扣不到就回 429，不驗證。成功時還回去。
    - 鍵依瀏覽器分。登入成功的瀏覽器拿到一個「認得的瀏覽器」cookie（`aina_device`，`HttpOnly`、`SameSite=Strict`、`Path=/auth`，400 天；aina.db 的 `known_devices` 只存 SHA-256），這是 OWASP 的 device cookie 做法。帶著這個帳號的 cookie 的嘗試只算在自己的桶（10 次，每分鐘補 1 次），陌生人用不到。其他瀏覽器算在帳號名稱（10 次，每 3 分鐘補 1 次，不管帳號存不存在）和位址（100 次，每 10 秒補 1 次，位址不明時不算）。所以陌生人耗光的只是「沒登入過的瀏覽器」的份；本人在登入過的瀏覽器照常登入，在新瀏覽器還有 passkey 和 `login-link` 指令。
    - argon2id 最多同時跑 `min(4, CPU 核心數)` 個，每個 64 MiB。認得的瀏覽器、登入中的人、用連結設新密碼的排在前面；其他的最多 64 個在等，再多就回 429（一秒後重試），也還回次數。成功只清自己這個瀏覽器的桶。
    - 改密碼時驗證目前的密碼另外計（5 次，每分鐘補 1 次），不和登入共用。
    - passkey 登入的挑戰不再存在伺服器，也就不需要限制產生挑戰的次數：挑戰是 16 bytes 亂數加到期時間，用 aina.db 裡的伺服器金鑰做 HMAC。驗證時檢查簽章和期限，再寫進 `spent_challenges` 讓同一個挑戰只能用一次。限制的是驗證失敗：同一位址 30 次，每 10 秒補 1 次。
    - 量測（`adapters/limits.test.ts`，走真的 HTTP 轉接器）：同一個帳號同時 300 個錯誤密碼，驗證了 10 個，290 個回 429；陌生人送 200 個猜測後，本人在登入過的瀏覽器一次就登入，同位址的新瀏覽器回 429；一個位址對 150 個不同帳號噴灑，第 101 個起回 429。
    - **次數存在記憶體，不存 aina.db。** 存進去會讓每一次失敗都寫一次並 fsync（第 58 條），等於把每個猜測變成一次磁碟寫入，攻擊者可以拿來拖慢伺服器。重啟會清空次數，但重啟要主機權限，有主機權限的人不需要猜密碼。認得的瀏覽器存在 aina.db，因為它要活過重啟。記憶體裡的鍵最多 10 萬個，滿了先丟已補滿的。
84. **反向代理。** `AINA_TRUSTED_PROXIES` 宣告前面有誰：數字是幾層代理（取 `X-Forwarded-For` 從右數第幾個），或是逗號分隔的 IP／CIDR（從右邊跳過這些位址，取第一個不在清單裡的）。只信任 `X-Forwarded-For`，不信 `Forwarded`、`X-Real-IP`。沒宣告時不讀任何代理標頭；如果收到了，位址當作不知道，位址的桶不算，只剩帳號和瀏覽器的桶。這比把所有人都當成代理的那一個位址好：後者讓一個人就能把所有人的位址桶用光。
85. **Cookie 的 `Secure`。** 原本依 `AINA_ORIGIN` 的第一個網址決定，用另一個網址（例如區網的 HTTP）連線的瀏覽器會拿到它存不了的 cookie，或在 HTTP 上被送出 HTTPS 的 cookie。現在依這個請求的 `Origin` 是不是 `https://` 決定，登入 cookie 和認得的瀏覽器 cookie 都一樣。
86. **移除登入方式會結束它開的登入。** `logins.method` 記下這個登入是密碼、哪一把 passkey 還是連結開的。移除密碼時結束所有用密碼開的登入，移除 passkey 時結束用那一把開的，目前這個登入留著（人正在設定頁上）。舊的登入沒有記方法，移除任何方式時都一起結束。
87. **重設和帳號安全紀錄。** 管理員能接管任何帳號（第 69 條），這是自架的現實，我們不假裝擋得住。我們做的是讓它留下本人看得到、管理員改不了的痕跡：
    - `security_events` 只新增不修改，記產生和作廢重設連結（誰、何時）、完成重設（用哪個瀏覽器和位址）、新增和移除密碼和 passkey、停用、啟用、設為和取消管理員。本人在帳號設定看得到全部，沒有動作能改或刪。
    - 重設完成後第一次載入會跳出通知，說是哪個管理員產生的連結；關掉後紀錄還在。
    - 重設連結和邀請記下產生的人（`login_links.created_by`）。產生的人不再是啟用中的管理員時，他產生的連結和邀請都不能用；停用或取消管理員時直接作廢他產生的重設連結。伺服器指令產生的連結沒有產生者，不受影響。
    - 管理頁列出所有還沒用掉的重設連結和邀請，任何管理員都能作廢。
    - 完成重設清掉原本的密碼、所有 passkey、所有登入和認得的瀏覽器（第 67 條）。
88. **關閉密碼登入的前提。** 原本管理員可以在沒有 passkey 時關掉密碼登入，把自己和所有人鎖在外面；關掉後邀請和重設頁還能設密碼，造出登不進來的帳號。現在關掉前要兩件事：這個網址能用 passkey（HTTPS 或 localhost），而且每個啟用中的帳號都至少有一把 passkey，否則回 `not_allowed` 並列出還沒有的人。關掉之後，邀請和重設頁只提供 passkey，送密碼的請求回 403。伺服器指令的一次性登入連結照常可用。
89. **Origin 比對變成結構。** 原本每個 `/auth/*` 路由自己呼叫比對，有幾個漏了。現在是 `app.use('*')` 的一個中介層，新的路由不用記得。`adapters/http.test.ts` 列舉 Hono 的所有非 GET 路由，對每一條用跨站、`null`、沒帶三種 `Origin` 送出，全部要回 403 且不設 cookie，所以新加的路由自動被測到。
90. **先決定誰碰得到，才讀輸入。** 原本 `invoke` 先用 schema 檢查輸入，看不到的動作或專案回的是 `invalid` 和欄位說明，和「不存在」不同。現在的順序是：動作對這個身分存不存在（`visibleTo`：`availableTo` 加上 `adminOnly` 要啟用中的管理員）→ 專案範圍的動作只寬鬆地讀出 `projectId` 並 `gate.open` → 最後才完整驗證輸入。`registry.test.ts` 的契約測試對每個動作檢查：看不到它的身分送任何輸入，回應和不存在的動作相同；沒權限的人送壞掉的輸入，回應和不存在的專案相同。成員和 Agent 的動作也在這張名單裡。
91. **安全標頭。** 每個回應都帶 `Content-Security-Policy`（`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`）、`X-Content-Type-Options: nosniff` 和 `Referrer-Policy: same-origin`。登入成功的轉址另外帶 `no-referrer`，讓帶代碼的網址不會跟著轉址出去。前端用到的 ui-sdk 會注入 `<style>`，`web/index.html` 放一個沒有 nonce 的 `<meta property="csp-nonce">`，ui-sdk 就改用 constructed style sheets，CSP 不擋。`bun run --cwd web verify` 把任何 CSP 違規當成主控台錯誤，整個情境失敗。
92. **密碼正規化。** 密碼在雜湊和比對前都轉成 NFKC，長度限制也用 NFKC 之後的長度。輸入法打出的全形英數字（`ＡＢＣ１２３`）和組合字元（`é` 有兩種編碼）在不同裝置上會變成不同的位元組，NFKC 讓它們相同。NIST SP 800-63B 建議 NFKC 或 NFKD；選 NFKC 是因為它同時折疊全形和半形，這是中文使用者最常遇到的差異。代價是改版前用非 NFKC 字元設的密碼會對不上，要重設；目前還沒有正式使用者，所以不做相容的第二次比對。
93. **邀請不能用來查帳號名稱。** 原本拿著一張邀請可以無限次呼叫 passkey 的 options 端點問「這個名稱有沒有人用」，邀請也不會用掉。現在 options 不查名稱；只有真的兌換時才回答「已經有人用了」，每次回答記在 `invites.taken_answers`，第 5 次就作廢這張邀請。

**試算表（sheet）**

> 試算表已經拿掉（決定 86）。這一段和其他條裡關於試算表、衍生表和公式的部分只是紀錄。第 95 到 98 條講的 `changedAt`、`tx.detail`、`prepare` 和 `registerNodeInit` 照舊。

94. **衍生表（試算表的公式結果）。** `defineTable({ derived: true })` 宣告不做版本的表：沒有 `_rev`、不記紀錄、不撤銷、不能 `depend`、不能有 `rules` 或搜尋欄位。寫入仍在同一個交易裡，可見範圍照樣檢查（寫到看不到的節點回 `not_found`）。試算表把公式算出的值放在這裡，因為它是內容的函數，撤銷內容後重算即可；放進受追蹤的表會讓每次重算都變成一筆修改，也讓撤銷和重算互相衝突。`tables.test.ts` 也比對衍生表的欄位和 migration。
95. **每個節點最後被改的時鐘值。** committer 在同一個交易裡維護 `_aina_node_revs(node_id, rev)`，`ReadView.changedAt(node)` 回 `max(rev, floor)`。用途是讓編輯器只問「這個節點變了沒」：試算表每兩秒輪詢一次，比讀整張表便宜。倒回時表跟著 data.db 回去，`floor` 讓讀到的值仍然往前走，所以倒回之後開著的頁面會發現並重新載入。不參與衝突檢查。
96. **紀錄附帶說明。** `tx.detail(value)` 讓動作在寫入當下替這筆修改留一段 JSON（存在既有的 `detail` 欄），列表原樣回傳。試算表用它記下改到的格子的 A1 位址和插入、刪除了哪些列欄，因為 A1 位址只在寫入當下算得出來（之後列會移動），從列的 id 事後推回去不可靠。說明的形狀是 `core/change.ts` 的 `ChangeDetail` 其中一種（試算表是 `change: 'sheet'`），`detailAudience` 決定 Agent 讀不讀得到；`sheet` 只有這張表自己的格子和列欄，給 `everyone`。同一筆修改若也是 Agent 連帶刪了隱藏節點，`hidden_along` 優先；種類的寫入不會刪節點，兩者實際上不會同時出現。
97. **寫入可以先準備。** 寫入動作可以有 `prepare(view, input)`，在交易外、可以 `await`；結果傳給同步的 `run(tx, input, prepared)`。`invoke` 先 `gate.open` 和檢查輸入，跑完 `prepare` 後重新 `gate.open` 一次，準備期間被撤銷的權限仍然擋得住寫入；`basis` 比時鐘新的請求在準備前就退回。試算表的 Agent 寫入用它在伺服器上的 headless Univer 執行操作、取得 mutation、重算公式，再在交易裡套用。準備時讀到的狀態若在交易前被別人改過，衝突檢查照常退回，算好的公式結果則標成過期（見第 100 條）。
98. **節點的初始內容。** `actions/kinds.ts` 的 `registerNodeInit(kind, init)` 讓種類在 `tree.create_node` 的同一個交易裡放入初始內容（試算表放一個空白分頁和它的列欄配置）。`registry.ts` 註冊，所以 `tree/` 不用認識任何種類。
99. **試算表的寫入走「回讀」而不是移植 Univer 的規則（15-9 選項二的變形）。** 瀏覽器在每個 mutation 執行後，用 `kinds/sheet/wire.ts` 的 `capture()` 讀回它影響範圍內的完整狀態（格子、列欄設定、整個分頁的合併、分頁設定、分頁順序），連同 mutation 一起送出。伺服器用同一個檔案從 mutation 的參數重算範圍，只接受剛好覆蓋那個範圍的回讀。這樣合併在插入列時怎麼伸縮、公式參照怎麼改寫，都由 Univer 自己決定，伺服器不用重寫一份規則；Univer 自己的測試就是規則的來源。`oracle.test.ts` 對 15-9 的每個操作比對「伺服器從資料表重建的活頁簿」和「Univer 自己的狀態」。Agent 的寫入用伺服器上的 headless Univer 產生同樣的 mutation，走同一段轉換。
100. **公式結果的新舊。** `calc_state.rev` 記下公式結果對應的時鐘值，比 `changedAt` 舊就要重算。Agent 寫入時算好的結果只在準備之後沒有別人改過這個節點時才存，標成這次寫入的版本；寫入的內容和原本一樣、時鐘沒有前進時，標成原本的版本（`WriteTx.changed()` 回答這一點，否則下一筆別人的修改會剛好用到同一個時鐘值，舊結果就被當成新的）。瀏覽器的寫入不帶公式結果（Univer 把它們標成 `onlyLocal`），瀏覽器載入時一律重算（`CalculationMode.FORCED`）。讀取觸發的重算見第 117 條。
101. **Univer 的 `<style>` 和 CSP。** Univer 會往 `<head>` 加 `<style>`：主題的 CSS 變數、格式刷的游標、文件編輯器的選取樣式，以及它打包的 sonner 在載入時加的一段。CSP 的 `style-src 'self'` 會擋。試算表的 chunk 在 Univer 之前載入 `web/src/ui/kinds/sheet/csp-styles.ts`，把加到 `<head>` 的 `<style>` 改成 constructed style sheet（和 ui-sdk 同一條路），元素本身不進 DOM，`sheet`、`remove()`、之後補上的文字和同 `id` 取代都照 Univer 的預期運作。所以 CSP 不用放寬。實測時沒有看到 Worker、blob URL、`eval` 或 `new Function` 的違規：Univer 的公式引擎在主執行緒跑，沒有用到 `script-src` 之外的東西。

**文件（doc）**

102. **伺服器自己轉 Markdown。**（「在交易裡做」這一點已由第 131 條取代：解析移到子程序，在 `prepare` 做。）BlockNote 的 core 有同步的 `tryParseMarkdownToBlocks` 和 `blocksToMarkdownLossy`，只需要一個 `document`。`kinds/doc/markdown.ts` 用 jsdom 在呼叫期間暫時放上 `document`，呼完拿掉，呼叫本身是同步的。沒有用 `@blocknote/server-util`：它是同一組函式包成 async，還會帶進 React。`@blocknote/core` 和 `jsdom` 只能由 `markdown.ts` import（`layers.ts` 的 `packageHomes`）。
103. **伺服器用 BlockNote 預設的 schema，再用 zod 檢查 Aina 的形狀。** 伺服器的 tsconfig 開了 `exactOptionalPropertyTypes`、沒有 DOM lib，BlockNote 自訂 schema 的型別在這裡編不過。所以解析用預設 schema，解析完把 `aina://` 圖片轉成嵌入、拿掉 `isToggleable: false`，再交給 `blocks.ts` 的嚴格 schema。Markdown 表達不了的東西（顏色、底線、對齊、合併儲存格、欄寬、摺疊、影片和檔案、非清單底下的子區塊）一律退回並說明位置和原因，不默默丟掉。和 15-1 實驗不同的地方：實驗裡 `<u>`、顏色的 HTML 會變成純文字，這裡改成退回，因為 Agent 會以為它寫進去了；`javascript:`、`data:` 和中間藏了換行的連結和圖片網址在寫入時就退回，不等到顯示時才擋。
104. **每塊另存自己的 Markdown（`md` 欄）。** `read_doc` 把各塊的 `md` 依位置串起來，編號清單依前後重新編號；兩千塊約 6 ms。修改紀錄的前後也直接顯示 `md`，不用在讀紀錄時再轉。
105. **沿用原 id 的規則。**（比對的方式由第 132 條改寫。）Agent 用 Markdown 改一段時，新解析出來的區塊如果 Markdown 和某個舊區塊一樣，它就是那個舊區塊（不寫）；剩下的依序沿用沒被認領的舊 id，再多出來的才是新區塊。所以在一段前面插入新段落，原本那段 id 不變也不留紀錄；讀了原樣寫回，什麼都不寫。
106. **位置只寫一列。** 插入一塊只寫那一塊的 `pos`；一次貼上很多塊時，接連的新區塊一起平均分配在同一個空隙（`positions.ts` 的 `keysBetween`），兩百塊的鍵長也不超過 4。搬移時用最長遞增子序列找出沒動的區塊，只重寫搬過的。
107. **編輯器的同步在前端（`web/src/ui/kinds/doc/sync.ts`、`session.ts`）。** 狀態和不變式見第 135 條。前端記著每塊上次確認的內容和版本；存檔只送不一樣的區塊，打字時一次約 0.5 KB。回條的時鐘剛好是 `basis + 1` 才往前推，否則讀一次 `doc.blocks`。別人改的區塊：自己沒改就換上；自己也改了而且不一樣，就變成衝突，那一塊不存，讓人選留哪個版本。游標所在、三秒內還在打字的那一塊先不換，等游標離開或停手再換，所以不會被打斷；這段時間裡如果又打字，那一塊就成為衝突。輸入法組字中不存、也不換任何區塊，`basis` 也不往前推。倒回會把區塊寫回舊的 `_rev`，`since` 讀不到，所以前端看到版本對不上就整份重讀。離線時的修改留在頁面裡，每隔幾秒重試，`online` 事件時立刻重試；離開頁面前還有沒存的就跳出瀏覽器的確認；切到別的節點時，那份文件的工作留在記憶體裡繼續重試，回來時接著用。
108. **搜尋索引文件內容（基礎層的小擴充）。** `fts/search.ts` 的 `searchProjects` 多收一個 `TableResolver`，命中的列不是節點表時，用那張表的 `search` 取出文字，回傳 `match: { table, key, snippet }`。標題命中排在前面，內容命中在後，每個節點最多 5 段。可見範圍照舊先用 `findNode` 過濾。兩千多段時搜尋一次 1–2 ms（`testing/doc-bench.ts`）。這取代第 112 條的「只索引標題」；單字查不到的限制還在。
109. **CSP 和編輯器。** 帶 CSP 的伺服器上實測，BlockNote 有三個 `<style>` 被擋：tiptap 注入的 ProseMirror 基本樣式、BlockNote 的 placeholder 擴充寫規則的 `<style>`、Mantine 的全域 class。處理方式都不放寬 CSP：tiptap 用 `injectCSS: false`，同樣的規則放進 `doc.css`；關掉 BlockNote 的 placeholder 擴充，換成 `placeholder.ts`（同樣的裝飾，規則放在 constructed style sheet）；BlockNote 外面包一層 `withCssVariables={false}`、`withGlobalClasses={false}` 的 `MantineProvider`。`style-src` 和 `script-src` 都沒有改。試算表的 chunk 會把之後加到 `<head>` 的 `<style>` 改成 constructed style sheet，文件這邊不往 `<head>` 加 `<style>`，所以不受影響：`verify-doc.ts` 在同一個分頁先開文件再開試算表、也先開試算表再開文件，文件各元素的計算樣式和單獨打開時相同，兩個編輯器都能存檔，沒有 CSP 違規。
110. **圖片先顯示成連結卡片。** `img-src` 只允許同源、`data:`、`blob:`。不放寬成任何來源，因為那會讓文件變成追蹤讀者的工具（誰在何時打開了哪份文件），也是把內容帶出去的通道。所以這一輪的圖片區塊存外部網址（只接受 http／https），編輯器裡顯示成一張連結卡片，說明圖片在外部，點了才在新分頁打開；頁面不載入那張圖。等檔案庫做好、圖片存在自己的伺服器上，再直接顯示。
111. **跳到某一段。** 搜尋結果帶著區塊 id；`workspace.jumpTo` 記下要跳的節點和區塊再導過去，文件打開後捲到那一段、把游標放在開頭並標示一下。`workspace.contentChanged` 讓編輯器自己的存檔也刷新修改紀錄。

**這一輪沒做的**

112. 搜尋索引節點標題和文件內容（第 108 條）。單一個中文字的查詢比不到雙字索引，查不到東西，列為已知限制。
113. OIDC 和 SCIM 已經做了，見第 140 到 149 條。

**啟動和關閉**

114. **只回應設定的網址（取代第 47 條的 Origin 退路）。** 原本沒設 `AINA_ORIGIN` 時，cookie 寫入的 `Origin` 只要和請求的 `Host` 相同就接受。DNS rebinding 讓攻擊者的網域解析到這台機器，瀏覽器送出的 `Host` 和 `Origin` 都是攻擊者的網域，比對照樣通過，讀取更是完全不檢查。現在每個請求（GET 也是）的 `Host` 都要是 Aina 被打開的網址之一：`AINA_ORIGIN` 列出的主機，沒設時是 `localhost`、`127.0.0.1`、`[::1]` 加上實際監聽的埠。`Origin` 也只比對同一份清單。不符回 403 和說明要設 `AINA_ORIGIN` 的純文字，啟動紀錄也印出目前只能從哪裡連。`/healthz` 不檢查，因為 Docker 的 HEALTHCHECK 用 `127.0.0.1` 連，而它只回 `ok`。`X-Forwarded-Host` 不讀，設了 `AINA_TRUSTED_PROXIES` 也一樣：反向代理本來就被要求原樣轉送 `Host`，多一個來源只會多一個要判斷該信誰的地方。代價是以前不設也能從區網 IP 連，現在一定要設；Docker 對外的連接埠和容器內不同時，連本機也要設。
115. **正常關閉不留 `-wal`。** 收到 SIGTERM 或 SIGINT 時，伺服器停止接新的連線，等進行中的請求結束，最多 6 秒（Docker 預設 10 秒後強制結束，留時間給下一步），超過就切斷連線。接著關閉每個資料庫：`readwrite` 的連線先做 `wal_checkpoint(TRUNCATE)` 再關。這寫在 `store/sqlite.ts` 的 `close()`，所以 `aina.db`、每個專案的 `data.db`、`log.db` 和 `snapshots/points.db` 都一樣，points.db 的內容仍然只經過 `snapshots/engine.ts`。連線開啟時也關掉 `SQLITE_FCNTL_PERSIST_WAL`：macOS 內建的 SQLite 預設在最後一個連線關閉後留下空的 `-wal` 和 `-shm`，Linux 上 Bun 自帶的 SQLite 不會，關掉後兩邊一樣都刪掉。寫入交易和建立還原點都是同步的，中間沒有 `await`，所以訊號處理只會在兩者之間執行，不需要另外等它們收尾。等請求結束是為了 argon2 這類非同步的步驟，不讓它們在連線關閉後才寫入。

**隔離的計算**

116. **別人能控制大小的計算在子程序裡跑（`server/src/isolate/`）。** 試算表的公式原本在伺服器的主執行緒上算：一格 `=IMAGE(…)` 讓整個程序結束，一格 `MAKEARRAY` 讓所有人等好幾秒。現在一種計算是一個子程序的進入檔，匯出 `jobs` 並呼叫 `serve(jobs)`；主程序用 `isolate<typeof jobs>({ entry, timeoutMs }).run(工作名, 替誰做的, 輸入)`，拿到 `{ ok: true, value }`，或 `{ ok: false, why, partial? }`，`why` 是 `timeout`、`crashed`、`failed`、`busy`、`too_large` 其中一個。輸入和輸出都是 JSON。
    - 選子程序而不是 Bun Worker，依據是實測（Bun 1.4.4，Apple M5 Pro）：兩者啟動都約 130 ms，也都能在 7 ms 內終止同步的無窮迴圈；但 Worker 和伺服器共用同一個程序，記憶體用光或原生程式當掉仍然會帶走伺服器。子程序另外拿不到環境變數，優先權也低一級（nice 10）。代價是每 10 MB 來回多約 20 ms。
    - 預設上限：同時最多 `min(4, max(2, 核心數 − 1))` 個工作；一個人最多佔住「總數減一」個，其餘的人輪流；每人最多排 16 個，等超過 10 秒回 `busy`；一個子程序最多 1 GiB 記憶體；輸入和輸出各 64 M 字元。閒置的子程序留 5 分鐘再關，用超過一半記憶體的做完就換掉。
    - 記憶體和「主程序不見了」由子程序裡另一條執行緒每 50 ms 檢查，因為主執行緒可能永遠不讓出。
    - 工作可以先 `emit` 一份中途的結果，之後逾時或當掉時呼叫的人仍拿得到。寫入動作的 `prepare` 多收一個 `ctx.principal`（Agent 的是它的擁有者），用來決定佔誰的名額。
    - `main.ts` 的 `idleTimeout` 改成 60 秒：Bun 預設 10 秒沒有資料就切斷連線，排隊加計算可能超過。
117. **試算表的公式只在隔離的子程序裡算（`kinds/sheet/calc.ts`、`engine-child.ts`）。** `openEngine` 只有子程序和測試能 import（`layers.ts`）。
    - 每次計算 8 秒、1 GiB。5000×20、五千個公式的表實測 0.2 秒、250 MB，兩倍大的 0.4 秒、330 MB，所以慢十倍的機器也夠用。
    - 讀取觸發的結果留在記憶體裡（`calc.ts` 的 `kept`，全部加起來最多 50 萬個值），同一個版本只算一次，同時來的讀取共用同一次計算。`ReadView` 不能寫資料庫，檢視權限的讀取也不該產生寫入，所以不存回 `_aina_sheet_calc`；重新啟動後第一次讀會再算一次。算不完的版本 10 分鐘內不再試，所以貴的表不會每讀一次就佔一次名額。
    - 算不出來時 `read_sheet` 照常回傳公式文字和上一次的值，加上 `calculation: { status, message, unknown }`，`unknown` 是從來沒有值的格子。範圍裡沒有公式就完全不算。
    - Agent 的寫入先記下 mutation 並 `emit`，才開始算公式（`HeldCalculation` 讓 Univer 在那之前不算），所以公式算不完時寫入仍然成立，回傳裡有 `calculation`。
    - 逐一查過 Univer 1.6.3 註冊的 532 個函式名稱：520 個有實作，只有 `IMAGE` 會碰瀏覽器（`new Image()` 載入圖片）；其餘沒有任何一個用到 `fetch`、`XMLHttpRequest`、`WebSocket`、`document`、`eval`。`WEBSERVICE`、`RTD`、`CALL`、`CUBE*` 等 18 個沒有實作，回 `#NAME?`。伺服器拿掉載入圖片的那個控制器，`IMAGE` 的格子保留公式，值是 Univer 自己給的空字串，伺服器不會去連那個網址。
118. **列欄的下一個編號放在衍生表 `_aina_sheet_ids`（取代 `_aina_sheet_layout.next`）。** 撤銷把配置整列寫回舊的，連 `next` 一起，編號就會被用第二次，留在舊編號上的列高和隱藏會套到新插入的列。衍生表不參與撤銷，`putLayout` 只讓它往前。沒有人用的舊列高會留在資料庫裡，載入時忽略；不清掉，因為重做（撤銷那次撤銷）還要用到它。倒回會把整個檔案換回去，編號也一起退回，但倒回前的 `basis` 一律被退回，所以不會混用。
119. **伺服器不相信 mutation 的任何部分。** `apply.ts` 用 `scopeOf` 從參數算出範圍，回讀必須剛好是那些格子、列、欄，不能少也不能多；`merges`、`tab`、`order` 只有範圍需要時才能帶，也一定要帶。範圍的起訖、是否在表內、總格數在展開之前就檢查，工作表和驗證規則的編號不能是 `Object.prototype` 有的名字，格子、列高、設定都有固定的形狀。
    - 能寫成表的規則的都是規則，所以撤銷也會檢查：配置的編號不重複、格子和備註在配置裡、合併不重疊也不只一格、驗證的範圍有效、工作表名稱不重複、至少有一個看得到的工作表。規則一次寫入只算一次（`tables.ts` 的 `once`）。
    - `forged.test.ts` 用固定種子送 4,000 批隨機的 mutation，每一批不是被退回，就是之後 `loadSheet` 和引擎都還能開啟並重算。
    - `ReadView` 多了 `countOf`，只數列，不把 20 萬格讀出來。
120. **合併以自己的範圍為版本單位。** 回讀是整個工作表的合併，裡面有送出者沒看過的變動。`apply.ts` 只比對和這次操作重疊的合併，其他的不碰。刪除和搬移列欄時，比對被刪到或搬到的那些；其他的跟著編號走，不用寫。兩個人合併的範圍重疊時，後到的被規則退回。工作表的順序也一樣，只寫被移動的那一個。
121. **公式引用的位置也受版本保護（`refs.ts`、`apply.ts` 的 `dependOnNamed` 和 `dependOnUnseen`）。** 公式用 A1 文字指位置，只有寫它的人和插入列的人看到同一個順序時才對。
    - 寫入公式時，它提到的每一個工作表的列欄順序都登記成依賴（`tx.depend`）；提到的名稱現在不存在時，依賴所有工作表的名稱，因為可能剛被改名。資料驗證裡的公式也一樣。
    - 插入、刪除、搬移列欄，以及改名、刪除工作表時，找出送出者的 `basis` 之後才寫、而且會因此指到別的格子的公式，登記成依賴，所以剛好在有這種公式時被退回。只看引用的端點位置上的編號有沒有換，所以上方的公式、整欄引用、範圍內部的搬移都不受影響。
    - 選退回而不是由伺服器改寫：改寫要重做 Univer 的公式改寫（絕對引用、範圍收縮、`#REF!`、共用公式），兩邊只要有一處不同就會默默寫錯；退回之後，前端在新內容上重做一次，由 Univer 自己改寫。
    - 只有別人在 `basis` 之後寫過這張表時才要掃描。5000×20、五千個公式的表實測：沒有人寫過時插入一列 2 ms（和以前一樣），有人寫過時 25 到 40 ms；一次寫五千個跨工作表公式 110 到 160 ms（以前 138 到 164 ms，在誤差內）。
    - 撤銷也一樣：表的規則多收到 `undoes`（這次撤銷最早退回哪個版本），`RuleReader` 多了 `listSince`。撤銷插入會讓之後寫的公式指錯，或撤銷會放回一個用舊順序寫的公式時，回 `undo_conflict`。後者只知道順序變過，不知道原本的順序，所以引用的工作表只要動過列欄就退回。
    - `INDIRECT("A5")` 的文字不算引用，Univer 也不改寫它。名稱範圍沒有存：以前 `formula.mutation.set-defined-name` 被前端安靜丟掉，重新載入就消失，公式變成 `#NAME?`；現在一律退回，選單也拿掉。
122. **網頁上的試算表用一個狀態機保存「畫面和伺服器差在哪裡」（`web/src/ui/kinds/sheet/sync-state.ts`）。** 以前 `basis`、待送的修改和重新載入是各自的變數，重新載入時會把舊畫面上做的修改配上新的 `basis` 送出，等於繞過版本檢查。現在所有轉換都是純函式，`sync.ts` 只決定下一步做什麼，`editor.ts` 只碰 Univer。
    - 畫面永遠等於「伺服器在 `basis` 的內容，加上自己已寫成功的 `own`，加上還沒確認的 `sending` 和 `queue`」。`basis` 只在換掉畫面內容時前進，或在自己寫成功而且沒有別人寫過時前進。
    - 修改只有兩個出口：伺服器寫成功，或進到 `lost`，連同格子和內容列給使用者看。還有修改沒確認時不換畫面。
    - 一批被退回時，拆成一筆一筆再送，所以只有真的撞到的那筆會丟。被退回的如果搬動過列、欄、格子或工作表，它之後的修改都是照著不存在的位置做的，一起列為沒有存到，畫面在重新載入前不能編輯。
    - 沒有回應（含 30 秒逾時和登入過期）不算失敗，隔 1 到 15 秒重送同一批，畫面右下角顯示「還沒存到」。這段時間不能搬動列、欄、格子和工作表。
    - `sheet.apply` 多了 `own`：送出者在 `basis` 之後自己寫的版本，這些不算衝突。committer 用 `tx.ownRevs` 比對，所以同一格連續改兩次不會被自己退回。它只能放過剛好是那個版本的列，別人之後寫的照樣退回。
    - `sheet.apply` 多了 `screen: { id, batch }`：同一批重送時回傳第一次的結果，不再寫一次。紀錄在衍生表 `_aina_sheet_screens`，每張表留最近 200 個畫面。
    - 離開試算表時先把正在打的字收進來，繼續送到成功為止；同一張表再打開時等它送完才載入。沒送完就關閉頁面會先問。登出或換人登入後，這些修改停在原地，不會用下一個人的名字送出，也不會給他看到。
    - `sync.test.ts` 用虛擬時鐘和真的伺服器動作跑 160 組固定種子的隨機時序，檢查最後每個畫面都和伺服器一致，而且沒有修改無聲消失。`editor.test.ts` 用真的 `SheetEditor` 和真的 Univer 模型重現當初的每一個問題。
    - 已知的代價：有人一直打字不停時，要等他停下來才看得到別人的修改；沒存到的修改列出來讓人自己再改一次，不自動放到新位置。
123. **試算表沒有的功能不出現在介面上。** 保護範圍、工作表權限、表格主題和名稱範圍沒有存，以前選單還在，按下去會被伺服器退回或重新載入後消失。現在用 Univer 的 `menu` 設定把項目藏起來（工具列、右鍵選單、工作表的選單），名稱方塊的下拉箭頭用 CSS 藏掉；`editor.ts` 另外在 `BeforeCommandExecute` 擋下同一批指令，所以快捷鍵和在名稱方塊打新名稱也只會看到說明。升級 Univer 時 `verify-sheet.ts` 會逐一打開每個分頁和選單找這些字。
124. **打開試算表的等待大多不是計算。** 用一份 2.6 萬格的試算表量：站內切換 411 毫秒裡真的在計算的約 110 毫秒，重新整理 761 毫秒。改了三個地方之後是約 105 和 165 到 185 毫秒（本機、headless Chromium，中位數）。瀏覽器裡什麼都沒有的第一次打開，單次量測在 490 到 990 毫秒之間，前後看不出差別；在本機下載不花時間，第 125 條的壓縮要經過網路才有感。
    - Univer 的 `SingleUnitUIController` 固定等 300 毫秒才畫第一次。`patches/` 用 `bun patch` 改成 0。沒有設定可以關，升級 `@univerjs/ui` 時 patch 對不上，`bun install` 會失敗，那時要重做或確認上游改了。
    - 格子畫好後約 150 毫秒，Univer 建好工具列和公式列，收字用的隱藏輸入框才出現，這段時間打的字會不見。以前被那 300 毫秒蓋住。人點格子再打字比這慢，所以先讓人看到內容；輸入框一出現就給它焦點。先存下按鍵再補送不行，因為沒有輸入框時輸入法不會啟動，補進去的會是英文字母。
    - React 顯示過 Suspense 的載入畫面後，下一次換畫面會等滿 300 毫秒。重新整理會碰到兩次。`Shell`、登入頁和各種內容改用 `web/src/ui/OnDemand.tsx`，視窗類的面板照舊用 `lazy`。
    - 滑鼠移到樹上的項目時先下載那種內容的程式。
125. **`/assets/` 的檔案讓瀏覽器永久保留，並在建置時先壓縮。** 原本沒有任何快取標頭，每次重新整理都重新下載試算表的 6.6 MB。檔名含內容的雜湊，所以可以 `immutable`；頁面本身是 `no-cache`，更新後下次打開就是新的。壓縮後第一次下載是 1.4 MB（br）或 1.6 MB（gzip，純 HTTP 的瀏覽器只收這種）。舊版本的檔名回 404，不再回頁面的 HTML。
126. **每個請求都說明這一頁是誰的。** 登入的 cookie 是整個瀏覽器共用的：另一個分頁登出、換人登入後，還開著的舊分頁會用新的人的名義存檔。`account.me` 回傳帳號編號，頁面之後的每個 `api.call` 都帶 `x-aina-user`，和 cookie 的人不同就回 401，不動 cookie。頁面於是顯示登入頁，沒存到的東西留著，本人回來才送出；別人登入就整頁重新載入。
    - 這不是權限檢查，標頭可以不帶或亂帶，能做的事仍然只由 cookie 決定。Agent 的 token 不看它。
    - `account.me` 不帶，因為它就是用來問現在是誰。
127. **圖示是固定一組名稱，不是文字。** `core/icons.ts` 有 Solar 的 1,692 個名稱，寫入時不在裡面就退回並列出相近的名稱，因為 Agent 看不到圖示長相。emoji 不再收，介面也不提供。
    - 圖案是 `ui/src/solar.svg`，一個檔案裝全部，頁面第一次出現自訂圖示時才下載（壓縮後約 420 KB），之後永久快取。預設圖示直接畫在程式裡，樹不必等它。
    - 套件解開有 160 MB，所以不列為依賴，由 `web/scripts/solar-icons.ts` 產生兩個檔案後提交。
    - 表的規則不檢查圖示：倒回舊的還原點可能帶回以前的 emoji，那時顯示預設圖示，不擋倒回。

**文件：審查後的修正**

130. **嵌入區塊不存標題。** 原本標題寫在區塊裡，也進了 `md`、紀錄和搜尋索引，看不到那個節點的 Agent 讀文件就讀到它的標題。現在區塊只存種類和目標 id，`md` 是 `![](aina://…)`；讀取時（`doc.read`、`doc.blocks`、修改紀錄）才用讀的人自己的 `ReadView` 填標題，看不到和不存在的寫法完全相同。Agent 寫嵌入時附的標題會被忽略。舊資料由 `doc/0002_embed_titles.sql` 和 `log/0002_doc_embed_titles.sql` 清掉。沒處理的：伺服器在「提交」和「把暫存紀錄搬進 log.db」之間當掉、而且那筆是升級前寫的，暫存紀錄裡的舊標題會照搬過去。
131. **Agent 的 Markdown 在子程序裡解析（`markdown-worker.ts`，用第 116 條的 `isolate`）。** BlockNote 的解析器遇到特製的文字會跑幾十秒到幾分鐘，或把堆疊用光。分兩層：`limits.ts` 先數長度、行數、區塊、巢狀和表格列數，不解析就能退回；通過的才交給子程序，5 秒沒做完就終止，回 `invalid` 並請 Agent 拆小。上限是 200,000 字元、20,000 行、5,000 塊、每行 20 層、表格 500 列。解析在 `prepare`，交易裡仍然檢查依賴，所以解析期間那一段被改過照樣退回。編輯器存檔的 JSON 轉 Markdown 也可能很慢：總長超過 50,000 字元就交給子程序，一次存檔最多 5,000,000 字元。修改紀錄和搜尋只讀存好的 `md` 和純文字，不解析。
132. **Agent 沒碰的東西不會因為讀寫而改變（`agent-edit.ts`）。** 讀出的 Markdown 依位置對回區塊，新舊文字一樣的區塊直接沿用，包括編號會隨前後改變的編號清單；Markdown 看不見的空段落不會被當成刪除。編號清單的 `start` 只在清單第一項有效，和編輯器一致。表達不了的情況列在決定 15-1 的已知限制。
133. **區塊編號整份唯一。** 編號包含清單裡的子區塊，寫成表的 `rules`（`tables.ts` 的 `uniqueIds`），所以撤銷也會檢查。搬進清單的區塊要在同一次存檔裡刪掉原本那一列。刪除已經不在的區塊算成功，`delete_doc_blocks` 用 `missing` 列出來；搬動已經被刪掉的區塊是衝突，不是格式錯誤。
134. **一次存檔只讀、只驗一次（`save.ts` 的 `applySave`）。** 原本每一塊都重讀整份並各刪一次索引，兩千段全部改一次要 16 秒。現在讀一次、算好所有位置再一起寫，索引用一個 `DELETE` 清掉這次寫入的列（`fts` 的 `reindexRows`，現在依編號逐筆刪，見第 790 條），區塊的 schema 改成依 `type` 分辨的 `discriminatedUnion`。同樣的存檔約 0.2 秒。
135. **同步核心是純函式（`web/src/ui/kinds/doc/sync.ts`），`session.ts` 只決定時機。** 狀態是 `Synced { basis, server, order, clashes, inDoubt }`。
    - 永遠成立的事：`server` 和 `order` 就是伺服器在 `basis` 時的內容；畫面和它的每個差異，不是自己還沒存的修改，就是一個開著的衝突。所以讀到新內容時，`basis` 和畫面一起動；畫面現在不能動（組字中，或會換掉正在打字的那一塊），就什麼都不記，之後重讀。原本是先推進 `basis` 再等組字結束，下一次存檔就默默蓋掉別人的字。
    - `inDoubt` 是送出去但沒收到回應的存檔，以整次存檔為單位。伺服器對一次存檔不是全收就是全退，所以要整次都對得上才當成自己的；只看單一區塊會把別人剛好做的同樣修改當成自己的，下一次存檔就弄丟一段。它碰到的區塊只要之後變成別的樣子，這次存檔就不可能再被接受，從 `inDoubt` 拿掉。
    - 有衝突的區塊不送。和它互相搬過子區塊的區塊也一起留著，否則同一個編號會出現在兩個地方，或都不見。兩個人把同一塊搬到不同清單時兩份都留，後到的那份換新編號。
    - `session.test.ts` 用固定種子產生隨機的順序（打字、組字、存檔、讀取、回應遺失、解衝突），一個是記憶體裡的伺服器，一個是真的 `createWorld`，檢查最後每個人的畫面都和伺服器一致，而且每個打過的字都還在，除非有人刪掉它或在衝突裡沒選它。
136. **存不進去的文字留在畫面上。** 被移出專案、節點被刪、或降為只能檢視時，還沒存的文字移到 `state/stranded.ts`，不管現在開的是哪一頁都顯示在主要區域最上面，說明原因並附複製按鈕，直到本人按「不需要了」。放在編輯器外面，是因為失去權限時編輯器那一頁也會消失。重新取得權限後再打開文件，會把那些文字合併回去並存好。

**SSO 和 SCIM**

140. **SSO 的設定放環境變數。** 規格只說 issuer、client ID 和 secret 要能設定。選環境變數而不是管理頁，因為現在沒有主金鑰：把 secret 加密後和金鑰一起放在 `/data`，拿到 `/data` 的人照樣解得開，等於沒加密。`AINA_OIDC_CLIENT_SECRET_FILE` 讓 Docker secret 可以用。secret 不進 `aina.db`、動作的輸出和紀錄，`actions/` 收到的設定型別裡沒有它。
141. **只加一個套件 `jose`（6.3.1，MIT，沒有依賴）。** ID token 的簽章驗證和 JWKS 輪替是最容易寫錯的部分，用維護中的套件；MCP SDK 本來就帶著它，lockfile 沒有多出套件。discovery、換 code 和 userinfo 是三個 HTTP 請求，自己寫，所以不用 `openid-client`。只接受公鑰簽章的演算法，`none` 和 HMAC 都不收。不認得的金鑰最多每 30 秒讓 Aina 重抓一次 JWKS，所以假造 `kid` 不會放大成大量對外請求；代價是剛抓過之後 30 秒內換金鑰的人要重試。
142. **SSO 流程存在瀏覽器的 cookie。** `state`、`nonce`、PKCE verifier、目的和期限簽章後放在 `aina_sso`，只送到 callback。在別的瀏覽器打開回應沒有這個 cookie，所以完成不了；`state` 的雜湊寫進 `spent_challenges`，只能用一次。開始流程一定是 Aina 自己頁面的 POST，照樣過 `Origin` 中介層，回 JSON 由頁面前往，所以 CSP 的 `form-action` 不用放寬。cookie 是 `Lax`，因為回來是跨站的 GET 導覽。連結既有帳號時另外記下出發的登入，回來時要是同一個登入，才不會把別人的身分連到受害者的帳號。
143. **issuer 加 `sub` 是唯一的身分，SCIM 的 `externalId` 就是 `sub`。** Pocket ID v3.3.0 的 `sub` 是使用者編號，SCIM 的 `externalId` 送同一個值，所以兩邊不用靠 email 或帳號名稱對。SCIM 沒帶 `externalId` 就回 400，建立後不能改。
    - SCIM 的使用者是名冊的一列，不是帳號。帳號在第一次 SSO 登入時才建立。如果 SCIM 直接建立帳號，已經有本機帳號的人會多出一個空帳號，之後就連結不了自己的。
    - 名冊決定連結過的帳號是開還是關。沒有設定群組時，在名冊裡就可以第一次登入。
    - 本人解除連結保留那一列（`unlinked_at`）。被名冊移除時，曾經連結過的帳號也會停用，所以先解除，或解除後改連別人的身分，都不能躲掉。每一列記著那個身分是不是被名冊關掉（`off_at`），帳號連結過的身分只要還有一個關著，名冊就不恢復它：不然改連的那個人在名冊上一有變動，帳號就回來了。
    - 重設帳號刪掉所有列，包括以前解除的。重設可能是因為有人用偷來的登入連結了自己的身分，那個身分不能再停用帳號。代價是重設後沒有重新連結的帳號不再受名冊管理。
    - SCIM 的群組只存起來原樣讀回。`groups` claim 給的是群組的 Name，SCIM 的 `displayName` 給的是 Friendly Name，兩個對不起來，權限只看 claim。
144. **停用只有一個做法。** `store/account-state.ts` 的 `disableAccount`、`enableAccount`、`changeAdmin` 由管理頁、SCIM 和 SSO 共用，登入、Agent、邀請、重設連結和安全紀錄的處理都一樣。`users.disabled_by` 記是誰停用的，身分服務只能恢復自己停用的，管理員可以把它改成由管理員停用。停用時，給這個帳號的重設和登入連結也作廢，恢復後不會跟著回來。身分服務恢復帳號時不恢復管理員身分：能讓身分服務或 SCIM 說「啟用」的人，最多得到一般帳號。
145. **最後一位啟用中的管理員。** 管理員群組不會取消他，登入照常成功。SCIM 要停用他時回 409，整個交易退回，名冊裡他還是啟用，所以身分服務下次同步會再試，有另一位管理員後就會成功。管理頁顯示被拒絕的人。第一次同步就要停用他時，名冊還沒有這一列，所以用「啟用」建立一列來記，回應仍然是 409。回 200 假裝成功會讓身分服務以為他已經停用。
146. **管理員群組每次用 SSO 登入時套用，包括邀請和重設。** ID token 和 userinfo 都沒有 `groups` 時當作不在任何群組，因為使用者可以在身分服務不給這個 scope，不能靠這樣留住權限。設了群組時，邀請指定的管理員身分也以群組為準。要問 userinfo 而它回錯誤、回別人的 `sub`，或內容不能用時，登入失敗，不當成沒有群組：不然它一次 429 就會取消一位管理員。
147. **只允許 SSO 登入。** 打開前要證明管理員自己進得來：目前這個登入是 15 分鐘內用 SSO 開的，只有連結過不算。打開後，密碼和 passkey 的每一個端點都關，伺服器指令的一次性連結照常。設定存的是當時的 issuer，不是 on，所以拿掉或換掉 `AINA_OIDC_ISSUER` 時其他方式自動恢復，不會鎖死。其他人還沒連結時不擋，只列出名字，因為管理員可以給重設連結，重設頁能連結 SSO。
    - 第 88 條的前提同時放寬：關掉密碼登入時，SSO 連結和 passkey 都算另一種登入方式。
    - 打開時不結束已經有的登入，畫面和 README 都說明。Aina 沒有登出所有人的功能，這裡也不加。
148. **身分記住它是怎麼進來的。** 規格說群組決定能否登入，所以只在第一次登入檢查不夠。`sso_identities.joined_by` 記帳號靠哪個條件自動建立：允許的群組、管理員群組（全新的 Aina 的第一位），或 SCIM 名冊。之後每次 SSO 登入都要再符合同一個條件，不符合就回和陌生人相同的 `not_allowed`。帳號不停用，因為離開群組不等於離職，停用是 SCIM 和管理員的事；但這次驗證過的身分不在管理員群組時，管理員身分照樣取消。
    - 邀請、重設連結和本人在帳號設定的連結記 NULL，不受群組限制，因為有人明確允許。同一個人解除後再連回同一個身分，沿用原本的條件，不然離開群組前自己重連一次就能永遠免查。
    - 群組的設定拿掉後，靠它進來的人不再檢查。改一個環境變數不該把所有人鎖在外面，而且這時 Aina 也不再向身分服務要群組。要限制誰能登入，還有身分服務那邊的設定。
    - 唯一的管理員離開群組也會被拒，用伺服器指令的一次性連結進來。
149. **SCIM token 的權力不大於產生它的人現在的權力。** token 產生時他看得到明文，離職後可能還留著。原本 token 不受影響，他就能用它把自己啟用回來。現在產生者不再是啟用中的管理員時（和邀請、重設連結同一個判斷，`activeAdmin`），token 只能停用：讓人啟用或加入名冊回 403，管理頁提醒重新產生。不讓它整把失效，因為那位管理員離職時，傳達離職的同步就先斷了。這時同步會有部分失敗，換 token 後下一次同步會補上。
    - 判斷在寫入的交易裡做，不在收到請求時做。請求的內容可以傳得很慢，慢到產生者已經被停用才傳完。
    - token 綁定產生時的 issuer。換了 `AINA_OIDC_ISSUER`，舊的身分服務不能再改新的名冊。
    - 紀錄裡來自瀏覽器和身分服務的文字先去掉控制字元並截短，不能假造另一行。帶著流程 cookie 回來而沒有登入成功的，都算進同一個位址的次數限制；沒有 cookie 的不算，因為它不寫紀錄也不連身分服務，算進去只會讓別的網站能用掉別人的次數。
**資料庫**

150. **改欄位只要 `use`，不是契約原本寫的 `develop`。** 規格的角色表把讀寫文件、試算表、資料庫都放在「使用」，「開發」管的是程式。人在表格上新增一欄和新增一列是同一種工作，分成兩種權限，拿到「使用」的人會打開一張只能填、不能加欄位的表。擔心的是一次清掉很多值，這另外擋：會清掉值的操作沒帶 `discard: true` 就退回並說明影響幾格，帶了就先建還原點，撤銷也能把值拿回來。
151. **寫入可以宣告「動手前先建還原點」（基礎層的小擴充）。** `defineAction` 多一個 `restorePointBefore(view, input)`。回傳 true 時 `invoke` 先建還原點再寫入；寫入被退回、或什麼都沒改時，那個點會拿掉。寫入動作是同步的，拿不到平台能力，所以要由 `invoke` 做。原因是 `before_schema_change`，和其他自動還原點用同一套清理規則。改欄位的請求沒帶 `discard: true` 時不建：會清掉值的一定被退回，其他的不會少任何值。
152. **契約之外多了一張檢視的表。** 契約只有欄位和列。篩選、排序、欄寬放在檢視上，同一份資料之後可以有月曆、圖庫等不同的看法。檢視設定裡指到已刪除欄位的部分不清掉，讀取時用 `fitConfig` 略過，所以撤銷刪除欄位後，原本的篩選、欄寬和小計一起回來。只能檢視的人在網頁上調篩選和欄寬只影響自己的畫面，不送出。存檢視時，指到不存在的欄位會被退回，除非那是檢視裡本來就有的（欄位後來被刪掉，網頁可能還會照樣送一次）。設定最多 20 萬字，超過時先拿掉已刪除欄位留下的部分，還是太大才退回。
153. **篩選、排序、小計用 JavaScript 算，不用 `json_extract`。** 同一份 `model.ts` 給伺服器和網頁用：Agent 查到的順序、網頁顯示的順序、離線時的順序保證一樣，型態的規則也只寫一次。代價是每次查詢讀完整張表。一萬列時可以接受（第 159 條）。
154. **一張資料表最多 50,000 列、120 萬個填了內容的格子、2,000 萬字，一個請求能要的也有上限。** 查詢和寫入都在主執行緒，一個請求做多久，所有人就等多久。2,000 萬字算的是每一格的內容和每一列的 `pos`，不含存在 `cells` 裡的欄位編號（`weightOf`）。以前編號也算，每格多 35 個字左右，一列填 26 格的表到一萬七千列就滿了。編號一樣要花時間讀，所以另外限制格子數。寫入列和改欄位都檢查，超過就整個退回；內容變短的修改不擋，滿了之後還是能刪和改。上限都在 `model.ts` 的 `limits`：

    - 查詢和檢視：20 個篩選、5 個排序，一個篩選值 1,000 字。比對只用包含和相等，沒有使用者給的正規表示式；忽略大小寫和全形半形的轉換，篩選值只做一次，每一格也只做一次。
    - 寫入列：一次 1,000 列，牽涉到的文字（改之前加改之後，刪掉的也算）合計 500 萬字。文字沒變的列不算，也不重做索引。
    - 改欄位：改型態、換選項和刪除欄位，件數乘以列數最多 50 萬（5 萬列時一次 10 件）；只有一件時不限。讀到和寫出的內容合計最多是上限的兩倍，剛好夠每個值改一次，同一欄長文字不能在一個請求裡來回換型態。不管幾件，每一列最後只寫一次。

    `server/src/testing/database-limits-bench.ts` 對裝滿的資料庫跑最慢的請求，每項 3 次取中位數（M5 Pro，load average 約 6 到 7）：20 個都比不中的「包含」126 ms，5 萬列的文字排序 336 ms，1,000 列各接到不同的地方約 60 ms，一次寫滿 500 萬字 846 ms，5 萬列短文字改型態 869 ms。所以沒有放進子程序（第 116 條）：把整張表送過去再送回來，平常的查詢反而變慢。

    超過 1 秒的只剩一次改動整張表的文字：2,000 萬字的一整欄改型態或刪除約 3.8 秒（英文短詞約 1.6 秒），其中約七成是 SQLite 把舊文字從全文索引拿掉（FTS5 刪除時要把舊內容重新斷詞）。這種改動帶 `discard: true` 時還要先建還原點，專案的第一個點要複製整個檔案，合計約 7.2 秒；撤銷它約 11 秒（這兩個數字各只量一次）。一件就是一整欄，沒有更小的單位可以分次做，要再快得把索引移出寫入的交易，或降低字數上限。（索引改成第 790 條的做法之後，這種改動不存檔是 0.7 秒，連同第一個還原點是 2.3 秒。）
    格子數的上限是照 32 欄、每列約 28 格的表定的。M5 Pro、load average 約 30，所以看的是 CPU 時間，5 次的中位數，一萬七千列和三萬五千列（約 97 萬格）：讀一頁 108 和 218 ms，20 個都比不中的「包含」163 和 348 ms，SQL 分組 226 和 372 ms，改一格 17 和 27 ms。裝滿的表（30 欄、四萬列、120 萬格）讀一頁 177 ms，20 個「包含」315 ms，第一次載入 197 ms。刪掉一整欄文字（只量一次，含第一個還原點）是 6.5 和 9.8 秒，裝滿時 11 秒，仍然是最慢的一種。

155. **還沒有欄位的舊節點。** 這個種類做好之前就能建立「資料庫」節點，它們沒有欄位也沒有檢視，什麼都存不進去。migration `0002_first_columns.sql` 替它們（含垃圾桶裡的）補上和新建時一樣的內容，和試算表的 `0004_first_tab.sql` 同一個做法。還原點取出時也會跑 migration，所以倒回到更早的時間也一樣。`upgrade.test.ts` 比對補上的和新建的完全相同，兩邊改了一邊就會失敗。
156. **改型態時轉不過去的值。** `convertCell` 決定每一對型態怎麼轉。文字轉單選、多選時，現有的內容自動成為選項。結果分成三種回報：照樣保留、寫法改變（`1,200` 變 `1200`）、轉不過去。後兩種在網頁上先問；最後一種 Agent 要帶 `discard: true`。
157. **網頁存檔的規則（`web/src/ui/kinds/database/session.ts`，每一格怎麼判斷在 `rules.ts`）。** 畫面是伺服器的列加上還沒確認的修改。版本單位是列，所以兩個人改同一列的不同格時伺服器會退回後到的那次；網頁讀一次最新的列，別的格子改了就自動重送，只有同一格真的被改成別的值才讓人選。送出後沒收到回應的值會記著，之後在伺服器上看到它就知道是自己存的，不會誤報衝突。正在編輯的格子不會被別人的修改打斷，存的時候才比對打開時的值。衝突記的是打字當時的欄位和內容：欄位已經被刪掉，或改了型態而放不進去時，畫面顯示打的字並給「複製」，不給一定會被退回的「保留我的」；放得進去就照伺服器的 `convertCell` 轉好再存。一列的刪除單獨成為一次寫入。刪之前別人改過那一列的內容時先不刪，把改了什麼列出來讓人選留著或還是刪掉（只換位置不算）。「復原」撤銷這次刪除，並把刪除前打的字放回去，不管那些字和刪除有沒有送到。新增的列記著送出到哪一步，所以剛新增就刪掉的列不會因為回應晚到又出現。改欄位前的預覽連同當時的 `basis` 一起送出，格子在確認期間變了就會被退回，重新預覽再問一次，所以清掉的不會比說好的多。只能看的人自己調的篩選另外存，不會送出，拿到「使用」時就放掉。收到 `unauthenticated`（126）當成還沒送到，同一個人回來、畫面掛回來時馬上重送。關分頁前先把還開著的格子收進來再判斷要不要問；收不進去（例如數字欄打了字）也會問。還沒存就被移出專案、改成只能看，或資料庫被刪掉時，沒存到的字（含還開著的那一格）交給 `state/stranded.ts` 留在畫面上，可以複製；權限回來就自動存。還沒送出的新增和搬動照「要排在誰後面」的先後送出，每一列一定在它要跟的那一列之後。這些規則由 `session.test.ts` 用固定種子的隨機操作檢查：兩個人、三成的請求或回應遺失。一種是各改各的欄，打過的字一格不少，也不會問人；另一種是在同樣幾格裡什麼都做（刪欄位、改型態、復原、新增後刪除、換人登入），每個字最後不是在伺服器上，就是有人看過才放掉。兩種都要求兩邊最後一樣。
158. **表格是 ARIA grid，自己畫。** 沒有加表格相依套件。只有看得到的列在頁面裡，每列一樣高，位置用乘法算；有焦點的那一列一定在。捲動事件裡用 `flushSync` 直接畫，不然新的列會晚一格畫面，快速捲動時中間是空白的。整張表只有一個 Tab 停留點，方向鍵在裡面移動；Tab 依需求到下一格，所以離開表格是先按 Esc 再按 Tab，這句話寫在表格的說明裡給螢幕報讀軟體。
159. **一萬列的時間。** M5 Pro、load average 約 5（機器上同時有別的工作），`server/src/testing/database-bench.ts` 每項取 5 次的中位數（括號內是最小到最大）。五欄，資料在暫存資料夾的 SQLite 檔。

    | 做什麼 | 時間 |
    |---|---|
    | 寫入一萬列，一次 1000 列 | 共 446 ms |
    | 網頁第一次讀取整張表（HTTP，4194 KiB，gzip 後 259 KiB） | 12.1 ms（10.8–17.4） |
    | 沒有變動時的輪詢 | 0.1 ms |
    | 改了一列後的輪詢 | 9.4 ms（8.4–10.8），1.7 KiB |
    | 查詢前 100 列 | 9.1 ms（8.4–14.3） |
    | 兩個篩選、兩個排序、總和加平均（1665 列符合） | 9.9 ms（9.6–12.2） |
    | 改一格 | 3.3 ms（2.8–10.2） |
    | 在最後新增一列 | 16.8 ms（16.6–18.6） |
    | 改整欄的型態，沒有值會被清掉 | 383 ms（361–403） |

    時間主要花在從 SQLite 讀出每一列和解析 JSON，所以查詢的時間幾乎不隨條件多寡改變，跟總列數成正比。要再快就得在記憶體裡留著解析過的列，現在不需要。瀏覽器端（headless Chromium，`verify-database.ts` 每次執行都會印出）：從開頁到看見第一列，8 列的表約 31 ms，一萬列約 47 ms（各三次的中位數，本機、程式碼已在快取）；每格畫面捲 700 px，畫面間隔的 p95 約 17 ms，沒有空白的畫面。

160. **檔案庫用兩張表，不用 `prev_id` 串舊版。** `_aina_files` 一個檔案一列（資料夾、檔名、目前版本、標籤、刪除時間），`_aina_file_versions` 一個版本一列（雜湊、大小、型別、上傳者），加了就不改。契約原本把每個版本寫成 `_aina_files` 的一列，用 `prev_id` 串起來：改名要改哪一列、搜尋怎麼排除舊版、標籤跟著誰，都要另外約定。分開後 `file_id` 從頭到尾不變，改名和標籤只碰一列。
    - 規則寫在 `tables.ts`：同一個資料夾沒有同名的檔案、目前版本一定有列、版本列不能改、還有更新的版本時不能移除檔案。所以撤銷第一次上傳時，如果之後又傳了第二版，會被退回，不會留下沒有主人的版本。
    - 取回舊版是把舊內容加成最新的一版，中間的版本都還在。
    - 資料夾只是檔案列上的文字，沒有自己的列，所以沒有空資料夾。網頁上新增的空資料夾在放進檔案之前只存在那個分頁。
161. **`prepare` 的第三個參數多了 `handle` 和 `services.files`。** 上傳要先把內容放定位才能寫清單列，只有 `ReadView` 做不到。型別是 `Pick<ProjectServices, 'files'>`，不是全部的平台能力。`prepare` 之後 `invoke` 照舊重新 `Gate.open`，所以搬檔案那段時間被取消權限的人寫不進去。
162. **上傳中的狀態放在 `uploads/` 的檔案，不放資料庫。** 一個上傳是 `<id>.json`（多大、已經確定寫進磁碟多少、誰的、何時過期）加 `<id>.part`。放資料庫的話，倒回會改掉正在上傳的進度，還原點也會帶著它。
    - 順序是：內容寫進 `.part`、fsync、記下收到多少；收齊後從磁碟重讀算雜湊和型別、把結果記進 `.json`、改名進 `blobs/`、fsync 資料夾，最後才在交易裡寫清單列。每一步都可以重做。`crash.test.ts` 在改名前後強制終止程序，重啟後用同一個編號完成，清單和內容一致。
    - 續傳靠伺服器記的位置。用戶端送的 `offset` 不對就回 409 和目前收到多少。同一個上傳有新的連線進來時，舊的先結束，因為斷線的那一端通常還沒發現自己斷了。
    - 24 小時沒有新內容的上傳、15 分鐘沒開始用的一次性網址，在啟動時和每 5 分鐘清掉。正在收內容或正在檢查內容的不算閒置，不管已經傳了多久。
    - 開始寫之前，以及所有連線合計每收 32 MiB，檢查一次可用空間，少於 512 MiB 就停並回 507。這塊空間留給資料庫，所以檔案塞滿磁碟時其他寫入照常。合計是因為 20 條連線各傳 31 MiB 也能把它吃光。還沒 fsync 的量先從可用空間扣掉（有的檔案系統還沒算進去），每個上傳滿 32 MiB 就 fsync 一次，所以多扣的有限。空間不夠時每一塊都重問，全部的上傳都會停，不只問到的那一個。
    - 專案總量算 `blobs/` 加上進行中的上傳。網頁的上傳一開始就說了多大，算說的那個數字；一次性網址沒說，算實際收到多少，而且開始、每收 4 MiB、收完各重算一次，因為別人也在用同一塊空間。放不下就停。一次性網址的內容只要沒有收完就立刻刪掉 `.part`，反正下次是從頭傳。
    - 一個專案同時最多 1000 個進行中的上傳和還沒用的網址，其中一個人連同自己的 Agent 最多 200 個。網頁一次只開 4 個，其他的在瀏覽器裡排隊，所以拖入幾百個檔案碰不到這個上限。`.json` 記著是誰的（`holder`），每次計算時用 `Gate.holds` 問那個人或 Agent 現在還能不能寫這個專案。移出專案、降成只能看、停用、撤銷之後，留下的上傳就不占名額也不占空間；網址還要產生它的登入或 token 仍然有效才算。
163. **blob 目前永遠不刪。** 會指到一個 blob 的有五處：目前的版本、舊版本、垃圾桶、修改紀錄（撤銷「取消刪除」會把列寫回來），以及每個還原點裡的 `data.db`。前四個查得到，還原點要逐一取出來才看得到，漏看一個就會讓倒回後的清單指到不存在的檔案。這個錯補不回來，多占的空間可以。
    - 代價是刪除檔案不會空出空間，`AINA_MAX_PROJECT_FILES_MB` 算的也是 `blobs/` 的實際大小，加上進行中的上傳（第 162 條）。內容相同的只存一份。
    - 之後要清，條件是同時成立：檔案已經永久刪除（還沒有這個功能）；`_aina_file_versions` 沒有任何一列用這個雜湊；沒有任何保留中的還原點用它，做法是建立還原點時把當時的雜湊清單一起記下來，不要事後逐一打開；`uploads/` 裡沒有一個已收齊的上傳記著這個雜湊，而且清理時不能同時有上傳正在收尾，因為改名到位和寫清單列之間有一小段只有那份記錄指著它（內容和舊 blob 相同時，連檔案時間都不會變）。清掉後，撤銷那次永久刪除要回報「內容已經清掉」。
    - 收齊後沒有寫進清單的上傳（那一刻失去權限、或清單拒絕）會留下沒人用的 blob，也由之後的清理處理。
164. **上傳的內容和 Aina 同一個來源，靠回應的標頭讓它不能執行。** 只有一份寫死的清單（點陣圖、影片、音訊、PDF）會用自己的型別直接顯示，而且型別是伺服器看內容判斷的。其他一律是 `application/octet-stream` 加 `attachment`，包括 HTML、SVG、XML 和純文字。每個回應都有 `nosniff`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'self'; sandbox`、`Cross-Origin-Resource-Policy: same-origin`、`Referrer-Policy: no-referrer`。
    - 全站的 CSP 沒有改。PDF 用 `<iframe>` 指到同源的網址，原本的 `default-src 'self'` 就允許。文字和程式碼由頁面 `fetch` 後當成文字節點放進去，不經過 HTML。
    - 檔案回應是 `private, no-cache` 加上以雜湊當 `ETag`：瀏覽器可以留副本，但每次用之前都要問，問的時候會重新檢查權限。有期限的網址是 `no-store`。
165. **有期限的網址綁在產生它的登入或 token 上。** 網址裡是簽章過的「專案、檔案、版本、雜湊、哪一個登入或 token、期限」，沒有任何能登入的東西。每次使用時用 `auth/grantee.ts` 的 `resumeSession` 變回那個登入現在的 Session，再走一次 `Gate.open`。所以登出、撤銷 token、停用帳號、移出專案，任何一個都讓網址立刻失效，不用另外記一份「已撤銷的網址」。上傳進行中也一樣：收完之後、算雜湊之前，以及寫清單之前，各再變回一次 Session，變不回來就當作這個上傳不存在，內容不進清單。網頁的上傳也走同一段（`seal`）。簽章金鑰是 `aina.db` 裡隨機產生的一把，只給這件事用。
    - 上傳網址另外帶一個隨機的密碼，伺服器只存它的雜湊。網址固定了專案、資料夾和檔名，也記下產生時那個名字是哪個檔案的第幾版；用的時候對不上就拒絕。15 分鐘只管開始使用：開始傳的那一刻，期限就改成和一般上傳一樣的 24 小時閒置，並先寫進 `.json`，所以傳超過 15 分鐘的檔案收得下來，中途重新啟動也能重傳。上傳中斷時同一個網址可以從頭再傳，成功後立刻作廢。
    - 用過、過期、被撤銷、亂編的網址，回應完全相同。
166. **上傳以外的請求維持 128 MiB 上限，而且先檢查身分才讀內容。** `Bun.serve` 的 `maxRequestBodySize` 只有一個值，要收 2 GB 的檔案就得調高，而其他路由都把內容讀進記憶體。上限在 `adapters/http.ts` 每個路由讀內容的地方套用，數字在 `adapters/body.ts` 的 `bodyLimit`，超過回 413：
    - Host、Origin 和登入都檢查過才讀。被擋下的請求一個位元組都不讀，還沒傳完也立刻回應。
    - `/auth/*` 是還沒登入的人用的，上限 1 MiB。`/mcp` 是 4 MiB，和 MCP SDK 自己的上限一樣。動作和 SCIM 是 128 MiB。上傳的路由由 `store/uploads.ts` 邊收邊寫邊檢查。
    - 有 `Content-Length` 的直接看數字，內容照舊由 Bun 收。沒有的邊收邊數，抄進 64 KiB 的區塊。不能留著收到的每一小塊：一塊可以只有一個位元組，留著 1500 萬塊要將近 3 GB。
    - 量測（M5 Pro，`server/src/testing/body-bench.ts`，每種情況一個新的伺服器，看 maximum resident set size，閒置時約 150 MB）：沒登入的人用 1 個位元組的小塊送 15 MB 是 150 MB，8 條連線各送 130 MB 到錯的 Origin 是 148 MB，都和閒置時一樣。登入後不附長度送 100 MB 是 391 MB，附長度是 386 MB。
167. **搜尋結果可以不屬於任何節點。** `search.query` 的 `nodeId` 可以是 `null`，這時 `match.table` 和 `match.key` 說明是什麼（檔案是 `_aina_files` 和檔案編號）。只索引檔名和標籤，垃圾桶裡的不索引。
168. **`history.list_changes` 可以只問一列（`row: { table, key }`）。** 詳細資訊要顯示一個檔案最近的修改，而檔案不是節點。看不到的列先拿掉，再看剩下的有沒有問的那一列：一筆修改可能同時有看得到和看不到的列，先比對會讓 Agent 用猜的編號問出隱藏的節點存不存在。
169. **檔案沒有「不給 Agent 看」。** 節點的可見開關是節點的，檔案不在樹上，所以看得到專案的 Agent 看得到全部的檔案。這符合決定 06（Agent 的權限以專案為單位）。
170. **檔案清單的寫入以開始編輯時的 `basis` 為準。** 改名框、搬移視窗打開時就記下 `basis`，其他動作在按下時記。網頁原本送出前才問最新的時鐘，開著改名框的時候別人改了名字，按下 Enter 會直接蓋掉，兩邊都不知道。
    - 同一個分頁自己的寫入（含上傳完成）不算衝突：時鐘只因自己的寫入往前，或伺服器列出的衝突列全部是自己寫的，才把 `basis` 往前推再送。
    - 畫面是「伺服器的清單」加上「還沒確認的修改」。失敗時拿掉那一筆修改，畫面立刻回到原樣，不用等重新讀取。衝突的訊息留著打過的名字，按「再改一次」就回到改名框。
    - 讀清單最多一個在跑、一個在等，30 秒沒有回應就放棄，後面的照常進行。
171. **上傳途中改資料夾名稱，檔案會跟著過去。** 還沒開始的上傳直接改成新的資料夾。已經開始的，伺服器記著舊的資料夾，所以列進清單之後由網頁再搬一次，修改紀錄會多一筆搬移。上傳的 PUT 也帶 `x-aina-user`：換人登入後得到 401，所有上傳停下，本人回來按重試才接著傳。

### 匯出

190. **分層表多了 `exports` 一層（`server/src/exports/`），和 `imports` 是一對。** 伺服器端的下載網址和暫存檔在 `actions/exports.ts`，做法和檔案庫一樣：簽名的網址，下載時用當初的登入或 token 重新開 Gate，再確認節點還看得到。檔案放在專案資料夾的 `exports/`，不是內容，刪掉什麼都不會少。
191. **匯出是兩個動作。** `export.run` 是唯讀的 platform 動作，角色 `view`；`export.save` 是寫入，角色 `use`。一個動作加選項的話，角色只能宣告一個，不是擋掉只能檢視的人，就是讓他寫檔案。
192. **資料用 JSON lines 的暫存檔交給子程序。** 5 萬列的資料庫超過不了 IPC 的 64M 字上限，但一次組一個大字串會讓主程序停住。主程序每 1,000 筆寫一次並讓出事件迴圈。
193. **套件只多一個 `docx`（MIT，`exports/doc.ts`）。** xlsx 用匯入已經在用的 ExcelJS，zip 用 JSZip。`web` 的 devDependencies 加了同版本的 `exceljs` 和 `jszip`，給 `verify-export.ts` 打開下載到的檔案。
194. **待辦在 Word 裡是 `☐`、`☑` 字元。** `docx` 的核取方塊控制項，匯入用的 mammoth 讀不到，會整個消失。

**Agent 寫的網頁（決定 13）**

220. **分層表多了 `apps` 一層，在 `actions` 下面。** 還原點、動作和兩個轉接器都要用它，而它自己只需要 gate 和 changes。`kinds/app/` 只剩動作和節點的初始內容。
221. **`Session` 多了 `app`，`via` 是 app 時一定有值。** 它是網頁宣告的範圍。`Gate` 用它收窄角色和可見範圍，committer 用它擋沒宣告的寫入，所以任何動作都不用自己檢查。`mintSession` 拒絕兩者不一致的組合。
222. **網頁看不到「不給 Agent 看」的節點。** 網頁是 Agent 寫的，能把讀到的東西放進錯誤回報或另一個資料庫。只看打開的人的權限會讓隱藏失效。
223. **動作要標 `app` 才開放給網頁，預設不開。** 契約測試逐一呼叫沒標的動作，都是 404。
224. **`data.db` 是 main 的真相，git 的 ref 跟著它。** 推送經過 committer 記一筆，還原點因此自動包含 commit。寫入和移動 ref 之間當機，開專案時補上。repo 壞掉只印錯誤，不擋專案打開。
225. **倒回時新增一個內容相同的 commit，不把 main 往回搬。** 往回搬之後，Agent 手上的 clone 就不能快轉。
226. **推送和上線不能撤銷，寫成表的 `rules`。** Agent 可以撤銷別人的修改，否則就能用撤銷換掉上線的版本。
227. **推送先進隔離區檢查。** `index-pack` 有大小和記憶體上限，樹在展開前先數，24 層互相重複的樹會在上限停下，不會列完。通過後把 pack 檔搬進 repo。
228. **git 一律在 `/` 執行，不讀使用者和系統設定。** 子程序的工作目錄不能在 repo 裡：在惡意資料夾裡啟動 `bun` 時，它的 `bunfig.toml` 會被執行（實測過）。
229. **平台的 cookie 在 HTTPS 網址改用 `__Host-`。** 名稱看的是伺服器設定的網址，不是請求自己說的。升級後用 HTTPS 的人要重新登入一次。
230. **沒有登入時回一張會自動前進的頁面，不是 303。** Chromium 的 `Connection-Allowlist` 會擋所有重新導向（`ERR_UNSAFE_REDIRECT`）。改成路徑後（第 450 條）只有直接打開時才用這張頁面。
231. **不可信的 `Bun.write(path, Bun.file(p).slice(n))`。** Bun 1.4.4 會忽略位移，寫出整個檔案。拆出 pack 時用 `createReadStream({ start })`。
232. **`react` 是 `sdk/` 的依賴，不是 `server/` 的。** 伺服器只把它的檔案交給打包器。放在 server 時 Biome 會對後端套用 React 的規則。
233. **同時建置太多而跳過的，不記下輸入。** 下次打開節點或呼叫 `get_app` 就會再建一次。其他失敗都要改程式才會好，不重試。
234. **時間（M5 Pro，同時有別的工作在跑）。** `git push` 含檢查和建置約 0.35 秒。換回舊版約 0.1 秒。建置子程序用約 300 MB 記憶體。
235. **套件只多一個 `esbuild-wasm`（MIT），加上給網頁用的 `react`、`react-dom`（MIT）。** Dockerfile 多裝 `git`。

**APP 的網址改成路徑（決定 26）**

450. **`/app/` 底下的回應只有一個出口。** `adapters/apps.ts` 內部傳的是「內容加標頭政策」，不是 `Response`，只有 `handle` 把兩者合起來。漏掉標頭因此是型別錯誤。host 不對時由 `sealed` 蓋同一份。測試對每一種路徑、方法和標頭組合都打一次。
451. **標頭由一個函式產生，外部網站的名稱是 branded type。** `appPolicy(ground, hosts, aina)` 產生 CSP 和 `Connection-Allowlist`，`aina` 是 Aina 所有網址的主機名稱，一個都不放行。`OutsideHost` 只有 `outsideHost()` 造得出來，所以沒檢查過的字串進不了標頭。
452. **憑證放記憶體，不進 `aina.db`。** 每 15 分鐘換一次，寫進資料庫只會多一堆很快過期的列。重新啟動時頁面自己重新載入。`app_sessions` 整張表拿掉，`app_hosts` 留著，名稱沿用。
453. **換憑證時，舊的還能用 30 秒。** 換的那一刻可能有請求在路上。過了之後又有人拿舊的來換，表示有兩個人拿著同一份，兩份一起作廢。
454. **檔案的簽章由頁面自己算。** `fileUrl()` 是同步的，已經寫好的 APP 直接放進 `<img src>`。頁面拿到自己的一把金鑰，用它簽 `檔案/版本/期限`。`crypto.subtle` 是非同步的，所以 `sdk/src/sign.ts` 有一份同步的 HMAC-SHA256，和 `node:crypto` 比對過 200 種長度。
455. **iframe 和標頭的 sandbox 同一個來源（`core/app-frame.ts`）。** 主畫面、外框和回應標頭都 import 它，上層認訊息的函式也在那裡。外框的程式不能 import，所以把同一個函式的原始碼放進去。
456. **（已拿掉）舊版的重建用 `app_builds.format`。** 見第 750 條。
457. **JS 匯入的檔案網址用 `new URL(路徑, import.meta.url)`。** 每個登入的程式路徑不同，`publicPath` 不能寫死。
458. **Aina 主站多了 `frame-src`。** `/app/` 給 APP，`/api/files/content/` 給 PDF 預覽，那裡本來就有 iframe，只是以前沒有寫明。`frame-ancestors 'none'` 沒有放寬。
459. **`Visitor` 是新的 branded type，不是 `Session` 的一種。** 沒有帳號的人塞進 `Session`，每個動作都要記得多檢查一種身分，漏一個就是洞。分開之後，傳錯會編譯不過。只有 `auth/` 能造（`layers.ts`），資料只從 `Gate.visit` 拿，它給的 `ReadView` 只有同意過的節點。
460. **訪客能呼叫的讀取另外列在 `registry.ts` 的 `visitorReads`。** `app: true` 的意思是「用打開的人的權限執行」，訪客沒有權限可以用。每一項要自己寫怎麼從 `VisitorRead` 讀，所以新的動作不會跟著對訪客開放。`database.sql` 和 `sheet.read` 因此改成 `read`。
461. **開放設定用 `platform` 動作寫 aina.db，不走 `WriteTx`。** 寫在專案的 `data.db`，撤銷和倒回就能把關掉的 APP 再打開。紀錄用 `withEvent` 和設定在同一個交易。
462. **刪掉的 APP 由 `closeGone` 收掉設定，每次寫入之後都跑。** 刪除、撤銷和倒回走不同的路，逐一接會漏。它只看這個專案有設定的 APP，通常一個都沒有。

**文件的圖片（決定 37）**

670. **第 110 條到此為止：寫入不能再放外部圖片網址。** `blocks.ts` 仍然接受 `http` 網址，因為已經存下的列要讀得回來（`loadDoc` 解析不了就丟錯）。新的網址由 `kinds/doc/pictures.ts` 的 `checkPictures` 在動作裡擋，文件原本就有的照舊通過，所以移動和改寬度不會卡住。撤銷和倒回只走 committer，不經過這條。
671. **圖片的大小存在區塊裡（`naturalWidth`、`naturalHeight`），Markdown 寫在網址後面的查詢字串。** Markdown 沒有寫寬度的語法，分開存的話 AI 夥伴搬一段就掉了。編輯器插入時用瀏覽器量，AI 夥伴寫入時伺服器用 `core/image-size.ts` 讀檔頭，JPEG 依 EXIF 轉向交換寬高。
672. **圖片區塊的 Markdown 由 Aina 自己寫。** BlockNote 把有說明文字的圖寫成 `<figure>` HTML，讀回來就不是同一個區塊了。
673. **`actions/file-refs.ts` 多一個 `fileMime`。** `kinds/doc` 要確認某個版本真的是圖片，而種類之間不能互相 import。

## Open questions and risks

- 建立還原點會卡住事件迴圈：1 GiB 專案第一個點約 8 秒，之後約 1.5 秒（第 61 條）。倒回整個 1 GiB 專案沒有量。要縮短得把切塊移到 worker，那需要第二條連線讀 data.db。
- 壞掉的塊只在取出時被發現。建立新點時同樣內容的頁直接沿用舊塊，不重新驗證，所以一個壞塊會讓之後共用它的點都取不出來。回收遇到解不開的清單會整筆失敗，不刪任何塊，但之後也回收不了，要人處理。
- Unraid 的硬碟上的時間沒量。
- 新增類的重送可能重複（沒有防重複寫入的紀錄表），列為已知限制。試算表例外（第 122 條）。

### Agent 用 SQL 查資料庫

172. **一個資料庫節點是一張表，專案是可以 JOIN 的範圍。** 沒有在「資料庫」裡再放多張表：每張表都要有自己的標題、檢視、權限和修改紀錄，節點已經有了，而且之後的關聯欄位也是節點對節點。表名是節點標題，重複、空白或 SQLite 保留的名稱改用標題加 id 或只用 id；節點 id 永遠可以當表名。實際的儲存不變，還是所有資料庫共用的三張表。
173. **Agent 的 SQL 在子程序裡查一份複本，不碰任何資料庫檔（`server/src/sql/`）。** 只有查詢者看得到、而且語句裡提到名字的資料庫，會連同列複製到子程序的記憶體資料庫。`ATTACH` 和 `VACUUM INTO` 在記憶體資料庫裡也能打開任意檔案（實測過），`bun:sqlite` 又沒有 authorizer 可以擋，所以 SQLite 收到的是 `statementOf` 重組過的語句：一句、沒有註解、開頭一定是 SELECT、WITH 或 VALUES，這兩種語句沒辦法出現在裡面。`load_extension` 直接用字面擋掉，因為 Linux 版的 Bun 不一定和 macOS 一樣沒有它。另外有 `query_only`、5 秒和 768 MB 上限。
174. **打錯的欄位名稱要是錯誤，不能是空的結果。** SQLite 把對不到欄位的 `"名稱"` 當成文字，`WHERE "類別名" = '餐飲'` 會安靜地查不到東西。重組時把雙引號換成反引號，反引號只能是名稱。錯誤訊息會附上可以用的表和欄位。沒有綁定的參數（`?`、`:x`）會變成 NULL，所以也直接退回。
175. **只能查。** 寫入走 `write_rows`，版本檢查、紀錄和撤銷才不會被繞過。每張表有 `_row_id`，加上回傳的 `basis` 就能改查到的列。數字欄是 REAL，兩個整數相除才不會丟掉小數。
176. **分層表多了 `sql` 一層。** 它是唯一同時用到 `store` 和 `isolate` 的地方，`features` 可以用它。`openDb` 同時列進 `restrictedSymbols`，`sql/` 只拿得到 `openMemory`。防漏測試原本只看叫 `actions.ts` 的檔案，現在看每個有 `defineAction` 的檔案。
177. **SQL 查詢的時間。** M5 Pro、load average 約 8（機器上同時有別的工作），6 欄，每項跑 6 次取後 5 次的中位數：分組加總一千列 3 ms、一萬列 19 ms、五萬列 102 ms；一萬列 JOIN 五萬列 255 ms。複製資料時伺服器最多停 89 ms。第一次查詢要多等子程序啟動。

**匯入（決定 10）**

178. **分層表多了 `imports` 一層。** 一個檔案會變成試算表、資料庫或文件，而一種內容不能 import 另一種，所以匯入是唯一同時寫好幾種內容的地方。它只能用 `core`、`actions`、`isolate`、`features`，`registry` 用它。
179. **別人的檔案只在子程序裡打開（`imports/child.ts`）。** ExcelJS、mammoth、JSZip 登記在 `packageHomes`。上限是檔案 50 MB、解壓後 400 MB、2 萬個項目、45 秒、2 GB 記憶體。ZIP 宣告的大小先看，謊報的由記憶體上限擋。
180. **先預覽再匯入時，檔案會解析兩次。** 不留中間結果：留下來就要管過期、權限和清理，而最大的檔也只多幾百毫秒。匯入不接受預覽回傳的內容，只接受同樣的選項。
181. **匯入是一次交易，沒有照「匯入要分批寫入」做。** 分批就會留下做了一半的節點，撤銷也要一次撤好幾筆。代價是大檔會卡住事件迴圈：5 萬列 6 欄的資料庫約 1 秒，19.5 萬格的試算表約 2.3 秒，用一欄比對更新 5 萬列約 3.5 秒（M5 Pro，各量一次）。這些都接近上限，一般檔案在 50 毫秒內。
182. **寫入的回應最多列出 200 列，另附總數 `total`。** 回應原本列出每一列的鍵，Agent 匯入 5 萬列會收到 5 萬個編號。完整內容仍在修改紀錄裡。
183. **公式在寫入前先算一次，和檔案裡存的結果比對。** Aina 算不出來、檔案裡卻有答案的，留下答案，公式寫進備註，再重算用到它的公式。最多做 4 輪；還有剩就先顯示檔案裡的值，開啟時再算。
184. **`addNode`、`startDatabase`、`putSheet` 從建立節點的動作抽出來。** 匯入和「新增」走同一條寫入路徑，不會各有一套預設。
185. **文件的圖片可以是 `aina://file/<檔案>/<版本>`。** 指到固定的版本，之後換掉檔案不會改到舊文件。

### 瀏覽器視窗

200. **分層表多了 `browser` 一層，只能 import `core`。** `server/src/browser/` 是另一個程序：它跑別人的網頁，所以拿不到資料庫、Session 和任何內容種類。`actions/browser.ts` 是 aina 這端，負責權限、暫停、接手、核准和紀錄，透過 Unix socket 下指令。`actions` 因此可以 import `browser`（協定的型別和連線）。瀏覽器程式收到的只有「哪個設定檔、哪一組分頁」這種不帶意義的名字。
201. **攔截看的是滑鼠底下真的是什麼，不是 Agent 說要按什麼。** 按之前先對那個點做 hit test，再判斷那個元素。蓋在無害連結上的付款按鈕、在欄位裡按 Enter 送出表單、用座標點擊都走同一個判斷。判斷在 isolated world 裡跑，網頁的程式改不到。
202. **中斷用「輪次」，不是旗標。** 每個要求一到就拿到所屬分頁組當下的 `AbortSignal`，在等瀏覽器啟動之前。所以啟動的那一秒裡按了接手，正在等的要求也會結束，不會等瀏覽器好了才動手。
203. **動作可以宣告 `requires: 'browser'`。** 工具表和呼叫都看同一個 `visibleTo`：Agent 在任何專案都沒被允許時，工具不出現，直接叫也是 `not_found`。這不是角色，因為它由每個人對自己的 Agent 決定，和專案權限無關。
204. **`browser` 的狀態放在 `agent_controls`。** 只有正常、暫停和人在操作三種。能不能用是 `agents.can_browse` 加上專案的角色，所以沒有要跟著刪的允許（決定 41，原本在 `grants.browser`）。
205. **畫面走 WebSocket（`adapters/live.ts`），不是動作。** 它只轉送畫面和人的輸入，不改任何資料。每送一張、每收一個輸入都重新確認登入和專案權限，另外每秒確認一次。暫停、接手、核准仍然是動作。
206. **截圖用 `core/picture.ts` 的 `Picture` 回傳。** MCP 轉成圖片內容，HTTP 不含它。沒有把圖塞成 base64 文字，模型會當成幾十萬字讀進去。
207. **下載和上傳都經過同一條 socket。** 下載的內容邊讀邊交給檔案庫的上傳流程，容量上限和雜湊照舊。瀏覽器程式看不到檔案庫。
208. **關閉的順序是先瀏覽器、再資料庫。** 瀏覽器結束時還會寫最後幾筆紀錄。
209. **Linux 的程序和記憶體從 `/proc` 讀。** slim 映像沒有 `ps`。用 PSS，共用的部分才不會每個程序各算一次；讀不到時用 RSS。
280. **開發者工具收到的東西留在瀏覽器程式的記憶體（決定 17）。** 每一則在發生的當下就定下是誰的：人在操作、或人交還之前的時間，之後都不給 Agent。aina 這端只轉送，不留。
281. **給人和給 Agent 是兩個要求（`devtools`、`look`）、兩組型別。** 給 Agent 的型別沒有標頭和內容的欄位，遮蔽在瀏覽器程式裡就做完，因為只有它知道人填過哪些密碼。
282. **主控台的層級放在 `core/browse.ts`。** 內容種類不能 import `browser`，而動作的輸入要用同一份層級。
283. **Agent 測自己的 APP 走 `createAppSite` 的同一段程式，只有「誰在問」不同（決定 17）。** 人由 cookie 換成 Session，Agent 由分頁的票換成 Session；兩種都在 `auth/apps.ts` 鑄造，都縮到同一個 `AppScope`。之後的答案共用 `serve`，所以 APP 的規則改了，測試時看到的跟著改。
284. **票和分頁的對應在 `actions/browser-apps.ts`，只放記憶體。** 存的是 `Grantee`，每個請求用 `resumeSession` 換一次，和下載連結同一種做法。`adapters/` 的答案由 `app.ts` 接進 `createBrowser`，因為 `actions/` 不能 import `adapters/`。
285. **交還時丟掉整個 browser context，而不是清掉欄位。** 一般網站用 `seal` 遮住人填的欄位就夠；Agent 寫的 APP 可以把字存在任何地方，只有重來才算數。

### 資料庫第二輪（決定 14）

240. **關聯只存一邊，另一邊每次讀的時候算（`kinds/database/links.ts`）。** 反向欄位的編號是 `rev_<節點>_<欄位>`，不在 `_aina_db_columns` 裡，寫入和改欄位都會退回。存兩份的話，刪除、撤銷、倒回和隱藏都要跨節點同步，網頁也會因為另一個節點沒宣告 write 而寫不進去。
241. **格子裡的編號可以指到不存在的列或檔案。** 表的規則只檢查格式和數量。要求目標存在，刪除一列就得改每一張連到它的表，還原後也接不回來。看不到和已刪除的目標給一樣的回應，由 `targetOf` 一個地方決定。
242. **`actions/file-refs.ts` 讓一種內容拿得到檔案名稱。** 內容種類不能互相 import。檔案庫在這裡登記一個函式，資料庫只認得「編號變成名稱」。
243. **`database.rows` 多回傳 `links.mark`。** 關聯的文字在別的節點，自己的節點沒動也可能改名。標記由相關節點的最後修改時間和名稱組成，沒變就不重算。這張表有檔案欄時，專案的任何寫入都會讓它重算。
244. **檢視多了 `type` 和日期、結束、封面三個設定，都是選填。** 舊的一列原樣就是合法的第一個檢視，所以沒有 migration。刪掉欄位後，讀檢視時用到它的設定不算數（`fitConfig`），還原欄位就回來。最後一個檢視不能刪，由 `dbViewsTable` 的規則 `notTheLastView` 擋，撤銷「新增檢視」也會經過它。節點本身一起消失時（撤銷建立資料庫）不擋。
245. **復原的單位是「步」，不是一次儲存（`web/.../steps.ts`）。** 每一步各自成為一筆或多筆紀錄，復原時從最後一筆往回撤。步在開始做的時候就給，因為貼上會先新增列再填格子，兩件事要一起回來。沒收到回覆的步標成不確定，不拿來撤。
246. **剪貼簿多放一種 `application/x-aina-cells`。** 任何網頁都能放這個格式，所以讀的時候檢查形狀，不合就當純文字。HTML 的樣式寫在元素上，不用 `<style>`：試算表元件會讀回規則，而內容政策把它擋掉後會丟例外。這也表示帶 `<style>` 的 HTML 目前貼不進試算表，不是這一輪造成的，沒有修。
247. **Agent 做的網頁讀 `query_sql` 時，看不到的檔案編號會拿掉。** 一般查詢本來就只給名稱，SQL 原本會直接露出存的編號。
248. **表自己宣告一列給某個讀者看的樣子：`defineTable` 的 `shown`。** 可見範圍以節點為單位，但看得到的一列可以寫著看不到的東西：關聯存了對方的列編號，檢視的設定裡有反向欄位的編號。衝突、撤銷衝突和修改紀錄都回整列，原本會把這些露出去。現在這三個出口都先經過 `AnyTable.shownTo`。讀取器是 `Reach`，只有 `get`、`list`、`findNode`、`wholeProject`，`ReadView` 直接符合。刪除的和看不到的一樣拿掉，不加說明。舊版本的列用現在的欄位設定判斷，欄位已經不在就一律拿掉。內容種類的列如果會指到別的節點，就要寫 `shown`。
249. **檔案庫看不到，用 `ReadView.wholeProject()` 表達。** 檔案不屬於任何節點，所以沒有「看不到的節點」可以問。看不到時檔案欄的 `database` 是 `null`，和關聯同一個記號，`isBlank` 就把整欄當空白，篩選、小計和 SQL 不用各自處理。檔案已徹底刪除是另一回事：檔案庫看得到，只是那個編號查不到，格子不算空白，網頁寫「找不到的檔案」。
250. **網頁存檔是另一個動作 `database.save_rows`，只有人能呼叫。** 它把關聯和檔案的編號照原樣寫入，因為編號是網頁剛讀到的，中途有一列被刪掉不該讓整批退回。這表示它可以清掉看不到的編號，所以不能是 `write_rows` 的一個選項：那個動作 Agent 和 app 都能用。`write_rows` 一律檢查，並把呼叫者看不到的編號留在格子裡，清空也一樣。
251. **`apps.versions` 分 `nodeIds` 和 `ifThere`。** `nodeIds` 有一個不在就整個回 `not_found`，和以前相同。`ifThere` 裡已刪除、沒宣告、隱藏和不存在的都是 `null`，分不出是哪一種。SDK 把關聯的目標放在後者，少一個目標不影響其他的，救回來時版本從 `null` 變成數字，也會更新。
252. **反向欄位一格最多回 20 個名稱，多的只給總數（`totals`）。** 一列可以被幾萬列連到，`limit: 1` 擋不住那一格的大小。網頁照樣拿全部的編號，格子畫 20 個加總數，打開後分批列出。收集的時候用 `push`；原本每加一筆就複製整個陣列，時間是平方成長。
253. **網頁被伺服器拒絕的步驟留在畫面上，不擋後面的（`web/.../session.ts`）。** 原本最早那步會一直重送，後面的全部存不進去。現在一次寫入同時算列數和改前加改後的字數；好幾步一起送而被拒絕時改成一步一步送，找到是哪一步，記在 `Step.refused`，之後跳過它。它在畫面上的格子可以複製、再存一次或丟掉，復原只在本機拿掉。只有 `invalid` 和 `not_allowed` 這樣處理：這兩種再送一次結果相同。
254. **從名稱讀編號時，從結尾比對，名稱最多 2,000 字。** 原本的正規式從頭找，遇到一大段空白是平方時間，20 萬個空白要 22 秒，而且在主執行緒上。檔名加資料夾最長 1,279 bytes，所以更長的不可能是名稱。
255. **貼進試算表的 HTML 先改寫，再交給 Univer（`web/src/ui/kinds/sheet/pasted-html.ts`）。** Univer 靠瀏覽器讀格式：`<style>` 放進網頁的 shadow root 讀 `sheet.cssRules`，行內樣式讀 `node.style`。第 101 項的 CSP 兩個都擋，沒顯示的文件裡也一樣：`sheet` 是 `null`，Univer 沒料到，丟出例外，整個貼不上；行內樣式則是空的，格式無聲消失。只補 `<style>` 不夠，行內樣式還是讀不到，電話開頭的 0 也會不見。所以先在沒有視窗的文件裡讀 HTML，用不套用到任何文件的 constructed style sheet 算出每一格的樣子，只把列在程式裡的標籤屬性和 CSS 屬性寫成每格一個 class 交出去。別人的 HTML 因此不執行、不連線，樣式也不會漏到網頁。替換點是 Univer 的 `ISheetClipboardService`（外掛設定的 `override`），剪貼簿明說的值（文字、Google 和 LibreOffice 的原始數字）用 `addClipboardHook` 寫進格子。沒有用 `Element.setHTML()`：它會拿掉要讀的樣式，Safari 也沒有。升級 Univer 時由 `verify-sheet-paste.ts` 守著。

### 終端機

260. **分層表多了 `programs` 和 `terminal`。** `programs` 是兩個獨立程式共用的 socket 協定、proxy 和位址判斷，只能 import `core`。`terminal` 和 `browser` 都只能 import `core` 和 `programs`。下指令的權限、紀錄和暫停在 `actions/terminal.ts`。
261. **socket 上的一問一答帶型別，內容走位元組。** `programs/wire.ts` 的 `Requests` 宣告每個要求的輸入和輸出，輸出和檔案接在後面當二進位，不轉 base64。瀏覽器原本的協定改用同一份。
262. **內網位址的判斷在 `programs/reach.ts` 一處。** 名稱先過一次，解析後的位址再過一次，連的是檢查過的那個位址。開放和允許清單在每次連線時才問，所以改動不用重新啟動，已經連著的每次改動都重新檢查。
263. **終端機的輸出是網頁來拿，不是推。** 頁面每畫完一段就說一聲（`drawn`）。送出去還沒畫的不到一格（`frameBytes`，128 KB）才送下一段，所以每個觀看的人最多不到兩格在路上，指令印再快也不會堆在伺服器或瀏覽器的記憶體裡。不等上一段畫完才送：那樣每段都要多等一個網路來回，離伺服器 100 毫秒時，分三次畫的全螢幕程式要 160 毫秒以上才看得到打的字，現在約 120。
264. **跑過的指令記成 `event`，不混進修改。** 瀏覽器的動作本來就記成 `event`：沒有列、不能撤銷。指令和改過的允許清單也一樣，和修改寫在同一個 `log.db`，`history.list_changes` 用 `kind` 選要哪一種。平常的清單不列，終端機節點的紀錄只列這種。
265. **指令文字只給有「開發」的人看。** 紀錄對其他成員只說有人跑了指令，因為他們本來就看不到輸出。
266. **`terminal.run` 是 `platform` 動作，但有 `mutates`。** 它不寫資料庫，沒有 `basis`；標了 `mutates`，Agent 就要附 `reason`。
267. **網頁的即時連線共用 `ui/kinds/live-socket.ts`。** 斷線重連、分得出「斷線」和「不能再看」、同一頁的畫面和詳細資訊共用一條，瀏覽器和終端機都用這份，各自只寫收到什麼要做什麼。
268. **xterm.js 靠攔截 `setAttribute('style')` 和 `<style>` 才能在現在的 CSP 下上色。** 攔截只在 `emulator.ts`，把樣式改走 CSSOM 和 constructed stylesheet。不放寬 CSP 是因為它對整個 Aina 有效，不只終端機。套件是 `@xterm/xterm` 和 `@xterm/addon-unicode11`（emoji 佔 2 格），都是 MIT，沒有其他依賴。
269. **受眾多一種 `developing_people`。** 原本只有所有人、「開發」以上（含 Agent）和所有的人三種。終端機的 shell、暫停和允許清單要給「開發以上的人，不含 Agent」，所以加一種，不在動作裡另外過濾。`changes/history.ts` 用一張表對應每種受眾，少一種就編譯不過。
270. **等待之後重新授權的方式集中在 `actions/terminal.ts` 的 `asAgent`。** `Handle` 只代表開始那一刻的權限。`platform` 動作會等別的程式，所以每一步都經過 `step` 或 `settled`，等完就用同一個模式和角色重開 `Gate.open`，再看暫停和節點。拒絕蓋過答案和錯誤，中途失去和一開始就沒有的回應才會一樣。存進檔案庫時把同一個檢查交給 `files.startUpload`，它在檔案列出來之前再問一次。
271. **`gate.hasNode` 和 `gate.holds` 一樣是平台自己用的。** 清理程式要知道節點還在不在，但它沒有 Session，也不該有。這個方法只回答有沒有，不回內容。
272. **即時畫面關閉時要說原因。** `core/live.ts` 的 `HangUp` 分「不能再看」（4401）和「伺服器要關了」（1001）。頁面看到前者停下來，看到後者重連。
**連接 Agent（決定 18）**

300. **申請在記憶體，經過 `ConnectDesk` 給動作用（`auth/connect.ts`、`core/connect.ts`）。** 不用登入就能申請，所以不值得寫資料庫。動作不能 import `auth/`，和 `CredentialOps` 一樣由 `app.ts` 傳入。`ConnectDesk` 不提 token 怎麼交出去，授權碼的流程可以用同一個。
301. **token 在 Agent 來拿時才產生，不在核准時。** 核准時產生就要在記憶體放明文，沒人來拿時還要撤銷。同一個申請問第二次就撤銷第一把：分不出是回應遺失，還是別人先拿走了。
302. **`/api/connect` 和 `/api/connect/token` 不帶 `Origin` 也收。** 這是 Origin 規則的第三個例外（前兩個是帶 `Authorization` 和一次性上傳網址）。那裡不讀也不設 cookie，所以別的網站借不到登入狀態；帶了 `Origin` 就照規則檢查。`http.test.ts` 把兩個位址寫死，新增的寫入位址不會跟著放行。
303. 拿掉了：`letAgentIn` 和瀏覽器的 `letIn` 隨逐一授權一起消失（決定 41）。
304. **Agent 的名稱改用 `AgentNameSchema`，比標題嚴格。** 名稱現在可能來自不認得的 Agent，手動建立和改名也用同一條規則。以前存的名稱不動。emoji 裡的連接符號照收，其他看不見的字元都退回。
305. **IPv6 的來源以 /64 計。** 一般網路一次就分到一個 /64，照單一位址算等於沒有限制。只用在連接申請，登入的限制沒有改。
306. **`verify-connect.ts` 的伺服器用可以撥快的時鐘（`web/scripts/clock.ts`）。** 過期要十分鐘，產品裡不加只給測試用的設定。

**拿掉筆記區（決定 19）**

310. **`aina/0014` 用原本的名字重建 `users` 和 `projects`，不是建好新表再改名。** migration 在交易裡跑，這時 `PRAGMA foreign_keys` 改不動，SQLite 文件建議的「先關外鍵」用不上。外鍵開著時，`DROP TABLE` 會先刪掉每一列，參照它的列都算違反；`defer_foreign_keys` 讓檢查等到 COMMIT。之後把同樣的主鍵插回同名的表，計數才會抵銷；改名不會，COMMIT 會失敗。所以先把列複製到暫時的表，刪掉原表，建新的，再填回。少填一列，整個升級就退回。隱含的刪除會觸發 `ON DELETE`，之後要重建有 `ON DELETE CASCADE` 子表的表（例如 `logins`），不能照抄。
311. **`readProjects` 一次只有一個在跑（`web/.../workspace.ts`）。** 空的首頁每 4 秒問一次有沒有被加進專案。同時建立專案時，比較慢的舊回應不能把剛建好的專案蓋掉，所以和建立後的重讀走同一個 `latest`。

### APP 的檔案和試算表（決定 25）

430. **APP 的資料夾是一張表，不是節點，也不是檔案上的欄位。** 檔案庫的資料夾只是 `_aina_files.folder` 上的文字。`_aina_app_folders` 記著它現在在哪裡，`files.move_folder` 在同一次交易裡一起更新。照名稱找的話，改名就斷了；做成檔案上的欄位的話，一個檔案都沒有時就沒有地方記。
431. **`_aina_app_folders` 的 `node` 是 `null`，用 `shown` 遮掉看不到的節點。** 檔案庫 Agent 看得到，所以它也要能搬動隱藏 APP 的資料夾。`node` 填節點的話，這次搬動會變成 `not_found`。主鍵另外編，因為寫入的回應會列出主鍵。
432. **表可以宣告 `folder`（`core/table.ts`）。** 不屬於任何節點的列，靠它知道在哪個資料夾。`ReadView` 用它決定 APP 看得到哪些檔案，committer 用它決定 APP 寫得到哪些：寫入前在自己的資料夾裡，寫入後也在。沒宣告 `folder` 的表，APP 一律碰不到。
433. **APP 的資料夾由 `ReadView.appFolder()` 回答，用最長的路徑比對。** gate 用表名直接查，因為它不能 import 內容種類（`core/apps.ts` 的 `libraryTables`）。綁定的列一改就重算，和樹一樣。
434. **第 249 條的「檔案看不到」改成一個一個檔案判斷。** APP 沒有宣告 `files` 時，仍然看得到自己資料夾裡的檔案，所以不能再用整欄的 `database: null` 表示。`loadTable` 先把看不到的編號拿掉，篩選、小計和 SQL 因此都不用知道這件事。寫入走原本關聯的規則：看不到的編號留在格子裡。清空一格因此不再被退回，只清掉它看得到的。
435. **`invoke` 用 `mutates` 擋預覽，不再只擋 `effect: 'write'`。** 開始上傳是 `platform`，原本擋不到。
436. **上傳紀錄多了 `app`，`folder` 是資料夾裡的相對位置。** 存檔的交易才查資料夾在哪裡，所以途中改名不會放錯，也沒有檢查和寫入之間的空隙。第 171 條的「列進清單之後再搬一次」在這裡用不到。
437. **SDK 要報告進度的請求改用 `XMLHttpRequest`（`sdk/src/host.ts`）。** `fetch` 說不出上傳了多少。兩種都經過同一個 `request`，換新憑證和重試只有一份。
438. **SDK 替每張試算表各記一個版本。** 資料庫的列有編號，用整頁共用的版本就夠。格子用位置定位，讀了別的東西不代表看過搬動後的位置。寫入前先問 `apps.versions`：這張試算表沒變，才把版本往前移，免得自己的其他寫入擋住自己。
439. **APP 的上傳完成後不刪紀錄，改成 `listed`，裡面是當時的回應（`store/uploads.ts`）。** 刪掉的話，沒收到回應的 SDK 再問只會得到 404。用檔案編號去找也不夠，因為取代同名檔案時沿用舊的編號。`listed` 不占名額和空間，1 小時後清掉。檔案庫自己的上傳照舊刪除：同名同內容再傳一次不會多出東西。
440. **一列在哪個資料夾也用 `shown` 改寫，所以 `Reach` 有 `appFolder()`。** 衝突會回整列，原本 APP 因此看得到自己資料夾上面的名稱。改寫和其他回應共用 `core/apps.ts` 的 `placeIn`。
441. **SDK 的檔案各自記版本，不碰資料的那一個（`sdk/src/files.ts`）。** `useFiles` 只要專案有變就重讀（[決定 85](../../decisions/85-app-data-cache.md)），共用的話，資料庫的「別人改過就退回」等於關掉。一個檔案一個，是因為剛上傳的檔案比上次讀清單時新，用同一個版本會擋住自己。`files.remove` 因此可能分成兩次寫入。
442. **第 438 條的試算表版本多記自己寫過的版本，用 `sheet.edit_range` 的 `own` 送。** 別人改了不相干的格子之後，版本不能往前移，連寫兩次同一格就會和自己衝突。規則和 `sheet.apply` 的 `own` 相同。
443. **「一個 APP 一個資料夾」由表的規則檢查，不用 UNIQUE INDEX。** 撤銷會把舊的那一列寫回來，索引只會讓它變成 `internal`，規則說得出原因，也能只留下檔案。
444. **`VisitorScope` 有自己的 `page`，擁有者同意 APP 自己的檔案才有值，`Visibility.app` 收 `AppScope | VisitorScope`。** 沒同意時 `appFolder()` 是 null，清單、檔案欄、`sql()` 和檔案網址走同一條路，不必各自記得檢查訪客。`title` 的型別就是 null，因為它只用來替新資料夾取名，訪客建不了。APP 有沒有資料夾由 `app.ts` 傳 `hasFolder` 給 `apps/`，它不能 import `kinds/`。

**共用的介面元件（決定 27）**

470. **`@aina/ui` 和 `lucide-react` 的進入點，建置前先縮成 APP 提到的名稱（`apps/bundle.ts` 的 `trimmed`）。** esbuild 會丟掉沒用到的程式，但留下那些模組 import 的 CSS；`lucide-react` 的進入點還會讓它讀完整套圖示，一次建置 6.6 秒。縮完剩不到 1 秒。縮到沒有東西時要留 `export {}`，不然 esbuild 認不出是 ES module，寫錯的名稱也會建置成功。
471. **元件目錄從 `ui/src/types.ts` 的註解產生（`apps/ui-guide.ts`）。** `Ui` 這個介面列出每個元件，`ui/src/check.ts` 讓匯出的和它對不上時編譯不過。測試把每個 `@example` 真的建置並過型別檢查，所以說明不會和程式不同。
472. **APP 的頁面有 `<meta property="csp-nonce">`，沒有值。** `@ui-sdk/react` 看到它就改用 constructed style sheet，不插入 CSP 會擋的 `<style>`。產生 APP 頁面的地方都要留這一行，拿掉時 `ui-guide.test.ts` 會失敗。
473. **伺服器執行時會讀 `ui/src`、`ui/examples` 和 `ui/node_modules`。** 和 `sdk/` 一樣，所以映像檔也要複製這個資料夾。
474. **`@aina/ui` 的每個元素都有 `aina-` 開頭的 class。** `index.css` 和 `sdk/style.css` 的標籤規則不在 layer 裡，靠 `:where(:not([class*="aina-"]))` 跳過它們。畫面全部搬完、標籤規則收進 layer 之後，這個限制就可以拿掉。

**直接在 Aina 裡寫 APP（決定 30）**

510. **git 走專案原本的代理，代理多認一個名稱（`programs/proxy.ts` 的 `inner`）。** 這個名稱不查政策、不解析、不連網路，直接接到終端機程式的 Unix socket。只認 `http://` 和埠 80，`CONNECT` 照一般網站處理而被拒。瀏覽器的代理沒有設，所以沒有這條路。
511. **程式問 aina 的方向仍然只有事件。** `wire.ts` 只能由 aina 發問，所以一次 git 請求是事件 `git`，接著由 aina 來拿內容（`git_take`）和交回應（`git_give`）。每一塊都要等對方收下，所以大的 push 和 clone 不會堆在記憶體。aina 每拿一塊就重新檢查一次權限。
512. **`resumeSession` 多一個 `via`。** 指令是用 MCP 啟動的，裡面的 push 要記成 `git`，和從外面 push 相同。`Session` 仍然只在 `auth/` 產生。
513. **鑰匙放在 `place.script` 寫的檔案，不放在啟動程式的環境變數。** `env -i K=V` 的參數在 `/proc` 裡，別的專案看得到。檔案只有那個專案的使用者讀得到。
514. **`~/app` 往前移的時間由終端機程式記（`movedAt`），aina 記每個 AI 夥伴聽過哪一次。** 只在移動的那次回應說的話，那次呼叫剛好失敗、或移動的是別人時就漏掉了。`~/app` 擋不住的事寫在決定 30。
515. **`@aina/sdk` 多了 `src/package.d.ts`。** `index.ts` 引用伺服器的型別，在 repo 外面讀不到，tsc 會報錯。`exports` 的 `types` 指到這個檔案，`apps/kit.test.ts` 檢查它和範本的宣告列出相同的名稱。
516. **平台的套件要同時設連結和 `NODE_PATH`。** 上一層資料夾不能列出內容，才看不到別的專案。tsc、Node 和 Vite 只問特定的路徑，所以找得到連結；Bun 會先列出資料夾，所以找不到。
517. **`aina.internal` 在 `programs/reach.ts` 算 Aina 自己的名稱。** 瀏覽器、平台代發和一般網站都經過同一套政策，所以預設是拒絕，不查 DNS。只有被告知 `inner` 的代理在查政策之前先認得它，那只有終端機的代理。新增出口時不用另外擋。
518. **`inner` 那一段由讀的一方關連線（`programs/proxy.ts`、`terminal/door.ts`）。** 397 讓代理送完才關，這裡還不夠：Bun 的 HTTP 伺服器在 Unix socket 上被要求關連線時，會丟掉對方還沒讀的資料（TCP 不會），大的 clone 會少掉結尾。所以代理不對 `inner` 送 `Connection: close`，改由門回 `Proxy-Connection: close`，git 收完自己關。
519. **指令的紀錄（`Tag`）有 aina 的簽章。** 以前那份紀錄只用來寫修改紀錄，現在還會打開 repo。終端機程式是另一個容器，不能讓它說是誰就是誰。鑰匙是 `serverKey`，所以 aina 重開後，還在跑的指令仍然能 push。

### 給 AI 夥伴的 skill（決定 31）

530. **`actions/skills.ts` 在啟動時把 `skills/` 整個讀進記憶體。** 動作不能碰檔案系統，內容又跟著映像走，不會在執行中改變。讀取因此只是查 Map，檔名不會變成路徑。少一個檔案，伺服器一啟動就失敗，不是等 AI 夥伴來讀才發現。開發時改了 skill 要重啟。
531. **`read_skill` 的 `scope` 是 `account`，沒有 `app`。** 內容和專案無關，還沒有任何專案的 AI 夥伴也要讀得到。網頁不需要它，所以不標。
532. **`AGENTS.md` 和兩份型別也是 skill 的附檔，由產生它們的程式直接給。** repo 裡的那一份停在建立那天，附檔一定是現在的。規則留在 `agentsGuide`，所以 skill 不用抄，舊 repo 也拿得到新的。
533. **元件目錄從 `get_app` 搬到 `app-ui` 的附檔。** AI 夥伴推送後會一直呼叫 `get_app` 看結果，每次都多帶約 6,800 字。
534. **`ManifestSchema` 從 `apps/manifest.ts` 匯出。** 只給測試比對 `aina.json` 的欄位。
535. **清單列右邊的 `Select` 寬度照內容（`ui/src/Field.css`）。** 欄位預設和外框同寬，放在 `ListItem` 的 `actions` 裡會把旁邊的按鈕擠到下一行。

### 一個資料庫很多張表（決定 24）

410. **`table_id` 是一般欄位，不放進主鍵。** 修改紀錄、刪除標記和搜尋索引裡存的主鍵因此都不用改寫，開著的畫面拿舊主鍵照樣寫得進去，同一個列編號也不可能出現在兩張表。只讀一張表的列靠索引 `(node_id, table_id, row_id)`。
411. **第一張表的編號由節點編號算出來（`firstTableId`）。** migration 不用查表就能改寫關聯和 `log.db` 的舊紀錄；沒說是哪一張表的 APP 也算得出自己指的是建立時那一張，不會因為有人拖動分頁就讀到別的資料。
412. **刪除表是記下時間，內容不動。** 真的刪掉 5 萬列要改寫搜尋索引和紀錄，還原再做一次，每次都卡住整台伺服器。代價是每個讀取都要先拿到還在的 `DbTable`，`load.ts` 的函式只收它，所以漏不掉。搜尋是唯一不從表開始讀的，改成問每一列屬於哪張表（`within`），表不在就不算找到。
413. **log.db 有自己的 migration 改寫紀錄內容，data.db 裡還沒搬走的暫存紀錄由 `0003_tables.sql` 改。** 撤銷會比對紀錄裡的整列和現在的整列，少了 `table_id` 就永遠對不上。
414. **復原表走撤銷，`change_tables` 沒有復原這個操作。** 撤銷已經會檢查之後有沒有人改過、寫紀錄、算版本。再做一個就要把同樣的事重寫一次。
415. **`write_tables` 只限一個資料庫。** 一次寫入是一筆紀錄，專案的每個人都讀得到它的摘要。寫到兩個資料庫，看不到其中一個的人就會從摘要知道它的名稱和列數。
416. **SQL 的表名由查詢當下算出來（`sql.ts`）。** 只有一張表的資料庫用標題，否則用表名，撞名才寫 `"資料庫"."表"`。`tbl_…` 永遠可用；只有一張表時 `nd_…` 和標題是別名，舊的查詢不用改。`list_tables` 的 `sql` 就是要寫的樣子，引號也包括在內。
417. **指到一張表的動作，省略 `table` 時在一個地方決定（`load.ts` 的 `tableIn`）。** 人和 Agent：只有一張就是它，有好幾張就退回並看到名稱。APP：永遠是建立時的第一張（由編號決定，所以改名和移動不算衝突），被刪除時也是退回，就算只剩一張也不會改給它。
418. **`database.rows` 要的表不在時回第一張，並附上是哪一張。** 開著的畫面在表被別人刪掉的那一刻還會讀一次，需要知道的是「換到哪裡」，不是錯誤。畫面比對編號，不同就當成那張不在了。
419. **前端分兩層：`tables.ts` 管有哪些表，`session.ts` 管一張表的內容。** 狀態以表的編號為鍵，沒有打開過的表不會讀它的列。改表的動作遇到衝突會重讀再試，因為那只表示有人剛改過同一張表的名稱或順序。
420. **網址帶著還沒讀到的表時，先重讀一次清單再決定。** 剛匯入或別人剛建立的表會比清單早到，直接退回第一張就會把網址蓋掉。
421. **SDK 的 `change()` 用它自己讀到的 `basis` 寫，伺服器說沒有改變時再讀一次。** 整頁共用的 `basis` 可能被另一個比較晚讀、比較早回來的查詢往前推，舊值就蓋得過去。兩個人同時從 2 加到 3 時，後到的寫入和現況相同，committer 當成沒有改變而不是衝突；再讀一次發現列不一樣就重算，所以加一不會少算。畫面上已經有這一列時，第一次用畫面的列和那一份的 `basis`，不先讀（[決定 85](../../decisions/85-app-data-cache.md)）。
422. **`depend` 在 `ReadView` 上，按名稱找東西的函式自己呼叫它。** 名稱指的是呼叫者讀取當時叫那個名字的東西，所以找到之後一定要登記依賴。原本只有 `WriteTx` 有 `depend`，`prepare` 和共用的查找函式拿的是 `ReadView`，登記不了，每個呼叫的地方要自己記得，漏了三處（匯入到舊表名、關聯目標、`after`）。現在 `tableOrFail`、`tableIn`、`columnOrFail` 和 `databaseNamed` 找到名稱就登記，用編號找到的不登記。讀取時 `depend` 不做事；`prepare` 的 `view` 記下來，由 `invoke` 在交易開始時交給 committer。

### 瀏覽器的介面

390. **畫面和瀏覽器程式都要認得的型別放 `core/browse-view.ts`。** `adapters` 不能 import `browser`，但即時連線的 schema 要驗證尋找的步驟和縮放的刻度，網頁也用同一份刻度。所以長度上限、錯誤種類、游標名單、尋找和縮放都在這裡，只有純資料。
391. **人開網頁是另一個要求 `visit`，不和 Agent 共用 `navigate`。** Agent 的工具要等載入完才能回答讀到什麼；人要馬上看到分頁、隨時能停或改去別處。`visit` 在分頁有了之後就回答，後面的經過是 `TabInfo` 的 `loading` 和 `trouble`。兩者用同一套網址檢查和分頁上限。
392. **打不開的原因從 proxy 問，不從 Chromium 猜。** Chromium 對所有被 proxy 擋下的連線都只說 `ERR_TUNNEL_CONNECTION_FAILED`。proxy 多了 `onUnreachable`，和原本的 `onRefused` 一起說明是找不到名稱、連不上還是不准連。用時間對應，不用筆數，順便修好一個錯：原本滿 50 筆之後就不再說原因。
393. **網站圖示由 Chromium 取，不由伺服器取。** Bun 的 `fetch` 指定 proxy 時仍會照 `NO_PROXY` 直接連出去，等於繞過內網檢查。所以在一個空白頁用 `Fetch` 攔下回應，邊讀邊算大小。這一頁不屬於任何分頁，也不會出現在清單裡。
394. **分頁的位置由網頁決定，瀏覽器程式只說誰開了誰。** `opener` 在來源分頁關掉後就變成空的，只照它排會讓其他分頁跳位置。`tab-order.ts` 記住上一次的順序，只替新的分頁找位置。
395. **快捷鍵在 `window` 的 capture 階段攔。** 網頁的鍵盤輸入經過一個隱藏的文字欄位，它會把大部分的鍵送進網頁。介面的鍵要先處理，所以不能掛在欄位上。沒有做的事（例如看著 Agent 的分頁時按 ⌘R）不擋，留給使用者自己的瀏覽器。
396. **游標和連結網址直接改元素。** `LiveView.onUnder` 只有一個接收者，就是畫面那個元件。放進狀態的話，滑鼠每動一下就會重算整個瀏覽器。
397. **proxy 在對方送完後，讓還在路上的資料送到才關（`programs/proxy.ts`）。** 原本對方一關連線就砍掉另一端，還沒送出去的全部丟掉，大的網頁和下載會只到一半，而且沒有錯誤。量過：8 MB 少了約 20 萬個位元組。終端機走同一個 proxy，也一樣。中途斷線才立刻砍。
398. **分頁在哪、要去哪、載入得怎樣，只有 `browser/travel.ts` 能改。** 本人改網址、看著分頁而喚醒它、AI 夥伴導覽，三件事會同時發生。狀態散在各處時，睡著的分頁會被喚醒的那一步帶回舊網址。`Tab` 上這些欄位對 `chrome.ts` 是唯讀，在別處改會編譯不過。
399. **圖示的檔名和對外的代號分開。** 檔名是網址的雜湊，留在磁碟上，7 天內不重抓。代號是檔名加上每次啟動的隨機值再雜湊一次，讀取時逐一比對，最多 300 個檔案。

**APP 的圖示和套件（決定 32）**

550. **套件在一個沒有檔案系統的打包工具裡用，所以模組解析自己寫（`apps/packages/modules.ts`）。** esbuild-wasm 看不到磁碟，它內建的 Node 解析用不上。`exports` 和 `imports` 交給 `resolve.exports`，其餘照 Node 和常見打包工具的規則：`browser` 的字串和對照表、`module`、`main`、巢狀的 `package.json`、`sideEffects`。
551. **找不到的東西先不回答，由 esbuild 決定要不要算錯。** 很多套件把可有可無的 `require` 包在 `try` 裡，esbuild 會放過；外掛直接回錯誤就不會。原因先記下來，esbuild 說找不到時再換成看得懂的話。網址例外：不回答時 esbuild 會把它當成外部檔案，所以直接回錯誤。
552. **套件存檔的名稱有名稱、版本和 SHA-512，不只有雜湊。** 只用雜湊的話，lockfile 可以把已經在這裡的檔案寫成 `lodash`，確認畫面就會說謊。
553. **子程序讀進記憶體之後才核對雜湊，再解開同一份內容。** 主程序核對過的是下載當下那一份；磁碟上的檔案壞了，子程序回報是哪一個，主程序刪掉再下載一次。
554. **`app_builds.input` 多了 lockfile 的部分。** `#` 前面是 git 物件的名稱，用來判斷要不要重看；後面是這個 APP 實際用到的套件的雜湊。lockfile 變了但這個 APP 用到的沒變，只更新 `input`，不多一版。沒有 lockfile 的 repo 算法不變，升級後不會重建。
555. **等 npm 的建置留下的失敗紀錄會被下一次取代，一分鐘內不因為有人打開頁面而重試。** 不然 npm 停一個晚上，失敗紀錄會把建好的版本擠掉。推送一定會試。
556. **平台元件的進入點也看套件提到的名稱。** 470 項只看 APP 自己的程式，用到 `lucide-react` 的套件會少圖示，所以用它的套件也一起看。
557. **`legalComments` 從 `none` 改成 `eof`。** 套件的作者要求保留的授權文字和圖示的 CC BY 標示都靠它。沒有用套件的 APP 只多 React 的幾行。
558. **`AINA_NPM_REGISTRY` 只收這台電腦的位址，`NODE_ENV=production` 時設了就不啟動。** 它讓驗證腳本不用網路。收別的位址就等於私人 registry，那是不做的。
559. **向 npm 要東西的額度在送出前先扣。** 等 npm 回答 404 才加一的話，同時送 200 個就有 200 個送到。先扣又不能讓平常的安裝被擋，所以沒有空位時是等前面的回答，不是拒絕。
560. **圖示名稱寫錯，要等 esbuild 看過才算。** 用文字找到的可能在註解裡，或在沒人引用的檔案裡。只對找到的那幾個檔案再轉譯一次，看名稱是不是還在。
561. **套件裡的程式引用圖片時，拿到的也是完整網址。** 決定 26 之後 APP 沒有自己的來源，esbuild 給的相對路徑會從頁面的網址算起。APP 自己的檔案和套件走同一段轉換；`require()` 要直接拿到字串，所以多一個 CommonJS 的入口。

680. **終端機的門從「git 專用」變成「一次交換」（`terminal/protocol.ts` 的 `door_take`、`door_answer`、`door_give`、`door_drop`）。** 問題各自是一個事件（`git`、`npm`），身體和回答共用同一套背壓、鑰匙失效和中斷。加第三種時只多一個事件和它的路徑。
681. **`door_answer` 帶 `note`，由終端機程式寫進那個指令的輸出。** 用戶端（pnpm）不印回應內容，aina 又不能直接碰指令的輸出。同一句對一個指令只寫一次，因為 pnpm 會重試。
682. **aina 這邊失敗時用 `door_drop`，不用空的結尾。** 空的結尾對 pnpm 是一份完整但壞掉的檔案，中斷才會讓它知道沒有拿到。
683. **npm 的回答整份讀進 aina 之後才交出去，用 `createRoom` 限制總量。** 讀完才能再檢查一次權限，也才能換掉清單裡的網址。沒有位置時等 10 秒，再沒有才請它重試。
684. **`XDG_RUNTIME_DIR` 指到專案自己的暫存資料夾。** pnpm 的鎖預設在 `/tmp`，macOS 上所有專案是同一個使用者，開放它就等於讓專案共用一個資料夾。

**關住處理內容的子程序（決定 33）**

570. **子程序自己上鎖，不是由啟動它的人上鎖（`isolate/confine.ts`）。** 還沒載入程式的程序需要讀那些檔案，載入完的一個也不需要。`serve()` 做完 `settle()`（監看用的執行緒、時區、記憶體的檔案）才上鎖，鎖上才說 `ready`，aina 收到 `ready` 才送內容。
571. **第 116 條的 Bun IPC 換成自己的 socketpair（`isolate/wire.ts`、`line.ts`、`channel.ts`）。** IPC 會在 aina 裡還原子程序送來的物件，而且沒有大小上限。輸入輸出的上限因此改成位元組（`maxBytes`），預設 128 MiB。伺服器這端用 `Bun.connect({ fd })`：Bun 1.4.4 的 `node:net` 用 `new Socket({ fd })` 收不到資料。
572. **檔案由 aina 遞進去，子程序同步等。** 解析器都是同步的，所以 `readGiven` 會停下來等答案，一次問一個。aina 只比對這份工作指名的完整路徑，和 `folders` 底下的真實路徑（先解開連結）。答完之前又說話的子程序立刻結束。
573. **暖的子程序只給同一個人（取代第 116 條的共用）。** 鎖擋住往外的路，擋不住被攻破的子程序偷看下一個人的內容。換人就開新的，代價是第一次要等啟動。 記憶體和閒置時的 CPU 由 aina 從外面再看一次（`isolate/usage.ts`，只有 Linux），因為子程序裡的監看被攻破後就不算數。
574. **上鎖後不能再載入模組。** 套件裡「用到才載入」的檔案會得到 `EPERM`，看起來像檔案壞掉。`isolate/later.test.ts` 拿 `Bun.build` 列出的所有檔案，減掉上鎖那一刻已經載入的；剩下的要寫進清單並說明為什麼用不到。目前只有 ExcelJS 需要先載入兩個（`imports/exceljs-later.ts`）。升級套件時它會抓到新的。
575. **啟動時試一次，不看核心版本（`isolates.check`）。** 每一項都要得到「不准」才算過；檔案不存在這種錯誤不算，因為證明不了什麼。沒有關住就停用到重新啟動。試驗的子程序當掉或太慢時不記住，下次用到再試，因為那只代表機器忙。 每個子程序鎖上後也各自試一次才說 `ready`（`confine()`）：清單的長度跟著執行緒數變，曾經在 126 條以上時整份失效，而執行緒少的試驗子程序看不出來。寫清單時任何條件跳躍超過 255 步，或整份超過 4096 步，就丟錯。
576. **`why: 'unconfined'` 是第六種失敗。** 每個用到子程序的地方都要處理，訊息共用 `text.isolate.off`。APP 建置把它當成要再試的，不記成程式的錯誤（第 233 條）。
577. **只有還沒 `ready` 的子程序能說「我鎖不上」。** 之後它可能已經被攻破，那句話會停用所有人的功能。
578. **`bun:ffi` 列進 `packageHomes`。** 只有 `isolate/` 和 `programs/footprint.ts` 能直接呼叫系統。
579. **建置用到的平台路徑移到 `apps/platform.ts`。** `build.ts` 在伺服器裡要告訴 `isolate` 哪些資料夾可以讀，從 `bundle.ts` 拿會讓伺服器載入 esbuild。

**補強容器和程式的隔離（隔離邊界總表 G3、G4、G5、G10）**

590. **瀏覽器和終端機程式不知道 Aina 在哪裡，就不提供服務（`programs/config.ts` 的 `everyOwnName`）。** 沒有 `AINA_ORIGIN`、或清單裡有一個網址看不懂時，當作一個都不知道，不是只用看得懂的那幾個。只擋一部分等於放行其他的，而且沒有人會發現。
591. **`createReach` 記住的 Aina 網址只增不減，用 `learn` 加。** 從清單拿掉的網址，DNS 和反向代理可能還會指到 Aina 一陣子，所以程式重新啟動之前繼續擋。加了之後要 `recheck`，已經連上的才會斷。「有沒有通過檢查」每次都重新問，不在啟動時算好，所以之後才收到網址的程式也會開始提供服務，並在啟動紀錄再說一次。自動化和密鑰用同一個 `learn`：aina 自己的 `AINA_ORIGIN` 有一項讀不懂時，它們也不送出（`aina_unknown`），畫面存了新的網址也一樣，因為讀不懂的那個仍然不知道是哪裡。
592. **`aina` 容器只加回 `CHOWN`、`DAC_OVERRIDE`、`SETGID`、`SETUID`。** 前兩個給 `docker-entrypoint.sh` 接手別人的資料夾，後兩個用來換成 `PUID:PGID`。`DAC_OVERRIDE` 不能省：root 沒有它就進不去別人 `0700` 的資料夾，`users/` 裡都是。換完使用者之後四項都沒有了，`no-new-privileges` 讓它拿不回來。`chown` 加了 `-h`：指令可以在工作資料夾放連結，沒有 `-h` 時 root 會把連結指到的檔案也送給 `PUID`。
593. **`testing/docker.ts` 把 `compose.yaml` 的權限換成 `docker run` 的參數，遇到沒看過的鍵就失敗。** 測試的權限和使用者拿到的因此是同一份，之後加的鍵也一定要有人判斷。測試 VM 不一定有 compose 外掛，所以不呼叫 `docker compose`。環境變數也從 compose 來：少了 socket 的設定，`aina` 不會建立 `users/`，瀏覽器容器就掛不起來。
594. **context 用 `tar --format=ustar` 送，不用 `Bun.Archive`。** `Bun.Archive` 不留執行權限，做出來的映像會說找不到 `docker-entrypoint.sh`。Mac 的 `tar` 預設用 pax 開頭，Docker 會把整包當成 Dockerfile。
595. **隔離測試的名單就是 `docs/architecture/isolation.md`。** 另外列一份清單，兩邊遲早不同，而且漏列的不會有人發現。現在文件寫了測試名稱就一定要找得到、跑過、沒跳過；寫「有測試」卻沒有名稱也算失敗。檔案名稱只在同一欄裡有效，免得說明文字的「」被當成測試。
596. **Chromium 的沙盒用核心的資料確認，不看它自己怎麼說。** 顯示網頁的程序在 `NSpid` 有第二個號碼，代表它在自己的 PID namespace 裡。檢查用的指令要避免找到自己：它的參數裡也有同樣的字。

**刪除專案（決定 36）**

650. **`project_deletions` 沒有「清完了」的欄位。** 每次都拿清單上的編號去看磁碟，還有東西就清。記一個完成的旗標，就要處理「旗標寫了、檔案其實還在」；不記就沒有這個狀態。一個編號只看幾個路徑，清單很長也不費時。
651. **提供服務的程式拿到的 `paths` 會先問專案還在不在（`store/paths.ts` 的 `pathsOfExisting`）。** 很多地方在 `await` 之後會 `mkdir` 專案的資料夾。只在每一處檢查一定會漏，所以擋在組出路徑的那一步。只有 `openAina` 和 `actions/deletion.ts` 用沒擋的那一份。
652. **刪檔前先截成 0。** 只 `unlink` 時，已經打開檔案的下載會繼續送完。把回應包成自己的 `ReadableStream` 可以立刻斷線，但會失去 `Content-Length`，所以不用。硬連結（有人拿它做備份）不截，只刪這個名字。
653. **`aina.db` 開 `PRAGMA secure_delete`，刪除後做一次 checkpoint。** 不開的話，刪掉的列會留在空白頁裡，`-wal` 也有刪除前的那一頁。
654. **專案刪掉時還在跑的動作一律回 `not_found`（`actions/invoke.ts`）。** 它可能死在關掉的資料庫、不見的檔案或被停掉的 git，每一種的錯誤都不同，但對呼叫的人來說都是「專案不存在」。
655. **瀏覽器程式把交給網頁的檔案按人和專案分開放（`users/.incoming/`）。** 原本全部放在一起，直到程式重開才清，專案刪掉後檔案庫的內容會留在那裡。
656. **清理時每個項目各自接住錯誤，全部試過才丟 `AggregateError`（`store/removal.ts`）。** 審查發現 NAS 放的 `@eaDir` 和 `.DS_Store` 會讓 `data.db` 永遠留著，或讓所有刪掉的專案都清不掉。
657. **`places` 寫明誰刪（`by`）。** 只靠 `lstat` 再 `readdir`，中間換成連結就會走出去，而 Bun 沒有 `openat`。所以有程式在裡面寫東西的資料夾，等它說都停了才刪。
658. **APP 的建置不中斷，建完就丟掉。** 它在有時限的子程序裡，手上只有給它的原始碼。`builds.add` 先寫檔再寫列，但專案刪掉後 `store.paths` 會丟 `not_found`，所以寫不出檔案。

### 主金鑰和密鑰（決定 21）

330. **`store/vault.ts` 只做加密，不知道誰的密鑰。** `seal(what, value)` 把 `what` 當成 AES-GCM 的附加資料，所以搬到別的列就解不開。要存新的一類密鑰，用自己的 `what` 開頭（伺服器設定是 `server:<名稱>`），不要另外做一套加密。
331. **屬於伺服器的密鑰在 `server_secrets`，經過 `store/server-secrets.ts`。** `read` 分得出「沒設」和「設過但主金鑰換了」，畫面才能請人重填，不會當成沒設定。
332. **主金鑰在打開資料庫之前讀。** 給錯的時候伺服器不啟動，也不跑 migration。檔案不見時產生新的，照常啟動並列出要重填的名稱。
333. **自動化的狀態都在 `aina.db`，不在專案資料庫。** 倒回會換掉整個 `data.db`，放在裡面的話，撤銷過的同意、核准過的網站和換掉的 webhook 密鑰都會跟著回來。「把下一次往後移」和「新增一筆執行」也才能在同一個交易。
334. **時間從 `SiteOptions.now` 來，執行靠 `aina.automation.tick()`。** `main.ts` 每秒叫一次，測試自己撥時鐘再叫。沒有任何自動化的程式自己設計時器等時間到。
335. **送到一半的執行由下一次 `tick` 收拾，不在開啟時處理。** 打開資料庫的不一定是要跑排程的程序（例如 `cli.ts`），所以只有真的在跑的那個程序能判斷「上次沒寫完」。
336. **平台自己往外送只有 `actions/outbound.ts` 一個出口。** 它用 `programs/dial.ts`：名稱解析一次、每個位址都檢查、連的就是檢查過的那個。瀏覽器和終端機的 proxy 也改用同一份。轉址由它自己走，每一步重新檢查位址，並問呼叫的人那個網站准不准。
337. **`forbidden` 和 `not_found` 照 `Gate` 的規則分。** 看得到專案但權限不夠是 `forbidden`，看不到專案是 `not_found`。自動化沒有另外一套。
338. **webhook 不經過 `invoke`。** 送來的人沒有身分，也就沒有 `Session`。`adapters/http.ts` 的 `/hooks` 直接交給 `automation.hook`，它只會存下內容和排一筆執行，碰不到專案資料。
339. **往外送的請求一定要帶 `stop`（`actions/outbound.ts`）。** 型別上是必填，新的呼叫者才會想到誰能中止它。逾時和中止走同一個 signal，連 TLS 交握到一半也會關掉連線；原本逾時只停止等待，交握不回應的連線會一直留著。

### 找回一份舊內容（決定 35）

630. **還原一份內容是「把這些表裡屬於這個節點的列換成當時的」，不是呼叫各種內容自己的還原函式。** 每種內容只列出表，`actions/kinds.ts` 的 `nodeTable` 做比對和寫入，只動不同的列。表之間的規則不用另外處理：整組一起換，結果就是當時成立過的狀態。`carry` 只給不能倒退的衍生資料用，現在只有試算表的下一個編號。
631. **畫面用原本的讀取動作讀還原點（`timemachine.read_at`）。** 讀取動作只拿 `ReadView`，換成還原點的 view 就能跑，所以三種內容都沒有另外寫預覽。能這樣讀的只有各種內容宣告的 `reads`，輸入再用那個動作自己的 schema 檢查一次。
632. **`ReadView` 多了 `storedNode`。** 還原要分得出「在垃圾桶」「上層在垃圾桶」和「整個不在了」。`trashedNode` 在上層看不到時就回 `not_found`，`get` 對垃圾桶裡的節點回 `null`。給 Agent 的可見範圍照舊檢查。
633. **取出還原點改成每 1 MB 讓出一次事件迴圈（`points.ts` 的 `extraction`）。** 塊的內容不會變，編號不重複使用，沒有還原點在用時才會刪，所以中間插進別的寫入不影響結果。等完之後重開 `Gate.open`、重算現在看不到的節點，也再確認還原點還在。倒回仍然一口氣做完，中間不能有別的寫入。
634. **新的列可以落在「這次寫入自己丟進垃圾桶」的節點上。** 撤銷「還原一個刪掉的節點」時，節點回垃圾桶，換掉的列也要放回去，原本的規則會退回。節點在寫入前看得到、寫入後仍在可及範圍才放行，所以拿不到原本沒有的權限：先寫列再刪節點本來就可以。
635. **`basis` 比的是整個節點，不只是動到的列。** 別人新增的列當時沒有，還原會刪掉它，但看的人沒看過。`putNode` 用 `changedAt` 比，之後有任何修改就回 `conflict`，`rows` 是空的。
636. **committer 不再把剛寫的列讀回來。** `Touched.after` 記住這次交易最後留下的內容，因為受追蹤的表只有 `raw` 會寫。寫入前先把落單的 surrogate 換成 SQLite 會存成的字，記住的才會和資料庫相同。寫 20 萬列的處理器時間少了約四成。試過用 `json_each` 一次搬紀錄和加大 page cache，前者比較慢，後者看不出差別，都沒有採用。
637. **能不能寫由連線決定，不由畫面決定。** 文件、資料庫和試算表的連線把寫入放在一個可以是 `null` 的欄位（`write`、`send`）。還原點的連線一定是 `null`。文件的連線每次用到才看現在的權限，因為 session 會留著，權限可能中途改變；資料庫原本就有 `setEditable`，沒有寫入的連線永遠打不開它。
638. **比較文件之前，存的和編輯器的都先經過同一個 `normalize`，裡面照 BlockNote 的規則併文字片段。** 規則是：空的片段拿掉、換行跟著前面的樣式和連結、樣子相同的相鄰片段併成一段。`blocks.test.ts` 用 BlockNote 本身比對三千種切法，升級 BlockNote 而規則變了會失敗。伺服器的 `fitBlocks` 也併，新匯入的文件存下來就是編輯器的樣子。

### 範例專案（決定 40）

690. **範例專案用一般的動作建立（`actions/starters.ts`），不直接寫資料庫。** 內容自然過得了每一條規則，紀錄寫得出是誰做的。試算表的合併和欄寬走 `sheet.apply`，所以 `cells` 的順序要和 params 一樣（先列後欄）。
691. **只有帳號知道給過沒有。** `starter_building` 在建專案之前先記下編號（`projects.create` 的 service 接受先給好的 id），中斷後清得掉。專案上不加任何欄位。
692. **`account.start` 由畫面開機時呼叫。** 掛在建帳號的地方要接四條路，而且 SCIM 建的帳號可能永遠不登入。失敗時回 `open: null`，不擋開機。
693. **APP 的原始碼經過 `apps.start`：放範本，再疊上給定的檔案，一次推進去。** 紀錄的理由由呼叫的人給。不新增上線的路。
694. **測試 `createWorld()` 不會多出範例專案。** 只有呼叫 `account.start` 才建。畫面的 verify 腳本用 `removeSamples` 在建帳號後刪掉，回到原本的起點。

### 檢視連結（決定 34）

610. **檢視連結和 APP 連結的訪客是同一個型別 `Visitor`，分成 `app` 和 `link` 兩種。** 原本檢視連結的訪客是 `Actor` 的一種 `guest`，走一般的 `Session`。這樣每個用到擁有者的地方都要記得排除他，漏一個就會用到擁有者的權限或名額，和第 459 條說的一樣。改成 `Visitor` 之後，`Gate.open`、`invoke` 和 `principalOf` 都收不到他。`link` 這一種只帶專案和連結的編號，看得到什麼由 `Gate.visit` 每次從 `view_links` 那一列讀，不會和資料庫裡的不一致。
611. **兩種訪客能呼叫的讀取是兩份名單（`visitorReads.app` 和 `visitorReads.link`），不合併。** APP 的名單有 SQL 和試算表公式，要用子程序；檢視連結的畫面用不到。檢視連結的名單有 `doc.blocks`、`database.rows` 這些給 Aina 自己畫面用的動作，回傳的內容沒有替 APP 想過。`shared.get` 只在檢視連結的名單裡，不是一般的動作，所以前端的型別從另一個 `LinkContract` 拿。
612. **`defineTable` 多了 `throughLink` 和 `files`。** `throughLink` 決定訪客讀到的一列長怎樣，或讀不到，例如檔案的版本去掉上傳的人。`files` 說明這張表的哪一欄指到檔案，`ReadView` 用它算出範圍內的內容用到哪些檔案的哪一版。新的 kind 會指到檔案時要宣告 `files`，忘了的話訪客看不到那個檔案，不會多露出東西。
613. **算出「用到哪些檔案」的函式從外面交給 Gate（`FilesShown`）。** Gate 不能 import kinds，所以由 `kinds/files/library.ts` 產生，組裝時傳進去。
614. **兩種連結共用一份 `guest-budget`，在 `app.ts` 只建一次。** 算的是伺服器花掉的時間，不是次數：20 萬格的試算表讀一次，和問一次版本，差了好幾百倍。各建一份的話，同一個人換一種連結就有兩倍的額度。
615. **網頁用 `api/address.ts` 決定請求送到哪裡。** 從連結打開的頁面一律走 `/api/shared/<連結>/`，現有的畫面不用知道自己是給誰看的。要組檔案的網址時用那裡的 `contentUrl`，不要自己寫。
616. **唯讀的試算表換掉 Univer 的授權服務（`ReadingOnly`），不只叫 `setEditable(false)`。** Univer 在打開後會再問一次授權服務，預設全部允許，會蓋掉剛設的不可編輯。那之後打的字會留在自己的畫面上，雖然送不出去。專案裡只能檢視的成員原本也有這個問題。
617. **`AnyTable.partOf` 也決定連結用到哪些檔案。** 刪掉的資料表，內容還在（第 412 條），所以算檔案時要略過垃圾桶裡的部分，不然只有它用到的檔案還會被看到。
618. **有節點的表一定要宣告 `shown`。** 內容提不到別的節點、列或檔案時寫 `'asStored'`，否則寫一個函式。原本沒寫就直接回傳整列，文件的嵌入因此把範圍外的節點編號給了訪客。現在漏了編譯不過，寫 `'asStored'` 的表列在 `tables.test.ts`，多一張就要改那份名單。不屬於任何節點的表寫 `node: null`。
619. **`throughLink` 也能用在有節點的表。** 先經過 `shown`，再經過它。APP 和匯入來源兩張表沒有要給訪客看的東西，一律回 `null`。
620. **連結用到的檔案暫存在 `gate/view.ts`，鍵是範圍和專案時鐘。** 任何寫入和倒回都會讓時鐘前進，所以不用另外清除。鍵裡沒有連結，關閉或轉移仍然每個請求重查。
621. **`busy` 在 `web/src/api/busy.ts` 就處理掉，畫面收不到這個錯誤。** 429 表示什麼都沒做，照 `Retry-After` 再問一次不會重複。文件、試算表和資料庫因此只是載入得比較久，不用各自處理。圖片不經過 `fetch`，由 `StoredImage` 自己隔幾秒再試。
622. **APP 訪客的檔案庫沒有改走 `throughLink`。** 可以讓「去掉上傳的人、只給目前的版本」只寫一次，但 `throughLink` 會多給文件裡圖片釘住的舊版本，APP 的訪客現在拿不到；暫存的鍵也要多帶 APP 宣告的節點。所以留著 `filesForVisitors`，兩種訪客只共用 `Gate.visit` 和 `serveVisitor`。
623. **刪掉的頁面有沒有連結要關，一次寫入只讀一次樹（`Gate.gone` 收一串節點）。** 原本每條連結各讀一次。APP 的公開連結也走同一次，由 `actions/invoke.ts` 的 `closeGone` 一起問。都沒有開放時完全不讀。
624. **訪客的回應經過 `guest-budget` 的 `carry`，不是直接 `json`。** 時間額度只算到內容產生為止，之後慢慢讀或完全不讀的人不會再被扣，內容卻留在記憶體裡。和開發模式一樣用 `createRoom` 和 `inPieces`。比一個位址的份還大的回應，在沒有別的回應時仍然送得出去，不然永遠打不開。登入的人不經過這裡。
625. **文件裡範圍外的連結在伺服器就拿掉（`kinds/doc/unseen.ts`），範圍內的在瀏覽器改成連結自己的網址（`hrefWritten`）。** 伺服器不能改，因為新的網址裡有密鑰，而密鑰不該出現在回應裡。判斷時不看主機，因為 `shown` 不知道 Aina 的網址；別人的 Aina 剛好同樣形狀的頁面網址也會變成文字。
700. **專案的使用者編號有上下限：20000 到 39999（`terminal/users.ts`）。** 之前只有下限，`PUID` 設在 20000 以上時，專案會沿用 aina 的編號，兩個專案就成了同一個系統使用者，讀得到彼此的檔案。現在資料夾的擁有者只在三個條件都成立時才算數：在範圍內、不是 aina 的使用者或群組、沒有別的專案也是這個編號。不成立就發新的，並把整個資料夾改過去。40000 到 59999 留給 APP 後端（決定 28），所以 `docker-entrypoint.sh` 從 19998 擋到 59999。
701. **終端機不相信 entrypoint 擋過了。** 資料夾可能來自備份、換過的 `PUID` 或跳過 entrypoint 的啟動方式，所以 `terminal/linux.ts` 在執行任何指令之前把每個專案看過一遍。只在專案打開時才看不夠：同一個編號的另一個專案還沒打開，它的檔案就已經讀得到。改擁有者失敗時把資料夾的擁有者改回去，下次才會重來。
702. **entrypoint 每次啟動都找一遍 `/data` 裡不屬於 aina 的檔案。** 只看 `/data` 本身的話，上次改到一半就看不出來。`workspaces/<專案>` 不看也不改，那是終端機程式的事：改了，兩個專案的檔案在終端機改回來之前會是同一個使用者的。改完再找一次才算數，不看 `chown` 的結束代碼，因為有的磁碟會回報成功但沒有改。
703. **socket 的 volume 不寫擁有者，由 aina 啟動時改。** Compose 發現 volume 的設定和現有的不同時會問要不要重建，不在終端機前面就沿用舊的（v5.1.4 實測），所以寫了 `uid=${PUID}`，換 `PUID` 之後瀏覽器和終端機就會連不上。代價是 aina 用 `--user` 啟動時改不了，README 有寫。
704. **資料庫檔建立時就是 0600，不跟 `UMASK`。** SQLite 自己建的是 0644，主機上的其他使用者讀得到整個專案。`store/sqlite.ts` 在 SQLite 打開之前先建好空檔，`-wal` 和 `-shm` 會跟著它。已經存在的檔案不動，倒回時也保留原本的權限，因為有人可能靠它備份。放資料庫的資料夾最寬是 0755：能寫那個資料夾的人可以把資料庫換掉。
705. **健康檢查的 `start-period` 是 10 分鐘。** 換 `PUID` 之後第一次啟動要改每一個檔案的擁有者。原本的 15 秒會讓它變成 unhealthy，而瀏覽器和終端機的服務要等它 healthy，`docker compose up` 就會失敗。回應一次就算 healthy，所以平常不會比較慢。

### 伺服器的設定（決定 29）

490. **設定的清單在 `core/settings.ts`，取代第 140 條。** 三個程式（aina、瀏覽器、終端機）、指令和畫面都要讀同一份，`core` 是它們唯一共同能 import 的地方。每一項只有文字一種存法，`type.read` 是唯一的解讀，環境變數、資料庫、socket 和畫面送來的都走它。
491. **存壞的值在讀的時候處理，不在啟動時。** `store/server-settings.ts` 對每一項依序試畫面存的、上一次能用的、環境變數、預設。`setting_changes` 本來就要記改之前和之後，所以上一次的值不另外存。
492. **每次請求才問設定，不把值傳進去。** `app.ts` 原本把 origins、上限等當成參數交給各處，現在交的是函式。伺服器指令直接寫資料庫，執行中的伺服器每秒看一次 `data_version` 有沒有變，所以指令不需要另一條通道。
493. **SSO 換設定時，換掉整個 client。** `auth/sso-now.ts` 拿著目前的 `Oidc`，設定和上次不同就重做，已經讀到的公鑰和 issuer 設定不會留到新的那一組。進行到一半的登入帶著舊的授權碼回來，新的身分服務不會收，畫面請人重來。
494. **還沒存的 SSO 設定（草稿）只在記憶體。** 它帶著 client secret，寫進資料庫就要另外清。10 分鐘有效，綁開始的那個登入。畫面只拿到草稿的編號；測過之後再改別的欄位，用編號接著測，不必重填 secret。
495. **給別的程式的設定走既有的 socket，aina 一連上就先送。** `Told` 只有畫面改過的項目和目前的網址，沒提到的由那個程式讀自己的環境變數，再用 `hello` 的 `given` 回報。這樣 compose 寫在 `browser` 服務上的值不必搬到 `aina` 服務。
496. **開關由 aina 決定，不送給程式。** 關掉時 aina 斷開連線，兩個程式本來就會在斷線時收掉所有東西。終端機先逐一停止並寫下結束，再斷線。
497. **`settings-env.test.ts` 掃原始碼，不靠人記得。** 它找程式、compose、Dockerfile 和 entrypoint 裡的環境變數名稱，不在 `core/settings.ts` 就失敗；整個 `process.env` 只准在進入點傳遞，其他地方拿到的是挑過的。
498. **使用說明的設定表由程式產生。** `core/settings-doc.ts` 只組文字，寫檔在 `testing/settings-doc-cli.ts`，因為分層表不准根目錄多出檔案，`core` 也不能碰檔案系統。測試比對 `docs/guide/install.md`，忘了重新產生會失敗。
499. **網路規則改了，正在送的請求也重新檢查。** `programs/dial.ts` 的 `refusedNow` 是唯一的判斷，瀏覽器和終端機的 proxy、`actions/outbound.ts`（自動化和密鑰）都用它。加了 Aina 的網址、改 DNS 或關掉內網位址時，不再准的連線立刻中斷。舊網址怎麼處理見第 591 條。啟動時就指定的例外（`allowPrivate`）照舊放行。
500. **終端機關著時，刪除專案還是會連一次它的程式。** 工作資料夾是別的系統使用者的，只有它能刪。關掉的意思是不執行指令，而 `keep` 只刪資料夾；做完立刻斷線。沒有工作資料夾就不連。
501. **`store/server-settings.ts` 的 `beside(programs)` 是管理員看到的那一份。** 「沒在畫面改過時是什麼」對瀏覽器和終端機的設定要問它們，對 aina 自己用的（例如自動化的 DNS）是 aina 的環境變數，所以有兩種看法，共用同一個 `over`。問不到是 `unknown`，不當成預設。
502. **`programs/link.ts` 的連線要等對方回了招呼才算數。** `era` 每次 `rest()` 或 `stop()` 加一，還在路上的連線發現它變了就作廢，不會帶著舊設定進來。`serve.ts` 收完前一個 aina 的東西才聽下一個，所以關掉又立刻打開時第一個請求不會失敗。
503. **試登入的結果只證明試的那一組設定。** 草稿的 `madeWith` 比對身分服務實際拿到的設定（不含按鈕名稱），和要存的不同就不算數，所以不能拿 A 群組的試登入去存 B 群組。

### 0.1 之前把 migration 合併成一個

750. **每一套 migration 只剩 `0001`，直接寫最後的結構。** 0.1 還沒釋出，沒有人的資料要升級，所以原本的 45 個檔案合併成 8 個，為了舊資料留的分支也一起拿掉。這份紀錄裡提到的其他 migration 編號（例如 `aina/0014`、`0003_tables.sql`）都是合併前的，檔案在 git 歷史裡。「已發布的 migration 不能改」從這個起點重新算。
751. **合併之前建立的資料夾不能用。** 它記著的 migration 這個版本不認得，伺服器在寫入任何東西之前就停下來並說明原因。

### AI 夥伴的權限以專案的狀態決定

760. **一個人對一個專案存一種狀態，不存「誰可以」。** 規則是「預設可以，除非說不行」，所以表裡只有例外，少一列不會讓誰進不來，也不用在建立專案、範例和草稿時各補一筆。`decide()` 從事實算出結果，沒有第二份權限要保持一致。
761. **等待之後再問一次 `Gate`。** 讀取和平台動作在 `await` 之後、回答之前，用同一個角色重新打開專案（`actions/invoke.ts` 的 `still`）。只檢查開頭的話，匯出或 SQL 算到一半改成私人，結果還是會交出去。人自己做的改動不重問：移除自己之後，動作仍然成功。
    重問時也問憑證，都在 `Gate.open`。AI 夥伴帶來的那個 token 作廢了就回 `not_found`：只看專案和 AI 夥伴的話，它還有另一個 token 時，作廢的那個算到一半的寫入仍然會存。APP 的 Session 另外有 `stopped()`，由 `auth/apps.ts` 鑄造時放進去：`ended`（分頁的瀏覽器權限關掉、APP 後端的請求被中斷）回 `not_found`，`held`（分頁被人接手或暫停）只擋寫入，回 `not_allowed`。人的登入結束不影響已經開始的寫入，APP 後端的請求除外。
762. **長的下載每 0.2 秒重問，中斷時讓連線出錯，不正常結束。** `core/streams.ts` 的 `whileAllowed`。正常結束的話，收的人會以為拿到了完整的檔案。

### 側邊欄跟著別人的改動（0.2）

763. **用輪詢，不用推送。** 編輯器本來就每 2 秒問一次版本，專案列表也是輪詢。推送要多維護一條長連線、斷線重連、每筆寫入通知誰，以及權限被收回時關掉它，換到的只是少等 1 秒。所以看得到頁面時每 2 秒問一次 `projects.versions`，一次問完專案列表和所有讀過的樹，版本變了才重讀那一份。
764. **`ReadView.treeChangedAt()` 看的是樹，不是專案時鐘。** 時鐘在每次存文件、每次寫格子時都會往前，用它會讓打字的人每 2 秒重讀整棵樹。它取節點的 `_rev`、節點的刪除版本和 `floor` 的最大值。這比 `basis` 多說了一件事：改到的是樹。所以只給看得到全部節點的人，AI 夥伴、APP 和訪客拿到的仍是 `basis()`，動作本身也只給人用。
765. **畫面上的樹是「伺服器說的」加上「還沒回答的寫入」。** `workspace.ts` 的 `TreeState` 分開存這兩份，重讀時把還沒回答的寫入再套一次，失敗時只拿掉那一筆。原本存的是套用後的結果，失敗時放回寫入前的節點，中間要是重讀過，會蓋掉別人的改動。
766. **正在打名字或拖動時，別人的改動先不進樹。** 列會從手底下移走，而且寫入帶的 `basis` 會變新，蓋掉別人剛改的名字也不會有衝突說明。

### 文件的 Markdown 自己寫（0.2，決定 47）

767. **`blockMarkdown` 不再呼叫 BlockNote 的 exporter。** 第 102 條的 `blocksToMarkdownLossy` 寫出來的裸網址、相鄰的強調和反斜線，BlockNote 自己的解析器讀不回來。先試過在它的輸出上修補，每修一種就多一種例外，所以改成自己寫，只有解析還用 BlockNote。它是純函式，伺服器和瀏覽器共用，不需要 `document`。這也讓 `loadDoc` 能在讀取時重新產生 `md`，存著的 `md` 只剩修改紀錄和搜尋在用。
768. **序列化在主程序裡跑，所以不能用會回溯的正規式。** 一個區塊最多 10 萬字，解析還在子程序裡，序列化不是。用 16 種重複字元、4 種區塊、3 種樣式各 9.5 萬字量過，最慢 10 毫秒。
769. **`shape.ts` 從 `blocks.ts` 分出來，給瀏覽器用。** 規則的訊息只寫鍵，中文在 `blocks.ts` 查，所以瀏覽器不會帶到 `core/text.ts`。在頁面裡關掉 zod 的 JIT：它建立 schema 時會試 `new Function`，CSP 每次都回報一筆錯誤。

### AI 夥伴自己上線 APP（0.3，決定 54）

770. **`WriteAction` 多一個 `landed`。** 上線會打開新的位址、留住那一版、收掉通知，這些在專案的 `data.db` 以外。放在 `prepare` 時，之後的版本衝突擋得下換版，擋不下它們。`landed` 在交易成功之後同步執行，被退回或試跑的寫入不會走到。
771. **AI 夥伴的上線不經過 `apps.publish`。** 那個動作只給人用，帶 `basis`。`apps/going-live.ts` 自己重新打開專案、在同一段同步程式裡查完每個條件再 `commit`，因為條件看的不只是那一列有沒有變。

### 讀取不再每次重讀整棵樹

780. **節點樹留到下一次有人寫入（`gate/tree.ts`）。** 原本每個 `ReadView` 都讀一次全部節點，一次寫入讀三次；5000 個列文件的專案，讀一頁文件的時間幾乎都花在這裡。現在以資料庫連線為鍵記住一棵，倒回會換連線，所以不會留到舊的。
    - 新舊看專案時鐘和 SQLite 的 `total_changes()`。別的連線寫入時，時鐘看得出來；這條連線寫了任何一列，不管有沒有推進時鐘，`total_changes()` 都看得出來。所以之後多一條不經過 committer 的寫入，也不會讀到舊的樹。
    - 交易裡一律直接讀，也不存。committer 把交易前讀到的樹交給交易中的 view，寫到節點、`_aina_row_docs`、APP 的資料夾，或讓列文件出現或消失的列和表之後就不再用它。這樣的寫入結束後要重讀；其他寫入結束後，`treeStands` 說樹還是同一棵。
    - 只有「人」和「AI 夥伴」看到的那兩份留著。APP、連結和還原點各有自己的範圍，每次從共用的原始資料算，不會混到。
    - 節點物件是大家共用的，所以凍結，改到會直接丟錯。每個打開過的專案多佔一棵樹的記憶體，5000 個列文件約 2.7 MB。
781. **`ReadView` 多了 `extentOf` 和 `listOnly`。** 資料庫在最後加一列，只需要最大的位置和「會不會太大」，原本為此把整張表讀兩次。`extentOf` 在 SQL 裡回最大的位置和總位元組數。位元組數不會比 UTF-16 的長度小，所以沒超過 `limits.size` 就不用再算；超過時照舊逐列計算，拒絕的條件沒有變。用 `length(CAST(… AS BLOB))`，因為 macOS 內建的 SQLite 可能沒有 `octet_length`。
    - `listOnly` 只拿指定的欄位，或照某一欄排序的一頁。沒有條件、排序和小計的 `database.query` 只解析那一頁，沒有連結欄位的 `database.rows` 輪詢只解析改過的列。有連結時要讀全部的列才知道名稱，沒有變。
    - 透過檢視連結讀時，`listOnly` 退回讀整列，因為 `throughLink` 要整列才判斷得出來。
    - 有條件或排序的查詢還是解析整張表。解析過的列沒有留著：上限是 5 萬列，每張表會長期多佔幾十 MB。

### 子程序的第一次和文件的讀取（2026-12-29）

772. **映像裡的子程序從一個編譯好的檔拿套件（`isolate/pack.ts`）。** 為什麼不連 Aina 的程式一起打包、平常要不要先開一個備用的，寫在決定 33 的「第一次為什麼慢」。
773. **存著的區塊依內容記住（`kinds/doc/stored.ts`）。** 讀一份文件，和寫入的每一步，都要把每個區塊檢查過並變成 Markdown。兩者只由 `content` 的文字決定，所以用文字當鍵，寫入、撤銷和倒回都不必清掉什麼。記住的物件是凍結的，因為每個讀的人拿到同一個。誰看得到哪一段不在裡面：`withoutUnseen` 照舊每次各自算。最多記四百多萬字，約 25 MB。
774. **`patches/parse5` 讓長文件的解析時間跟著長度走。** parse5 從最後一個節點開始拆，jsdom 每拆一個就從頭數一次前面有幾個，5000 段的文件有一半以上的時間花在這裡。改成從第一個開始拆，結果相同。升級 parse5 後 patch 沒有套用時，`kinds/doc/long-html.test.ts` 會失敗。

### 寫入不隨專案變慢

790. **全文索引只存詞，哪一筆屬於哪一列記在 `_aina_fts_rows`。** 原本列的主鍵是 FTS5 的 `UNINDEXED` 欄位，要拿掉一筆就得讀完整個專案的索引，所以改一格的時間跟著旁邊的大表變長。現在先用主鍵查到編號，再依編號刪除。索引是 contentless（`contentless_delete`），刪除不用把舊內容重新斷詞，也不再多存一份內文；代價是索引裡的文字讀不回來，搜尋結果的文字本來就是從原本那一列取的。
    - `reindexRows` 先刪完再寫，而且不用 `RETURNING`：兩者都會讓 FTS5 提早把記憶體裡的一批寫出去，五萬列時慢六到十倍。
    - 列每次重做索引都拿新的編號，和以前一樣。一個節點只列前 5 段，哪 5 段由編號決定，沿用舊編號會改變搜尋結果。
    - `0002_search_keys` 搬的是已經切好的詞。五萬列、每列 20 字約 0.2 秒，每列 374 字約 2.8 秒，都含升級前的複本，每個專案只在第一次打開時跑一次。升級前的還原點取出時也要跑，所以看一次最大的那種還原點從 0.6 秒變成 2.6 秒。
    - 每條連線記住 100 句編譯好的 SQL（`store/sqlite.ts` 設定 `Database.MAX_QUERY_CACHE_SIZE`）。改一格在 `data.db` 就用到約 20 句，剛好是 Bun 預設的上限，超過時每一句每次都要重新編譯：`reindexRows` 還用六句時，改一格的指令數多兩成。輪流做不同的讀寫時，100 句比 20 句快約 16%，40 個打開的專案共多佔約 3 MB。
    - 舊索引的頁面留在檔案裡給之後的寫入用，不縮小檔案（`data.db` 不能 `VACUUM`）。
791. **一列在一次寫入裡只驗證一次。** 從請求或資料庫進來時，`AnyTable.typed` 用那張表的 schema 檢查，並記住檢查過的那個物件。之後 `nodeOf`、`searchOf`、`rules` 和 `settle` 拿到同一個物件就不再檢查，拿到別的物件（別處直接從資料庫讀出來的列）照樣檢查。所以邊界的檢查沒有變少，只拿掉同一列重複的八次。
792. **寫入把自己的紀錄直接交給 `drainOutbox`。** `_aina_outbox` 照樣在同一個交易裡寫入，log.db 提交後才刪，所以每個當機點的結果都和以前一樣。只有前一次留下來的紀錄才從 `_aina_outbox` 讀回來解析。

### 拿掉試算表（決定 86）

800. **`kinds/sheet/` 只剩 migration。** `0001` 已經發布，不能改也不能刪；`0002` 把底下的頁面移走，再刪掉整套表。舊還原點打開時照順序跑這兩支，所以不用另外處理。`migrations/` 的資料夾名稱就是那一套的名稱，留著才接得上。
801. **`defineTable` 沒有 `derived`，committer 沒有 `ownRevs`，還原沒有 `carry`。** 三個都只有試算表在用。

### 工具清單比伺服器舊的 AI 夥伴

802. **MCP 入口把文字的 `"true"` 和 `"false"` 讀成布林值，只在欄位不收文字、只收布林值時。** AI 工具會把工具清單存著，Aina 更新後可能還在用舊的。清單裡沒有的欄位沒有型別，`true` 就會變成文字送來，新欄位怎麼送都被退回。只看最外層的欄位，也只認這兩個字，所以標題叫 `true` 的文件還是文字。HTTP 不做這件事：網頁和伺服器是同一版。
