# 61　AI 夥伴試 APP：看得到外部網站和手機尺寸

2026-12-24。需求在 [v0.3.md](../v0.3.md) 的「AI 夥伴做 APP 時少走冤枉路」。取代[決定 46](46-app-sites.md) 裡「AI 夥伴的瀏覽器一律連不到外部網站」，和[決定 17](17-browser-devtools.md) 裡「不做手機模擬」。

## 外部網站

AI 夥伴用 `browser_open` 的 `app` 試 APP 時，畫面裡的地圖底圖、外部圖片和 `fetch` 會有結果。連得到哪些，和人打開同一版時一樣：這一版在 `aina.json` 宣告，而且擁有者開著。

### 怎麼送

```
APP 的分頁 ─ Fetch 攔下 ─ 瀏覽器程式 ─ 問 aina 這一次可不可以
                              └─ 可以 ─ 空白頁代問 ─ proxy ─ 外部網站
```

APP 的分頁自己哪裡都去不了。它的 browser context 用一個全部拒絕的 proxy，Fetch 攔不到的（預先連線、WebSocket）也在那裡結束。

代問的是同一個 Chromium 裡另一個 browser context 的空白頁（`server/src/browser/outside.ts`），一個 APP 分頁一個，分頁換頁或關掉就跟著消失。它用 `fetch(…, { credentials: 'omit' })`，走瀏覽器程式的 proxy 程式，所以擋內網和擋 DNS 換位址的規則照舊。aina 主程式不代抓。

### 誰擋什麼

| 界線 | 誰在擋 |
|---|---|
| 只有這一版宣告、而且開著的 | aina 的 `reaches`。和 CSP 標頭用同一個 `outsideOrigins`，每個請求問一次，所以關掉後下一個就連不到 |
| 只有 https 的 443 埠 | 比對完整的來源 `https://主機` |
| 只有圖片、影音和 `fetch` | `outsideRequest` 看 Chromium 說的種類，頁面自己的 CSP 也照舊。預先載入圖片算圖片 |
| 內網和 Aina 自己 | proxy，連線時看名稱解析出來的位址。管理員替瀏覽器開放過的內網位址，這裡也不行 |
| 不帶、不收登入資料 | 空白頁沒有 cookie，`credentials: 'omit'` 讓它不收也不送。`Cookie`、`Authorization`、`Proxy-Authorization`、`Referer` 送出前拿掉，`Set-Cookie` 不交給頁面 |
| 不跟著轉址 | 收到 3xx 就結束，轉到哪裡都不送 |
| Aina 發給頁面的 token 不外送 | 打自己網址的請求走原本那條路，兩條路不共用標頭 |
| 人接手和暫停時不送 | aina 看 AI 夥伴的狀態，不是操作中就一律不行 |

CSP、sandbox 和 `Connection-Allowlist` 沒有放寬。CORS 由 APP 的分頁照常檢查，事先詢問（`OPTIONS`）也真的送到對方。

### 為什麼不直接放行

試過 `Fetch.continueRequest`。APP 的分頁有自己的 context，人的登入本來就帶不出去，但外部網站給的 `Set-Cookie` 會存下來，下一個請求帶回去。改寫標頭拿不掉 `Cookie`。關掉第三方 cookie 的設定只擋一般的，分區的（`Partitioned`）照存照送。所以改成代問。

### 和人打開時不一樣的地方

- **要整個收完才給畫面，最多 16 MB、20 秒。** `EventSource`、直播和很大的影片用不了。
- **APP 自己寫的 `Authorization` 也不送。** 規則是登入資料一律不帶，分不出哪一個是 APP 自己的金鑰。金鑰本來就不該放在畫面裡，要用後端的 `connect`。
- **預覽只送 `GET` 和 `HEAD`。** 預覽的按鈕不用人核准，所以不讓它送會改東西的方法。對方網站用 `GET` 也能改資料的話擋不住。上線版的按鈕要核准，方法不限。
- **接手和暫停時，外部的圖不會載入新的。** APP 是 AI 夥伴寫的，人接手時打的字不該被它直接送出去。交還時頁面重來，圖就回來了。
- **連線從伺服器發出**，不是從某個人的電腦。

### 守不住的

- **人接手時打的字，AI 夥伴知道有沒有，不知道是什麼。** 接手中，上線版的 `GET` 和預覽的請求照樣進 APP 的後端，人看到的 APP 才不會壞掉。後端是 AI 夥伴寫的，所以那段時間它碰過的都當作可能有人打的字（`actions/backends.ts`）：
  - 執行紀錄不逐筆寫，只在那個程序結束後留一筆，說明為什麼沒有細節。擁有者看到的也一樣。次數和時間也不寫，因為後端可以用它們傳話。
  - 交還時，還在做的執行立刻中斷，這個 AI 夥伴用那個 APP 的後端程序結束，記憶體和暫存檔一起消失。程序確定結束之前，它的請求回「忙碌中」。
  - 後端把字寫進專案的資料會被退回，送到外部服務也會被退回，和以前一樣。`waitUntil` 裡的也算。
  - 接手前就開始、接手時還沒做完的執行，也不寫細節。AI 夥伴自己用 `call_app` 等著的那一次，在人的第一個請求進後端之前中斷，不然後端可以把字從那裡回給它。
- APP 讀得到的資料，它能送到開著的網站，和人打開時一樣。決定 46「守不住的」照樣適用。
- APP 可以把 Aina 發給這一頁的 token 自己寫進網址或內容送出去。那個 token 綁在這個分頁上，拿到別處沒有用（決定 17）。

## 手機尺寸

`browser_act` 多一個動作 `resize`，`size` 填 `phone` 或 `desktop`。放在這裡是因為不用重新載入、一般網站也能用，工具也不會多一個。

- 手機是 390×844，有觸控。寬度、`hover`、`pointer` 的媒體查詢都像手機。
- 截圖一格就是一個畫面像素，和 `click_at` 的座標相同。比手機寬的網頁會像真的手機一樣縮小，按的位置會照著換算，付款這類按鈕照樣先攔下。
- 按下去仍然送滑鼠事件。手指按的位置會被 Chromium 挪到附近的按鈕，放開後才決定按到誰，兩個都可能不是剛才檢查過的那一個，要核准的按鈕就擋不住。代價是只聽 `touchstart` 的網頁不會有反應，滑動也不能試。
- 尺寸跟著分頁，一直到下一次切換或關掉分頁，瀏覽器重開也還在。網頁開出來的分頁也用同一個。
- 每個工具的回應都有 `size`。
- 人接手時照舊跟著人的畫面，交還後回到 AI 夥伴選的尺寸。
- 瀏覽器說自己是哪一種（User-Agent）不變。看 User-Agent 決定版面的網站仍然給電腦版；APP 看寬度，不受影響。

只有兩種，沒有任意寬高：說明短、不會選錯，也不會有奇怪的尺寸讓網站認出來。

容器裡沒有滑鼠，Chromium 會告訴每個網頁「不能把滑鼠移上去」，有些網站就不顯示那時才出現的東西。`launch.ts` 啟動時改成有滑鼠。切成手機再切回電腦的那個分頁，Chromium 會重新去看有沒有滑鼠，所以在容器裡仍然是沒有，要關掉重開才會好。

## 看起來的樣子

圖磚來自測試用的假網站。

| | |
|---|---|
| AI 夥伴的電腦尺寸截圖 | ![電腦尺寸的地圖](assets/agent-tries-desktop.jpg) |
| 同一個分頁換成手機尺寸 | ![手機尺寸的地圖](assets/agent-tries-phone.jpg) |
| 人在旁邊看到的 | ![觀看手機尺寸的分頁](assets/browser-agent-phone.png) |

## 證明在哪裡

`server/src/apps/try-out-sites.test.ts` 用真的 Chromium、真的瀏覽器程式和真的 Aina。外部網站是測試自己的 https 伺服器。

| 要求 | 測試 |
|---|---|
| 開著的看得到圖、聽得到聲音、`fetch` 成功，CORS 照舊 | pictures, sound and what the program asks |
| 對方收到的沒有 cookie、`authorization`、`referer`、Aina 的網址；給的 cookie 不會帶回去 | a site is told neither who asks nor from where |
| 關掉的、沒宣告的、內網、`http`、別的埠和 IP 連不到 | what is closed, never asked for, inside the network |
| 關掉後，開著的分頁下一個請求就連不到 | once the owner closes a site |
| 轉址不跟 | nowhere a site sends it on to is asked |
| 程式、樣式、字型、外框、WebSocket、beacon、表單、跳轉和各種預先載入都不送 | programs, styles, fonts, frames, sockets |
| 太大的不收 | an answer larger than there is room for |
| 預覽只能讀 | a preview only asks |
| 暫停和接手時不送，交還後恢復 | nothing leaves while the agent is paused |
| 手機的寬度、媒體查詢、截圖大小，切回電腦，接手再交還 | a tab is a phone until it is said to be a computer again |
| 縮小或放大的網頁按得準，要核准的按鈕照樣攔下 | `server/src/browser/host.test.ts`：on a phone it presses what it sees |
| 按在按鈕旁邊、按在一碰就消失的遮罩上，都不會送出 | 同一個檔案：a press goes to what was judged |
| 惡意 APP 在這種分頁裡沒有新的出路 | `web/scripts/verify-apps.ts` |
