# 瀏覽器的開發者工具（2026-12-22）

使用者要的是「Agent 測試專案可能也會用到，可以設計開發者工具」。這份分兩段，可以分開做完和上線。

1. **開發者工具**：主控台、錯誤、網路請求。使用者在畫面下方看，Agent 用工具讀。
2. **Agent 在瀏覽器裡測自己寫的 APP**：proxy 擋掉所有 Aina 自己的網址，APP 也在裡面，Agent 推了程式卻看不到結果。

不做：元素檢查、中斷點、效能分析、覆蓋率、手機模擬清單（只有手機和電腦兩種尺寸，見[決定 61](61-agent-tries-apps.md)）、Agent 執行 JavaScript、官方 DevTools 介面。官方介面要把整套 CDP 接出來，其中 `DOM.setFileInputFiles`、`Page.navigate`、`IO.read` 能讀瀏覽器容器裡每個人的檔案，要逐一擋的東西太多。

## 第一段：開發者工具

### 收集

- **打開才收集，和 Chrome 一樣。** 使用者打開面板，或 Agent 第一次讀，那個分頁才開 `Runtime`、`Log`、`Network`。前兩個會補送打開前的內容，所以看得到載入時的錯誤。網路請求從打開那一刻開始，介面寫「重新整理就能看到載入時的請求」。沒有人用的分頁不多花力氣，網頁也看不出差別。
- 開了之後收到最後一個人關掉那個分頁的面板為止；Agent 讀過的分頁收到分頁關閉。每個分頁各自開關，切到別的分頁不會停。iframe 和 worker 也收，標明來源；共用的、service 的和 worker 裡再開的 worker 不收。
- 只放記憶體，在瀏覽器程式裡（`server/src/browser/devtools.ts`）。每個分頁主控台 1,000 則、請求 500 筆，單則文字 10,000 字，全部合計 400 萬字。方法、類型、失敗原因、來源名稱這些平常只有幾個字的，最多 300 字，也算進合計：它們一樣是網頁決定的，曾經有網頁用 1 MB 的方法名稱讓開發者工具打不開。關分頁就丟。**不寫資料庫、不寫紀錄。** `browser_log` 只記「讀了開發者工具」。
- 能展開的物件最多 5,000 個，超過就全部放掉。每一個都會讓網頁裡的那個物件留在記憶體。放掉之後展開會說「這個物件已經不在了」。
- **Chromium 一次說太多（超過 32 MB）就不收。** 那一則主控台訊息不留，並寫「有些沒有留下」；網頁的請求照樣有回答。
- **一秒超過 2 萬則訊息就停收一秒**，兩邊都會寫「有些沒有留下」。再開始收時 Chromium 會補送它記得的，重複的用時間剔除。

### 誰看得到什麼

| | 使用者（自己的分頁、接手中、觀看中） | Agent（自己的分頁） |
|---|---|---|
| 主控台訊息、未處理的錯誤、位置、堆疊 | 有 | 有，密碼換成遮蔽文字 |
| 請求的方法、網址、狀態、類型、大小、時間、失敗原因 | 有 | 有，網址的查詢參數只留名稱 |
| 標頭、cookie | 有 | 沒有 |
| 一般網站回應的內容 | 有，按下才抓，最多 1 MB | 主人同意那個網站之後，限那個分頁，最多 10,000 字（[下面](#agreed)） |
| 送到一般網站的內容 | 有，同上 | 沒有 |
| 測 APP 的分頁打自己網址，送出和收到的內容 | 有，同上 | 有，各最多 10,000 字 |
| 在主控台執行 JavaScript | 可以，限自己的分頁和接手中，最多跑 10 秒 | 不行 |

- **Agent 看不到標頭、cookie 和送到一般網站的內容**，因為裡面有登入 token 和打過的字。它能用登入後的網頁做事，但不該能把登入帶走。回應的內容預設也看不到，要主人逐站同意。
- **使用者接手期間發生的，Agent 永遠讀不到。** 登入的請求就在那段時間送出。每一筆記下當時誰在操作。接手之後、打開工具之前的訊息由 Chromium 補送，一樣算那個人的。
- **Agent 不能執行 JavaScript。** 可以繞過付款和送出前的核准。
- 給 Agent 的內容和頁面文字一樣，標明是外部資料，用同一種界線包起來。搜尋比對的是遮蔽之後的文字，不能拿搜尋來猜被遮的內容。
- **給 Agent 的型別沒有標頭的欄位**（`AgentRequest`），一般網站的內容也沒有「送出」的欄位（`AgentContents`），要漏出去得先改型別。

### 介面

- 「⋮」選單的「開發者工具」、F12 和右鍵選單「檢查」都能開。面板在網頁下方，網頁跟著變矮。高度可以拖或用方向鍵調，記在這個瀏覽器；手機佔滿網頁的位置。
- 面板裡全部是網頁給的東西，一律當純文字顯示，沒有連結。
- 主控台和網路兩個分頁。主控台可依層級篩選、搜尋、清除，錯誤有數量標記，相同訊息合併計數，物件可展開一層以上。網路是表格，點一筆看標頭、內容、時間。換頁後只顯示新的那頁，勾「換頁後保留」就連舊的一起看。
- Agent 操作時使用者只能看，和畫面一致。

### Agent 的工具

`browser_devtools { tab, show: 'console' | 'network', level?, contains?, since?, waitSeconds? }`。一個工具，不要多個。`since` 只拿新的，`waitSeconds` 最多等 30 秒到有符合的為止。`level` 對網路也有用：失敗和 400 以上算錯誤。一次最多 100 則、20,000 字，多的說省略了幾則。`browser_act` 的結果在有新錯誤時附一行「主控台有 2 個新錯誤」，前提是那個分頁已經在收集。

### 畫面

| | |
|---|---|
| 主控台 | ![主控台](assets/browser-devtools-console.png) |
| 網路 | ![網路](assets/browser-devtools-network.png) |
| 深色 | ![深色](assets/browser-devtools-dark.png) |
| 手機 | ![手機](assets/browser-mobile-devtools.png) |

### 和草案不同的地方

1. **換頁不清空，每一則記下屬於哪一頁。** 人和 Agent 共用同一份，人按「清除」或換頁不該讓 Agent 少看到東西。清除和「換頁後保留」只影響自己的畫面。
2. **面板自己來拿，不是一直推給它。** 有新的只通知一聲（每秒最多 10 次），面板問「從第幾號之後」。訊息再多，通知也不會塞住畫面的連線。
3. **多了停收一秒。** Chromium 轉交一則訊息的力氣和網頁說它差不多。一秒 9 萬則時不停收，畫面剩 3.7 fps，按鍵要等 322 毫秒。
4. **`show: 'request'` 放到第二段。** 當時一般網站的標頭和內容都不給 Agent，單筆請求沒有比清單多的東西。2026-12-25 起，[主人同意的網站](#agreed)有回應內容。
5. **`wait` 改叫 `waitSeconds`**，單位寫在名稱裡。

### 量到的數字

M5 Pro、Chromium 161，同一台機器跑網頁、伺服器和看的人。

| | 結果 |
|---|---|
| 沒打開時 | 不送 `Runtime`、`Log`、`Network`、`Fetch` 的 `enable`，成本是零（`devtools.test.ts` 錄下送給 Chromium 的每個指令來確認） |
| 每秒 1 萬則，輸入到網頁 | 中位數 2.4 ms，畫面每秒 21 張 |
| 每秒約 10 萬則（觸發停收） | 中位數 2.7 ms，畫面每秒 19.5 張 |
| 每秒 1 萬則且面板開著，按下到畫面改變 | 19 到 31 ms，6 次（平常 37 到 50 ms。面板開著時網頁比較矮，圖比較小） |

小一點的機器（Linux 容器，6 核，Chromium 156）：每秒 1 萬則時輸入的中位數 3 到 17 ms，畫面每秒 21 張。每秒約 10 萬則時 196 到 301 ms，畫面每秒約 4 張，慢但沒有停住。

重量：`AINA_MEASURE=1 bun test src/browser/devtools.test.ts` 和 `bun scripts/verify-browser.ts`。

### 證明在哪裡

| 要求 | 測試 |
|---|---|
| Agent 讀不到標頭、cookie、網址參數的值 | `devtools.test.ts`、`devtools-mask.test.ts`、`verify-browser.ts` |
| 接手期間的訊息、請求、密碼，之後才打開工具、或用編號查也讀不到 | `devtools.test.ts`、`verify-browser.ts` |
| Agent 讀不到使用者和別的 Agent 的分頁，接手中被拒絕 | `kinds/browser/browser.test.ts` |
| 只看不接手的人不能執行 JavaScript | `browser.test.ts`、`devtools.test.ts` |
| 沒打開時什麼都不送 | `devtools.test.ts` |
| 網頁把字串弄得很長，開發者工具照常回答 | `devtools.test.ts`（keeps little of what a page makes endlessly long） |
| 能展開的物件有上限 | `devtools.test.ts`（lets go of the oldest objects） |
| 網頁的 HTML 不會變成面板的一部分 | `verify-browser.ts` |
| 主控台說過的話不在資料夾和伺服器紀錄裡 | `verify-browser.ts` 最後一步 |

## 第二段：測自己寫的 APP

### 為什麼不是把 proxy 打開

- 瀏覽器服務不在 Aina 的網路上，連不到。
- 打開網址等於用使用者的身分登入那個 APP，Agent 就有了使用者的權限。
- proxy 只知道是哪個瀏覽器，不知道是哪個分頁、哪個 Agent。

### 做法

Agent 用 `browser_open` 的 `app` 打開專案裡的 APP 節點。那個分頁用 CDP 的 `Fetch` 攔下每一個請求：打自己網址的，由瀏覽器程式經原本的 unix socket 交給 Aina，Aina 用**這個 Agent 的身分**回答；其他的一律在瀏覽器裡就失敗。頁面自己沒有任何連線送出去。這一版宣告而且擁有者開著的外部網站，由另一個空白頁代問（[決定 61](61-agent-tries-apps.md)）。

```
Agent 的分頁 ─ Fetch 攔下 ─ 瀏覽器程式 ─ unix socket ─ aina：createAppSite（和人同一條路，換一種身分）
```

- **proxy 的規則不變。** 攔不到的（例如 WebSocket）一律還是 403，這是最後一道。網址是 https 時，Chromium 打開頁面前會先試著連線，也在這裡被擋，但頁面由 Aina 回答，所以不算打不開。使用者的分頁和一般分頁打開 APP 的網址，仍然被拒絕。
- **身分是「Rakazo，透過行程地圖」。** 權限是 Agent 在專案的權限（決定 41）、APP 的上限「使用」和 `aina.json` 宣告的節點取交集，每個請求重新計算。撤銷 token 或 Agent、收回瀏覽器權限、降低角色、移出專案後，下一個請求就失敗，樣子都一樣。
- **每個分頁一張票。** 打開時 Aina 記下這個分頁屬於哪個 Agent、哪個 APP、哪一版，只把一個隨機編號交給瀏覽器程式。請求帶回來的只有編號，誰在問、`Host` 是什麼都由 Aina 自己的紀錄決定。票只對那個人的那個瀏覽器有效，只放記憶體，Aina 重開就全部失效。
- **一個分頁只能是一種。** 測 APP 的分頁不能換到別的網址，一般分頁也不能變成測 APP 的分頁，從它開出去的分頁會關掉。每個這種分頁有自己的 browser context，沒有任何 cookie，存的東西也不和別的分頁共用。
- 交給 Aina 的標頭只有 `accept`、`authorization`、`content-type`、`origin`、`range`、`if-range`。`authorization` 是 Aina 發給這一頁的 token。`sec-fetch-*` 不送：Aina 看到它會回外框頁，而這裡沒有外框，分頁直接就是 APP 那一頁，Agent 才讀得到。
- **頁面拿到的 token、程式的網址和檔案的簽章，都綁在這個分頁的票上。** 拿到 HTTP 上或另一個分頁都沒有用；人的頁面拿到的，拿到這裡也沒有用。
- **一張票只開一個位置。** 上線版在 `/app/<名稱>/`，預覽在它底下的 `/app/<名稱>/preview/<n>/`，只比開頭的話，上線版的票就開得到每一個預覽版。所以兩邊都先把網址換成「哪個 APP、哪一版」再比，完全相同才算。同一個分頁可以換到同一個 APP 比較新的預覽，換的時候拿到新的票。
- **「哪些網址算這個 APP」和「轉送哪些標頭」只寫在 `server/src/core/app-tab.ts`。** 瀏覽器程式和 Aina 都用它。平台自己給每個 APP 用的 `/app/_aina/` 也放行，那裡只有固定的樣式和程式。
- **Aina 給頁面的鑰匙，Agent 讀不到。** 測 APP 的分頁裡，43 個字以上的 base64url（`randomSecret` 和簽章的樣子）在主控台、網址、請求內容和 `browser_read` 的文字裡都換成遮蔽文字，`Bearer` 後面的字在任何分頁都換掉。認樣子而不是認值，因為頁面一打開就拿到鑰匙，早於它送的第一個請求。這是防止不小心帶出去；APP 是 Agent 自己寫的，真要把鑰匙換個寫法印出來擋不住，但那把鑰匙本來就只有這個 Agent 透過這個 APP 的權限。
- 版本：`preview` 是最近一次建置成功的版本，只能讀，要「開發」；`live` 是上線的版本，照 APP 的規則讀寫。和人用的時候一樣，走的是同一段程式，所以衝突、`ifThere` 和表的 `shown` 都照舊。寫入的原因由平台填「在瀏覽器裡測試 APP」。是哪個 APP 另外記，看得到它的人和 AI 夥伴才會看到名稱。
- 請求內容上限和 HTTP 那邊相同，超過的回 413，回應最多 32 MB。一個瀏覽器同時最多 8 個請求，最多 500 個、合計 24 MB 排隊，再多的直接失敗。內容先看長度再解碼：一個 400 MB 的請求曾經讓瀏覽器程式用到 4.4 GB，現在 170 MB。
- APP 的 CSP 和其他標頭照送，測到的才和真的一樣。
- 測試時的錯誤不放進 APP 節點的「執行時的錯誤」。那份清單是人遇到的，而且接手時錯誤裡可能有人打的字。Agent 從主控台看。

- **預設開啟（決定 41 改的，以前是關的）。** 以前沒設 `AINA_APP_ORIGIN` 就打不開，現在 APP 不用設定，所以只剩一道門：主人沒有關掉它的瀏覽器，而且它在這個專案可以寫入。不符合時打不開，回應和 APP 不存在時相同；收回之後，已經開著的分頁下一個請求就失敗。Agent 直接打 Aina 的網址，不管是不是 `/app/`，一律被 proxy 擋住。

### 暫停和接手

- **APP 的程式會自己寫入**，不需要 Agent 動作。所以暫停和接手的時候，寫入由 Aina 退回，讀取照常。
- **接手中的分頁仍是 Agent 的身分**，畫面上寫明「APP 把你當成 Rakazo，不是你自己」和第幾版。
- **交還時整個分頁重來。** APP 是 Agent 寫的，它可以記下人打的每一個字，等交還後再顯示。所以接手期間擋下載，交還時關掉那一頁和它的 browser context，再從接手前的網址重新載入。**那一頁還在排隊的請求一起丟掉**，不然接手時打的字會在交還後才送出，變成 Agent 寫的。
- **下載只有上線版、而且 Agent 能操作時才存進檔案庫。** 存進檔案庫也是寫入，所以預覽一律不收，暫停和接手時也不收。開始和結束時各檢查一次。Agent 會知道沒收和原因；接手期間的連檔名都不告訴它，因為檔名是網頁取的，可以是人剛打的字。
- **打開到一半被暫停或接手，分頁留著。** 使用者還看得到，交還後從原本要打開的網址載入。票只在分頁確定不存在時才作廢。

### Agent 的工具

- `browser_open` 多一個 `app: { nodeId, version: 'preview' | 'live', path? }`，和 `url` 二選一。一打開就收集主控台和請求，載入時的也有。最近一次建置失敗時會說打開的是哪一版。
- `browser_devtools` 多 `show: 'request'` 和 `request`（清單上的編號）：那一筆送出和收到的內容，各最多 10,000 字。送出和收到都有的，只有測 APP 的分頁、打自己網址、而且不是接手期間的。其他網站見[下面](#agreed)。標頭永遠沒有。
- 錯誤的位置換成 repo 裡的檔案和行號，和 `get_app` 用同一份 source map。
- 預覽裡的按鈕不用先核准。預覽什麼都寫不進去，沒有東西需要核准；上線的版本照舊。
- `get_app` 的說明和範本的 `AGENTS.md` 都寫了這個流程：推程式、打開預覽、看主控台、修。

### 畫面

| | |
|---|---|
| Agent 測自己的 APP | ![測試中](assets/browser-own-page.png) |
| 使用者接手 | ![接手](assets/browser-own-page-taken.png) |
| 手機 | ![手機](assets/browser-own-page-mobile.png) |

### 和草案不同的地方

1. **接手後不是整個失效，而是不能寫入，交還時重來。** 草案同時寫了「接手後立刻失效」和「接手中的分頁仍是 Agent 的身分」。全部失效的話，人接手只會看到壞掉的 APP，沒有意義。要防的是兩件事：人的動作變成 Agent 的寫入，和人打的字留給 Agent。寫入由上面第一條擋住；打的字，頁面裡的靠交還時整個分頁重來，APP 後端裡的靠不寫執行紀錄和交還時結束它的程序（[決定 61](61-agent-tries-apps.md)「守不住的」）。
2. **多了暫停時擋寫入。** 草案沒提。不擋的話，按了暫停，APP 的計時器還會繼續寫。
3. **預覽的按鈕不用核准。** 草案沒提。不這樣做，Agent 每測一次「送出」都要等人。
4. **草案說 Aina 依分頁決定 `Host`，實作是依票。** 分頁編號在瀏覽器程式重開後會重複，票不會。

### 證明在哪裡

`try-out.test.ts` 指 `server/src/apps/try-out.test.ts`。上半用假的瀏覽器程式直接問 Aina，下半是真的 Chromium 和真的 `git push`。

| 要求 | 測試 |
|---|---|
| 是 Agent 的身分，不是主人的；修改紀錄寫 Agent 和 APP | `try-out.test.ts`：the page takes it for the visitor、the live page writes as the agent |
| 答案和人拿到的一樣，標頭逐項比對，沒有 `set-cookie` | the answers are the ones a person gets |
| 使用者自己的分頁、一般分頁打開 APP 的網址仍被拒絕；別的 Agent 碰不到這個分頁 | its address stays closed in every other tab、`verify-browser.ts` |
| APP 連不到 Aina、別的 APP、本機和沒開的外站，WebSocket 也不行 | its program reaches its own address and nothing else、[決定 61](61-agent-tries-apps.md) 的表 |
| 撤銷 Agent、token、瀏覽器權限，降低角色，移出專案後立刻失敗，不說原因 | every way of taking its access back、a token taken back |
| 票不能拿到別人的瀏覽器用 | a ticket is good for its own browser only |
| 上線版的票開不了預覽版，反過來和換一個預覽版也不行 | a tab is for one address、`core/app-tab.test.ts` |
| 分頁裡的 token 和網址在 HTTP 上和別的分頁沒有用，人的在分頁裡也沒有用 | what a tab’s page was given is worth nothing |
| 主人關掉了它的瀏覽器，就打不開 | an agent whose owner turned its browser off opens no app |
| 沒宣告的節點、預覽的寫入，和人被退回的一字不差，沒有標題 | what a page may not do is refused with the same words |
| 不給 Agent 看的節點不存在 | a node hidden from agents |
| 接手時打的字、下載、寫入，交還後頁面、主控台、檔案庫和專案裡都沒有 | what a person types while in control is gone |
| APP 的後端收到的，執行紀錄裡沒有，交還後記憶體裡也沒有 | `app-backend.test.ts`：what a person types while in control is in no record of its server、what the agent waits for from its server is over |
| 接手時排隊的寫入，交還後不會送出 | what a page has waiting when the person gives the tab back、`app-requests.test.ts` |
| 預覽、暫停、接手時的下載不進檔案庫 | a preview saves no file、a download counts only if |
| 打開途中被接手，交還後分頁能用 | taken over while it opens、an opening that was cut short |
| Aina 給頁面的鑰匙不在主控台、網址、請求內容和頁面文字裡 | the keys Aina gives a page、`devtools-mask.test.ts` |
| 只有 APP 底下的網址算數，`..`、相似的名稱和別的主機都不算 | `core/app-tab.test.ts` |
| 太大和太多的請求 | a request with far too much in it、`app-requests.test.ts`、`cdp.test.ts` |
| 暫停後 APP 自己的寫入被退回 | paused, its page writes nothing on its own |
| 分頁之間不共用儲存和 cookie | tabs share nothing |
| 內容只給自己寫的 APP，沒有標頭 | what one request sent and got、`devtools.test.ts` |

打自己網址的請求從送出到收完 2 到 9 ms（M5 Pro，15 筆）。

<a id="agreed"></a>
## 一般網站的回應，逐站同意後可讀（2026-12-25）

內建瀏覽器裡的 Agent 在一般網站上只列得出請求的網址和狀態，查不出網頁為什麼不對。使用者選了「逐站同意」，不是一律打開。

- **怎麼問**：`request_approval` 給 `tab` 和 `request`（清單上的編號），`what` 可以不給。要問哪個網站由 Aina 從瀏覽器對那一筆的紀錄取，不聽 Agent 說的。編號不存在和那一筆是接手期間送的，回應一字不差。已經讀得到的（同意過，或是測試中 APP 自己的網址）直接回 `approved`，不問。
- **同意的單位**：（這個 Agent、這個分頁、**請求**的來源）。來源是協定、主機和埠，完全相同才算。`www.example.com` 的網頁呼叫 `api.example.com`，要同意的是 `https://api.example.com`。只有 `http` 和 `https`。
- **多久**：只放記憶體，在 `actions/browser.ts`。分頁關閉、清除瀏覽資料、Agent 失去瀏覽器、伺服器重開就沒了。瀏覽器程式斷線也清掉，因為它重開後分頁編號可能從頭算。沒有資料表，也沒有管理畫面，卡片上寫明到這個分頁關閉為止。接手不收回已經同意的，只作廢還在等的。
- **只能讀。** 只有核准按鈕的那種 `approvalId` 能讓 `browser_act` 按下去。
- **給什麼**：回應的內容，照原本的遮蔽，最多 10,000 字。標頭、cookie、網頁送出的內容和接手期間的事照舊不給。瀏覽器程式不知道有核准這回事，Aina 在每次 `look` 附上這個分頁同意過的來源。
- **接手時還沒收完的不給。** 請求是 Agent 那時送的，但回應收完之前主人接手過，裡面可能是主人剛做的事。交還後也讀不到，還沒收完的（例如不會結束的串流）一樣。
- **轉址**：中間那幾站沒有內容。轉到別的網站，要另外同意那個網站。
- **太長的內容只遮前 100,000 字**（回應，和測 APP 時送出與收到的內容），最後 10,000 字不顯示，切口上剩半截的密碼才不會露出來。整段 100 萬字都遮，20 個 200 字的密碼要 0.7 秒，瀏覽器程式在這段時間停住；只遮前面是 70 ms，5 個一般長度的密碼是 6 ms（只量遮蔽本身，M5 Pro，機器另有負載）。
- **守不住的**：遮掉的只有 Aina 知道的密碼、`Bearer` 後面的字（測 APP 的分頁另外遮鑰匙的樣子）。回應裡其他樣子的 token，例如 JSON 裡的 `access_token`，Agent 讀得到，也就帶得走。卡片上寫「回應裡可能有登入 token 和個人資料」。同意之後，同一個分頁向那個網站發的請求不論何時送的（接手期間的除外）都讀得到，包括同意之後網頁換到別頁再發的。

| 要求 | 測試 |
|---|---|
| 同意的網站給回應，不給送出的內容和標頭 | `devtools.test.ts`（tells what a website the person agreed to answered） |
| 別的協定、埠、主機和相似的字串都不算 | 同上 |
| 密碼和 `Bearer` 遮掉，長回應的切口沒有半截密碼 | `devtools.test.ts`（hides the passwords it knows、leaves no part of a password） |
| 轉到沒同意的網站讀不到 | `devtools.test.ts`（where an agreed website sends a request on to） |
| 接手期間的請求，和那段時間才收完的回應，都讀不到 | `devtools.test.ts`（or of an answer that came during one） |
| 同意、拒絕；別的 Agent 和分頁沒有份；各種結束方式 | `kinds/browser/browser.test.ts`（reading what a website answers） |
| 接手作廢還在等的，Agent 不能自己同意，讀的同意按不了任何按鈕 | 同上 |
| 卡片和紀錄 | `verify-browser.ts` |

## 順便修掉的

- **Agent 能貼出使用者複製的東西。** 整個瀏覽器共用一個剪貼簿，使用者接手時（或在自己的分頁）按 Ctrl+C，Agent 之後按 Ctrl+V 就讀得到。在 Linux 的 Chromium 156 實測成立，macOS 不會。現在 Agent 不能按貼上，填字用 `type`。網頁自己呼叫 `navigator.clipboard.readText()` 本來就會被 Chromium 拒絕，也實測過。
- **伺服器關閉時，還有人在看的瀏覽器會去問已經關掉的資料庫。** 關閉時先請看的人離開。
- **頁面剛建好、還沒打開網址時，Agent 會讀到空白頁。** 有人在看的分頁醒來時，看的人和 Agent 會同時要那一頁，後到的拿到 `about:blank`。交還測 APP 的分頁時最常遇到。現在兩邊等同一次打開。`try-out.test.ts` 的 back with the agent while somebody watches 守著，修正前 24 次讀取有 3 次是空白，修正後 24 次都對。
