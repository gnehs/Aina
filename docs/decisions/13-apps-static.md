# AI 自己寫的 APP：第一段（2026-12-22）

使用者要的是「前端靜態，就是改東西後 vite build 成靜態的」。這一段照這樣做：Agent 用 git 推前端程式，平台建成靜態 APP 並上線（決定 54；原本每一版都要人預覽後按上線）。**aina 不執行任何專案的程式。**（2026-12-24 起 APP 可以有後端 `server/`，由執行程式在隔離裡跑，見決定 28。）

補充規格第 3、5、8.1、11、13 節，接在 `07-project-apps-monorepo.md` 後面。不同的地方以這份為準。

> **網址和隔離方式已經改成決定 26。** APP 現在在 `/app/<名稱>/`，沒有自己的網址、cookie 和 `AINA_APP_ORIGIN`。下面提到「每個 APP 一個網址」「網址、開啟 APP 的 session」「重新確認登入」「不會自動重建」的地方，以決定 26 為準。

## APP 節點的畫面

打開 APP 節點時，標題列以下只有一個 iframe，顯示上線版。版本、上線和下線、建置結果、打開時的錯誤、Git 位址都在「詳細資訊」面板。

- 按某一版的「預覽」，同一個 iframe 換成那一版，上面一行寫「正在預覽第 N 版」，可以回到上線版。「在新分頁開啟」在詳細資訊裡。
- 沒有頁面可顯示時（還沒上線、已下線、建置失敗、載入中、15 秒載不進來），主畫面用一句話說明。只能檢視的人沒有按鈕。
- 換版時 iframe 整個換新。回到節點一律從上線版開始。
- iframe 的 sandbox 是 `allow-scripts allow-forms allow-modals allow-downloads`。沒有 `allow-same-origin`，所以裡面的網頁沒有自己的來源，讀不到 Aina 的頁面和 cookie；也不能把上層頁面導走或開新視窗。
- 「開放」設定（只有我和開發者、專案成員、有連結的人）的畫面在詳細資訊，排在版本前面，標題列只在開放給有連結的人時出現標示。伺服器還沒提供，`ui/kinds/app/access.ts` 回 null，畫面上什麼都不出現。
- 「載不進來」只靠逾時判斷。伺服器回了錯誤頁時瀏覽器一樣回報載入完成，畫面上看到的就是那張錯誤頁。

## 做什麼

- 每個專案一個 git repo，裡面是 Bun workspace，可以放多個 APP。
- 樹上多一種節點「APP」。建立節點時平台放進一份範本。
- push 之後平台自動建置。錯誤附檔案、行號和怎麼改，`git push` 的輸出和 `get_app` 都看得到。
- 專案擁有者的 AI 夥伴推的版本建置成功就上線（決定 54）。人在 APP 節點上預覽、上線其他版本，或換回任何一版。上線以一個 APP 為單位。
- 每個 APP 有自己的網址。登入的人用自己的權限透過它讀寫資料，紀錄寫「小明，透過行程地圖」。
- 倒回還原點時，上線的版本和程式一起回去。

## 不做

伺服器端程式、指令執行、runner、分身、自動試用、cron、app 宣告的 MCP 動作、核准套件的申請流程、不用登入的公開 APP、自訂資料表和 migration。資料一律用現有的資料庫節點。

## 架構

```
Agent ── git push ──→ /git/<專案>.git ──→ 檢查 ──→ projects/<id>/app.git
                                                      │ 只讀 git 物件，不 checkout
                                                      ▼
                                          建置子程序（esbuild 的 WASM 版）
                                                      │ 靜態檔
                                                      ▼
人 ── 預覽、上線 ──→ APP 節點          projects/<id>/app-builds/<建置>/
人 ── 開 APP ──→ /app/<名稱>/ ──→ _aina/api/<動作> ──→ invoke（同一條流程）
```

| 東西 | 放在哪裡 | 倒回時 |
|---|---|---|
| 程式 | `projects/<id>/app.git`，只有 `aina` 碰得到 | 新增一個 commit，內容和當時相同 |
| 上線的是哪一版、main 指到哪個 commit | `data.db`（`_aina_apps`、`_aina_app_repo`） | 一起回去 |
| 建置結果、錯誤、版本清單 | `log.db` 和 `app-builds/` | 不變，舊版永遠換得回來 |
| 網址、開啟 APP 的 session | `aina.db` | 不變 |

repo 放在 `projects/` 而不是決定 01 寫的 `workspaces/<id>/app/`。做法和檔案庫一樣：真相只有平台碰得到，`workspaces/` 之後放 runner 用的副本。Agent 的指令如果能改 `.git/config` 或 hook，平台在上面跑 git 就等於替它執行程式。

## 決定 07 留下的問題

- 資料夾：`apps/<名稱>/` 是 APP，`packages/<名稱>/` 是共用的套件。進入點固定是 `src/main.tsx`，宣告寫在 `aina.json`。
- push 之後只建置有改到的 APP。`apps/<名稱>/` 或 `packages/` 的內容和某一次成功的建置相同時，直接用那一次。
- 上線和回滾以一個 APP 為單位。這一段沒有 migration，APP 之間沒有共用的資料表結構要一起換。
- 沒有 `bun.lock`。平台不安裝套件，核准的套件版本由平台決定，整台 Aina 都一樣。

## 建置：為什麼不是 Vite

先做實驗：一個惡意專案，十九種寫法，看工具會不會執行它的程式或讀到專案外的檔案。

| 工具 | 執行了專案的程式 | 讀到專案外的檔案 |
|---|---|---|
| `Bun.build` | 有。`with { type: 'macro' }`、`macro:` 前綴和跳脫字元寫法都會在建置時執行 | 相對路徑、絕對路徑、symlink、tsconfig `paths`、CSS `@import` |
| Vite 8（`configFile: false`、關掉 postcss 和 `.env`） | 沒有 | 以上全部，加上 `import.meta.glob`、`file://`、`?raw`、package.json `imports` |
| esbuild，所有檔案由記憶體提供 | 沒有 | 沒有 |

選 esbuild 的 WASM 版（`esbuild-wasm`，MIT）：

- 它只轉譯和打包，沒有執行使用者程式的功能，也不讀 vite、postcss、tailwind 的設定。
- 在瀏覽器用的那個版本沒有檔案系統，工具本身讀不到磁碟。專案的檔案從 git 物件讀進記憶體再交給它。
- 建置在 `isolate/` 的子程序裡跑，有逾時和記憶體上限。
- 開一次約 30 毫秒，建一個 React APP 約 0.1 秒。

代價是沒有 Vite 的外掛、Tailwind 和 HMR。範本附一份基本樣式。平台不做型別檢查，Agent 在自己的電腦上做。

核准的套件：`react`、`react-dom`、`@aina/sdk`（含 `@aina/sdk/style.css`）。（其他 npm 套件見[決定 32](32-app-packages.md)，不再逐一核准。）

## 威脅和對策

| 威脅 | 對策 |
|---|---|
| repo 裡的 hook、filter、submodule、LFS、`ext::` | 平台只用讀寫 git 物件的指令，不 checkout、不 merge、不連外。不讀系統和使用者的 git 設定，`GIT_ALLOW_PROTOCOL` 是空的，hook 路徑指向 `/dev/null`。symlink 和 submodule 在 push 時退回 |
| 很大的 push、解壓縮後爆掉 | 收到的大小、單一物件的記憶體、檔案數、每個檔案和整棵樹的大小、時間都有上限。檢查通過才會進 repo，沒通過的留在隔離區並刪掉 |
| 建置時執行程式或讀檔 | 見上一節 |
| 惡意 APP 偷平台的登入 | APP 沒有自己的來源，見決定 26。平台的 cookie 不設 `Domain`，又是 `HttpOnly`。HTTPS 時改用 `__Host-` 開頭的名稱，子網域不能替平台塞一個假的登入 |
| APP 讀寫它不該碰的資料 | 只能呼叫開放給 APP 的動作，只看得到 `aina.json` 宣告過的節點。限制放在可見範圍和 committer，不是只在路由檢查 |
| 藏起來不給 Agent 看的節點，經由 APP 流回 Agent | APP 是 Agent 寫的，讀到的東西可以從錯誤回報或別的資料庫送回去。所以不給 Agent 看的節點，APP 也看不到，即使之前宣告過、開的人自己看得到 |
| 用高權限的人的身分做事 | APP 的權限最高是「使用」，再和這個人在專案的角色取較低的。每個請求重新計算 |
| 沒上線的版本亂寫資料 | 預覽一律唯讀，只有「開發」以上能開 |
| Agent 把不該上線的版本放上線 | 只有擁有者自己的 Agent 可以，而且只在決定 54 的條件都成立時，每一項在上線那一刻重新查。撤銷不能改上線的版本，否則 Agent 可以用撤銷來換版 |
| 把資料送到外面 | CSP `default-src 'none'`，腳本、樣式、連線都只能是自己的網址；不能送表單到外面、不能開新視窗、不能用 worker。另加 `Connection-Allowlist`，只列 APP 自己的路徑，擋 WebRTC 和離開 APP 的導覽 |
| 登入過期後回不到登入頁 | APP 重新載入後看到「需要登入」，重新整理就到登入頁，登入後回到同一處 |
| 點擊劫持 | 平台是 `frame-ancestors 'none'`，APP 是 `'self'`，只有 Aina 放得了它。APP 也不能放 iframe |
| 舊版留在瀏覽器裡，回滾沒用 | 禁止 service worker，HTML 不快取 |

## 擋不住的

- `Connection-Allowlist` 只有 Chromium 152 以上支援。Safari 和 Firefox 上，WebRTC 由平台的程式拿掉，導覽由外框擋住（決定 26）。剩下 Safari 的 `preconnect`，主機名稱可以夾帶幾十個字。它讀得到的只有宣告過的節點，上線前看得到清單。
- repo 是整個專案共用的。設成不給 Agent 看的 APP 節點，它的資料夾名稱和程式碼在 repo 裡仍看得到。會不想讓 Agent 看到的內容不要寫進程式。
- 寫程式的 Agent 本來就能用 MCP 讀專案資料，送到哪裡 Aina 管不到（決定 01 第 2 項）。
- 同一個網域底下的 HTTP（沒有 TLS）沒有 `__Host-` 可用，子網域能替平台塞 cookie。對外請用 HTTPS。

## 預設，使用者可以改

- 上線和換版：只有擁有者。他自己的 AI 夥伴的新版會自動上線，可以改成每次都要他按（決定 54）。
- 預覽：開發以上，只能讀，用正式的資料。分身做好後改成在副本上試。
- 人第一次按上線要確認，並列出它會讀寫的節點和會連到哪裡。曾經上線的版本換回去不再確認，按一下就好。
- 12 小時沒有動作的頁面會自己重新載入。在 Aina 還登入著的人感覺不到。
- 沒上線過的版本每個 APP 留最近 20 個，上線過的永遠留著。
- Aina 升級後，舊版本繼續用當時的 SDK 和 React。
- APP 裡的外部連結按了會先問人。要連的網站寫在 `aina.json`（決定 46、54）。
