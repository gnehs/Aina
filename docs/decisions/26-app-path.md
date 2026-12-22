# APP 的網址改成 /app/{id}（2026-12-22）

使用者要的是「開發網頁功能應該給主要的 bun 透過 vite 等方式反向代理，變成 http://localhost:3000/app/{id} 之類的」。這一份取代決定 13 的「網址」「怎麼登入」和隔離方式，其他照舊。

## 使用者看到什麼

- APP 的網址是 `http://<Aina>/app/<名稱>/`。不用設定子網域、DNS 或萬用憑證，裝好就能用。
- 在 Aina 裡打開 APP 節點，APP 就在主畫面。「在新分頁開啟」也打得開，網址會跟著 APP 換頁。
- 已經上線的 APP 照常打開，第一次打開會慢幾秒。
- 舊的子網域網址不能用了，`AINA_APP_ORIGIN` 已經拿掉。

| 網址 | 內容 | 誰能開 |
|---|---|---|
| `/app/<名稱>/` | 上線版 | 看「開放給誰」 |
| `/app/<名稱>/preview/<第幾版>/` | 還沒上線的版本，只能讀 | 開發以上 |
| `/app/<名稱>/link/<隨機碼>/` | 給有連結的人，只能讀 | 有連結的人 |
| `/app/<名稱>/dev/` | 開發伺服器的即時畫面，只能讀 | 開發以上 |

`link` 和 `dev` 兩種在後面的段落做，做好之前和不存在的網址一樣。

- `<名稱>` 沿用原本的，不會變。
- `/app` 底下沒有 Aina 自己的畫面。`preview`、`link`、`dev`、`api` 和 `_aina` 開頭的路徑是平台保留的，`api` 留給決定 28。
- 不存在、沒上線、沒權限的回應，位元完全相同。沒登入時不管名稱對不對，都是同一張登入頁。

## 隔離：APP 沒有自己的來源

`/app/` 底下所有裝著 APP 內容的回應都帶 `Content-Security-Policy: sandbox`，而且沒有 `allow-same-origin`。瀏覽器因此把 APP 當成不透明來源：和 Aina 同一個主機，但不是同一個來源。

先做實驗才採用。三個瀏覽器都測了直接打開和放在 iframe 裡，cookie 的 `SameSite` 測了 `Lax` 和 `Strict`：

| 項目 | Chromium 161 | WebKit 26.5 | Firefox 153 ESR |
|---|---|---|---|
| 讀 Aina、別的 APP、別的 APP 的憑證 | 讀不到 | 讀不到 | 讀不到 |
| 讀 `document.cookie`、儲存空間、父頁 | 丟錯誤 | 丟錯誤 | 丟錯誤 |
| APP 發出的請求帶 Aina 的 cookie | 不帶 | **會帶**，指定 `credentials: 'include'` 或 `no-cors` 時 | 不帶 |
| CSP 寫到路徑，擋掉 `/app/<自己>/` 以外的請求 | 擋住 | 擋住 | 擋住 |
| 導走上層、新視窗、`javascript:`、`blob:`、`data:`、各種 worker | 擋住 | 擋住 | 擋住 |
| 直接打開時，用導覽把資料帶到外站 | `Connection-Allowlist` 擋住 | **擋不住** | **擋不住**（沒有這個標頭） |
| 直接打開時，用 `pushState` 把網址列改成 `/login` | **擋不住** | 擋住 | **擋不住** |
| 放在 iframe 裡，做上面兩件事 | 擋住 | 擋住 | 擋住 |

兩個守不住的地方這樣補：

**WebKit 會帶 cookie。** 不能只靠瀏覽器，所以有三層：

1. CSP 的 `connect-src`、`img-src` 等只列 `/app/<自己>/`，請求在瀏覽器裡就被擋掉。
2. Aina 自己的路由拒絕 `Origin: null`，也拒絕 `Sec-Fetch-Site` 是 `cross-site` 或 `same-site` 而且不是頁面導覽的請求。讀和寫都擋。
3. `/app/` 的回應只給 `Access-Control-Allow-Origin: *`，從來不給 `null` 或 `Access-Control-Allow-Credentials`。APP 的 HTML 完全不給。

**直接打開時逃得出去。** 瀏覽器直接打開 APP 的網址時，回一張平台的外框頁，裡面用 iframe 放同一個網址的 APP。外框的 `frame-src` 只准這個 APP 的路徑，三個瀏覽器都因此守得住，網址列也只有外框能改。

外框頁是平台自己的頁面，不帶 CSP `sandbox`：帶了而沒有 `allow-same-origin`，裡面的 iframe 就認不得它，也收不到登入。條件：

- `default-src 'none'`，`script-src` 只准一支固定的檔案，`frame-src` 只有這個 APP 的路徑，`frame-ancestors`、`base-uri`、`form-action`、`object-src` 都是 `'none'`。
- 唯一來自專案的內容是標題，當文字輸出。
- 只有 `Sec-Fetch-Dest: document` 才回外框。沒有這個標頭或是別的值，一律回帶 sandbox 的 APP。兩種都是 `private, no-store`，加 `Vary: Sec-Fetch-Dest, Cookie`。
- 外框的程式只比對 `event.source`，只做兩件事：把網址列改成 APP 說的路徑、重新載入 iframe。兩件都限制在這個 APP 自己的路徑。

還守不住的：

- 太舊而沒有 `Sec-Fetch-Dest` 的瀏覽器（Safari 16.3 以前）直接打開時沒有外框，擋不住導覽外送。其他隔離不受影響。
- WebKit 的 `<link rel="preconnect">` 會對外站開一條空的連線。上面沒有內容，但主機名稱可以夾帶幾十個字。CSP 管不到，Chromium 由 `Connection-Allowlist` 擋住，Firefox 實測沒有連。單純的 DNS 查詢沒有測。

CSP 寫不出 IPv6 位址，所以用 `http://[::1]:3000` 打開 Aina 時 APP 不會顯示。改用 `localhost` 或主機名稱。

**WebRTC 由程式關掉。** 只有 Chromium 的 `Connection-Allowlist` 管得到它，所以平台放在每個 APP 最前面的那段程式（`sdk/src/closed.ts`）把 `RTC` 開頭的功能從頁面拿掉。APP 拿不回來：CSP 只准自己路徑下的程式，那裡回傳的程式只有平台打包的那一支，第一行就是這段；`eval`、行內程式、`blob:` 和 worker 都不能用，檔案庫的檔案不會以程式的類型送出。APP 自己放一個 `srcdoc` 的 iframe 時，裡面能跑的還是同一支。以後如果有別的程式能在 APP 的頁面跑（例如開發模式），這一條就要重看。

### 標頭只有一個出口

`adapters/app-policy.ts` 是唯一產生這些標頭的地方。輸入是 APP 的路徑，和「這個版本已同意的網站」。清單現在永遠是空的，型別是 `OutsideHost`，只有檢查過的主機名稱才造得出來。清單只影響 APP 內容的 CSP，不影響外框。

`/app/` 的每個回應都從 `adapters/apps.ts` 的同一個地方送出，在那裡蓋上標頭。錯誤頁、平台自己出錯的 500、304、檔案、轉址和開發伺服器的回應都一樣。

## 憑證

APP 沒有 cookie 可用，改用平台放進 HTML 的短期憑證。

1. 瀏覽器導覽到 APP 的網址時會帶 Aina 的登入 cookie，所以發 HTML 的那一刻認得出是誰。
2. HTML 裡有一個 `<meta name="aina-app">`，放憑證、檔案簽章用的金鑰和路徑。
3. SDK 用 `Authorization: Bearer` 呼叫 `/app/<名稱>/_aina/…`。
4. 憑證 15 分鐘過期，SDK 在下一次呼叫前自動換新。舊的憑證被拿來換新時，整個頁面的憑證一起作廢。
5. 12 小時沒有動作就不能再換，頁面會自己重新載入。

憑證綁定登入、APP、網址種類和建置。**每個請求都重新計算**登入還在不在、權限、專案狀態、上線的是不是同一版。登出、停用、離開專案、下線、換版之後，下一個請求就失效。

憑證只在 aina 的記憶體。重新啟動後頁面會自己重新載入一次。

程式、樣式和圖片放在 `_aina/p/<鑰匙>/…`。這把鑰匙屬於一個登入和一個版本，只讀得到那一版的靜態檔，可以長期快取。

檔案庫的檔案需要網址（`<img src>`、下載），用簽章網址：`_aina/file/<頁面>/<期限>/<簽章>/<檔案>/<版本>`。一個網址只能讀一個檔案，最多一小時，頁面的憑證失效時一起失效。簽章由 SDK 用頁面自己的金鑰算，所以 `fileUrl()` 仍然馬上回傳。

擋不住的：APP 的程式可以把憑證寫進它宣告過的資料庫，讓別人拿去用。拿到的人能做的和 APP 自己能做的相同，也一樣會立刻失效。

### APP 在 iframe 裡換頁

APP 自己換頁或重新載入時，Chromium 和 Firefox 不帶登入 cookie，因為發起的是不透明來源。平台這時回一張小頁，請上層重新放一次 iframe。上層是外框頁或 Aina 的畫面，兩邊用同一種訊息：

| 訊息 | 意思 | 上層做什麼 |
|---|---|---|
| `{ aina: 'at', path }` | APP 換到這一頁 | 記住，直接打開時改網址列 |
| `{ aina: 'load', path }` | 請重新載入這個路徑 | 重新放一個 iframe |

訊息不帶權限。上層比對 `event.source`，路徑不在這個 APP 底下就忽略。

## 寫 APP 時不同的地方

| 功能 | 能不能用 |
|---|---|
| 模組、樣式、字型、圖片、`crypto.subtle`、下載、選檔 | 照常 |
| 換頁 | 用 `#/路徑`。`pushState` 改路徑在 Safari 會被拒絕，平台改成只記狀態、不改網址 |
| `localStorage`、`sessionStorage` | 沒有真的儲存空間。平台放了記憶體版，重新整理就清空。要留的寫進資料庫 |
| IndexedDB、Cache、cookie、service worker | 不能用 |
| 複製 | 要由點擊觸發。Aina 和外框的 iframe 給了 `clipboard-write` |
| 圖片畫進 canvas 後讀出來 | `<img>` 要加 `crossorigin` |

## 已經上線的版本

舊版打包了舊的 SDK，它呼叫 `/_aina/` 並用 cookie，在新網址不能動。每個版本都記得自己的 commit，repo 又只增不減，所以第一次打開時用同一個 commit 重新建置，版號和建置編號不變，不用重新按上線。

- 重建失敗時（例如正在忙）說請稍後再試，不會換成別的版本。
- 舊的 APP 若自己用 `location.pathname` 決定畫面，路徑現在多了 `/app/<名稱>`，要由 Agent 改。

這也改了決定 13 的「不會自動重建」：平台的執行方式改變時會重建，平常升級不會。

## 怎麼驗證

- `server/src/adapters/apps.test.ts`：標頭、外框的條件、憑證、權限，和 Aina 拒絕 `Origin: null`。
- `web/scripts/verify-apps.ts`：惡意 APP，直接打開和嵌在 Aina 裡各跑一次，外站收到 0 個請求。Chromium 每次都跑；裝了 WebKit 和 Firefox 就一起跑，沒裝會在結果裡寫明沒試。升級瀏覽器或改 `app-policy.ts` 時加 `VERIFY_ENGINES=webkit,firefox`，少一個就算失敗。Firefox 在 macOS 27 啟動不了，要用 `VERIFY_FIREFOX` 指到容器裡的 Playwright `run-server`。
- `web/scripts/verify-app-sdk.ts`：SDK 的每一種讀寫、下載、選檔、複製、換頁和重新整理，兩種打開方式各跑一次。

## 影響到的其他部分

- 拿掉 `AINA_APP_ORIGIN`、`app_sessions`、一次性代碼、`/auth/app`。
- 內建瀏覽器和終端機的 proxy 用名稱擋 Aina 的主機。APP 現在也在那個主機，所以一樣打不開，規則變簡單。
- Aina 主站的 CSP 多了 `frame-src`，只准 `/app/` 和檔案內容。`frame-ancestors 'none'` 沒有放寬。
- Agent 在瀏覽器裡測試 APP（決定 17）走同一個 `createAppSite`，不送登入 cookie。token 綁在分頁的票上，`auth/apps.ts` 的 `Tab`。
