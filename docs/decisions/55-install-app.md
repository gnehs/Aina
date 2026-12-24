# 55　把 APP 加到主畫面（2026-12-24）

AI 夥伴做的 APP 可以加到手機的主畫面或電腦的 Dock，有自己的圖示、名稱和視窗，和 Aina 分開。

![電腦上的說明，下面有兩個可以複製的網址](assets/app-install-dialog.png)

![手機上的說明，列出 iPhone 的步驟](assets/app-install-dialog-mobile-dark.png)

![APP 自己那一頁再問一次](assets/app-install-confirm.png)

## 使用者看到什麼

- APP 上線後，詳細資訊的「在新分頁開啟」旁邊有「加到主畫面…」。打開是各種裝置的步驟和這個 APP 的網址，和「安裝 Aina…」（決定 53）同一個樣子。
- 瀏覽器支援 `navigator.install()` 時（HTTPS 或 `localhost` 的 Chrome、Edge 158 起），最上面多一個「安裝到這個裝置」。按了打開 APP，上面有一個小對話框，寫著 APP 的名稱和「安裝到這個裝置」、「取消」。再按一次，瀏覽器才問要不要安裝。Aina 已經裝了也能這樣裝。
- 裝好或取消後對話框就關掉，留在 APP。沒裝起來時說一句話，請他照 Aina 裡的步驟做。
- 不支援時沒有按鈕，只有步驟。分享連結的網址沒有按鈕。
- 開放給有連結的人時，擁有者多看到一個不用登入的網址。
- 名稱和圖示是在 Aina 裡設定的那一個。圖示是白色圖案放在 APP 的青色底上。
- 換版後打開就是新版，不用重新安裝。
- 登入過期時，不管正開著還是重新打開，登入後都回到這個 APP。
- 預覽版和開發模式沒有這個選項，它們的頁面也不附安裝資料。

## 先量了什麼

用一個同時提供 Aina 和 APP 的小原型量。做好後，在 iPhone 模擬器上用 `localhost` 和區域網路的 HTTP 位址各走一次：加入、打開、登入、換版、登入過期、連結失效。Chromium 用 `verify-install.ts` 確認安裝條件和登入過期。

| | iPhone（iOS 27.3 模擬器） | Chromium 156 和 161（Linux） | Android |
|---|---|---|---|
| Aina 和 APP 能不能都裝 | 可以，實測先裝 APP 再裝 Aina | 可以，但 Aina 先裝好後就沒有安裝 APP 的按鈕 | 沒有實測。依文件，限制應該和電腦版相同 |
| 名稱、圖示、視窗 | 各自正確 | 各自正確 | 沒有實測 |
| 登入 | 每個主畫面圖示各有一份，第一次打開要登入 | 和瀏覽器共用 | 沒有實測 |
| 登入過期 | 同一個視窗裡登入，回到 APP | 同一個視窗裡登入，回到 APP | 沒有實測 |
| 換版 | 重新打開就是新版 | 重新打開就是新版 | 沒有實測 |

量到的事決定了下面的做法：

- **WebKit 抓 manifest 不帶登入**，頁面要求它帶也一樣，還會附上 `Origin`（用 Playwright 的 WebKit 量的，真的 Safari 沒有另外量）。所以要登入的 APP，Safari 拿不到 manifest，名稱和圖示靠頁面上的 `<title>` 和 `apple-touch-icon`，打開的是加入時的網址。上面 iPhone 那一欄就是這樣走完的。用分享連結打開的拿得到。
- **iPhone 抓 manifest 裡的圖示時不帶登入**，抓不到就改用網站根目錄的圖示，也就是 Aina 的。manifest 裡直接放圖（`data:`）它也不用。只有頁面上的 `apple-touch-icon` 直接放圖才對。
- **Aina 已經裝成獨立視窗時，Chromium 把 APP 的網址當成 Aina 的一部分**，網址列只提供「在 Aina 中開啟」。APP 那一頁呼叫 `navigator.install()` 仍然會跳出這個 APP 的安裝視窗。不支援它的瀏覽器，說明畫面寫了解法：先移除 Aina，裝好 APP，再把 Aina 裝回來。

## 怎麼做

直接打開 APP 的網址時，外面是平台自己的頁面，APP 在裡面的沙盒框架（決定 26）。安裝資料只加在外面那一頁，APP 碰不到，也不能換掉。

- `<APP 的路徑>_aina/manifest.webmanifest` 由平台產生。`id`、`scope` 和 `start_url` 都是 APP 自己的路徑，以後不能改，裝置靠它認出同一個 APP。Aina 自己的還是 `/`。
- 圖示在伺服器上從圖示集畫成 PNG，直接放進 manifest 和頁面，所以沒有另外的圖示網址要守。圖示集以外的名稱用預設圖示。
- 用 HTTP 打開時，瀏覽器不說這個要求是開新頁還是放進框架，外面那一頁就出不來。這時 `start_url` 和說明畫面的網址改用 `<APP 的路徑>_aina/open`，那裡一定是外面那一頁。
- 框架裡的頁面沒有登入時，會告訴外面那一頁。外面那一頁先把框架重放一次，因為 HTTP 下可能只是 APP 自己換頁沒帶到登入。還是沒有登入才整頁重新載入，接著就是原本的登入流程。APP 也送得出這個訊息，效果只有重新載入自己的頁面，路徑出不了自己的範圍。
- 瀏覽器自己的安裝提示（`beforeinstallprompt`）擋下來，不打擾只是來用的人。

## 誰能拿到

manifest 裡有 APP 的名稱和圖示，所以和 APP 本身同一套檢查：上線版看登入和開放範圍，分享連結看連結。其他情況的回應和不存在的 APP 一模一樣：沒登入、沒有權限、連結關掉或換掉、預覽版、開發模式、APP 自己的程式來要。測試比對狀態、全部標頭和內文。

外面那一頁的 CSP 多了兩項，其他頁和 APP 自己的 CSP、sandbox、`Connection-Allowlist` 都沒有動：

| 多了什麼 | 誰能走 | 擋在哪 | 測試（`server/src/adapters/`） |
|---|---|---|---|
| `manifest-src` 只有這個 APP 的 manifest 網址 | 瀏覽器替外面那一頁抓安裝資料 | 其他網址還是 `default-src 'none'`；伺服器再查一次登入或連結 | `apps.test.ts`「is the platform’s own, runs one script, and frames nothing but this app」 |
| `img-src data:` | 外面那一頁自己的圖示，圖是平台畫的，不會連出去 | 這一頁只有平台的一支程式，來自專案的只有名稱，而且是純文字 | 同上，和「shows the title as text, whatever it says」 |

## 取捨

- **分享連結的密鑰會留在裝置上。** 連結的主畫面圖示只有這個網址可以開，所以拿到那台裝置的人就能開 APP。Android 的 Chrome 製作圖示時，可能會把名稱、圖示和網址送到 Google 的伺服器，這點還沒有查證，也沒有實測。要收回就更換或關閉連結，舊圖示會變成「找不到這個 APP」，得重新加入。
- 名稱和圖示由裝置保存，在 Aina 改了之後不一定會跟著變，要變就移除再加一次（沒有實測）。
- `navigator.install()` 很新，只有一個瀏覽器引擎有，之後可能會改。使用者知道後決定用（2026-12-24）。只用在功能偵測到的地方，改了或拿掉時回到原本的步驟。
- **要按兩下。** Aina 的頁面不能替 APP 安裝：指定 manifest 網址時，瀏覽器抓它不帶登入，而 APP 的 manifest 要登入或分享連結才拿得到（Chromium 161 實測是 `DataError`，改用 `blob:`、`data:` 也一樣）。讓 manifest 不登入也讀得到就能按一下，但知道網址的人都看得到名稱和圖示，沒有採用。
- 用中鍵按按鈕只會打開 APP，不會問。
- 瀏覽器本來就能替任何網頁做書籤或捷徑，預覽版也一樣。Aina 不提供名稱和圖示，打開時照樣檢查權限。
- 從主畫面切回還開著的 APP 時，看到的是原本那一頁，和一般分頁相同。關掉再打開就是新版。

## 誰能讓那一頁問

按鈕的網址是上線版加 `?_aina=install`。那一頁一載入就把它從網址拿掉，框架裡的 APP 看不到，`id` 和 `start_url` 不變。

- 按鈕按下時，Aina 在 `localStorage` 記下時間和 APP 的路徑。外面那一頁核對到一分鐘內的紀錄才問，用完就刪。APP 沒有來源，寫不到這裡。所以帶標記的網址本身問不出來：APP 寫進資料庫的連結、別的網站、手打的網址和書籤都一樣，整頁重新載入也不會再問。
- 對話框也只在這些都成立時才放進頁面：上線版、已登入且打得開、不是 AI 夥伴的試用分頁、瀏覽器說是 Aina 自己的網址開的（`Sec-Fetch-Site: same-origin`）。沒有權限的回應和不存在的 APP 一樣。
- 對話框關閉後 5.5 秒內，APP 不能跳出「離開 Aina」的詢問：按「取消」的那一下還算數，焦點又回到 APP，不擋的話會被當成在 APP 裡按的。
- APP 的框架自己呼叫 `install()` 是 `SecurityError`。

測試在 `server/src/adapters/app-install.test.ts`、`app-backend.test.ts`（試用分頁）和 `web/scripts/verify-install.ts`。外面那一頁的 CSP 沒有改。

## 不做

- 離線使用和推播。
- APP 自己指定圖示、名稱、顏色或捷徑。
