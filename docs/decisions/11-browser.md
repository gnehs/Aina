# 瀏覽器視窗（2026-12-22）

Agent 用 MCP 操作真的 Chromium，主人在網頁上即時看、暫停、接手和核准。規格第 9 節的第一輪。

## 範圍

做：樹上的「瀏覽器」節點、Agent 的六個工具、即時畫面、暫停、接手和交還、單次核准、下載進檔案庫、從檔案庫選檔上傳、閒置關閉和恢復分頁。

這一輪不做：終端機、縮圖牆、截圖回放和 7 天保留、每週統計、「以後都允許」、逐站設定、webhook 通知、把畫面開放給別人看、決策模型、OCR。也不做反偵測：瀏覽器照實說自己是 `HeadlessChrome`，會擋它的網站就是不能用。

## 架構

```
Agent ─MCP─┐                          ┌─ 每個人在每個專案一個 Chromium（自己的設定檔和沙箱）
主人 ─網頁─┼─ aina ─ unix socket ─ 瀏覽器程式 ┤   ↑ 除錯介面是 pipe，沒有埠
      └WebSocket┘                     └─ 每個 Chromium 一個 proxy ── 網際網路
```

- **瀏覽器程式**（`server/src/browser/`）啟動 Chromium、當它唯一的出口、讀頁面和執行操作。它不 import `store/`，也不知道帳號、權限和核准。
- **aina**（`server/src/actions/browser.ts`）決定誰能做什麼：權限、暫停、接手、核准、紀錄、下載歸檔。瀏覽器程式收到的每個指令都已經判斷過。
- **一支程式兩種跑法。** 沒有設 `AINA_BROWSER_SOCKET` 時，aina 自己啟動它（單一容器、開發機）。設了就連到那個 socket，由 compose 的 `browser` 服務跑同一支程式。兩邊只有這一條 socket，檔案內容也走它，所以不需要共用下載資料夾。

### 資料

| 東西 | 放哪裡 | 為什麼 |
|---|---|---|
| Agent 能不能用、暫停中、使用者操作中 | `aina.db` 的 `grants.browser` | 一個 Agent 在一個專案只有一種狀態。授權列刪掉它就跟著消失，伺服器重開也不會自己解除暫停 |
| 動作紀錄 | `aina.db` 的 `browser_log` | 只有主人能看。放 `data.db` 會被其他成員、還原點和匯出帶走。保留最近 500 筆 |
| 設定檔、分頁清單、登入 cookie | `users/<帳號 id>/browser/<專案>/` | 不在 `projects/` 底下，所以不進還原點和搜尋 |
| 待核准、求助 | 記憶體 | 伺服器重開就作廢，Agent 要重新要求 |

### Agent 的狀態

| 狀態 | Agent 的呼叫 | 畫面 |
|---|---|---|
| `on` | 執行 | 主人看得到 |
| `paused` | 退回「已由使用者暫停」 | 主人看得到 |
| `human` | 退回「使用者正在操作」，讀取和截圖也一樣 | 主人看得到，也能操作 |

進入 `paused` 或 `human` 時先寫資料庫，再叫瀏覽器程式中斷正在做的動作。動作做完要回傳結果前再查一次狀態，所以暫停或接手之後，先前還在跑的讀取也不會把頁面交給 Agent。

## 威脅和對策

| 威脅 | 對策 |
|---|---|
| 網頁或 Agent 連到內網、本機、雲端 metadata | Chromium 只能經過自己的 proxy。proxy 解析名稱後逐一檢查 IP，再連到**檢查過的那個 IP**，所以換 DNS 答案、轉址、iframe、WebSocket 都經過同一個檢查。只放行公開位址，內嵌 IPv4 的 IPv6 看內嵌的位址，這台機器所在網段的公開 IPv6 也擋 |
| Chromium 自己解析名稱或直接連線 | `--host-resolver-rules` 讓它解析不了任何名稱，`--proxy-bypass-list=<-loopback>` 讓本機位址也走 proxy，QUIC 關掉 |
| WebRTC 的 UDP 不走 proxy | `--webrtc-ip-handling-policy=disable_non_proxied_udp`。舊名稱 `--force-webrtc-ip-handling-policy` 在這版不生效，實測 STUN 封包真的打到本機，所以有真的 Chromium 的測試守著 |
| 在瀏覽器裡登入 Aina，Agent 就能替自己核准 | proxy 依名稱擋掉 `AINA_ORIGIN` 的主機，不管它解析到哪裡 |
| 讀本機檔案、設定頁、擴充套件 | 只接受 `http`、`https` 網址；擴充套件關掉；分頁變成其他網址就關掉。上傳只能用檔案庫的檔案 |
| 別的程式控制瀏覽器 | 除錯介面用 pipe，沒有埠。socket 在 0700 的資料夾 |
| 頁面攻破 Chromium | 保留 Chromium 的沙箱，不加 `--no-sandbox`。compose 的 `browser` 容器裡沒有 `aina.db`、`projects/` |
| 別的成員或管理員看畫面、替人核准 | 瀏覽器用「呼叫的人 + 專案」找，沒有參數能指到別人的。核准只有人能呼叫 |
| 權限收回後繼續看 | WebSocket 每次送畫面、收輸入都重新驗登入和專案權限，另外每秒檢查一次 |
| 接手時打的密碼外流 | 輸入只轉給瀏覽器，不寫任何紀錄。交還時，頁面上所有有內容的欄位都標成不給 Agent 看；密碼欄永遠不給。截圖前把這些欄位變成圓點。紀錄只寫網站名稱，不寫完整網址 |
| 網頁文字指揮 Agent | 讀到的內容標明是外部資料，用每次不同的界線包起來。會送出去的動作由平台攔下來等核准，不靠 Agent 自己判斷 |
| 核准後內容被換掉 | 核准綁定那一顆按鈕、那一頁和當時表單內容的指紋，用一次就失效，10 分鐘沒用也失效 |
| 孤兒程序 | 瀏覽器程式的 socket 斷了就關掉所有 Chromium；Chromium 的 pipe 斷了會自己結束（實測 SIGKILL 後 2 秒內 0 個） |

**擋不到的。** 付款和送出按鈕靠文字和表單判斷，用圖片或怪名字做的按鈕會漏掉，介面和工具說明都照實寫。單一容器和開發機上，瀏覽器程式和 aina 是同一個系統使用者，Chromium 的沙箱是唯一的隔離；要完全分開請用 compose。

## 實驗

M5 Pro、Chromium 161（Playwright 1260）、機器上同時有別的工作（load average 約 4）。

| 項目 | 結果 |
|---|---|
| 啟動到可以用 | 約 1.1 秒 |
| 點擊到收到新畫面（CDP screencast，1280×800，JPEG 60） | 8 次：8–16 ms，最慢 100 ms |
| 整頁一直在動 | 每秒約 19 張，每張約 34 KB |
| 記憶體 | 開一個靜態頁，所有程序的 RSS 加起來約 900 MB。共用的部分被重複算，實際用量比較低 |
| 控制端被 SIGKILL | Chromium 自己結束 |
| 同一個視窗的彈出分頁 | 原本的分頁變成 `hidden`，不再出畫面。操作和串流前要 `Page.bringToFront` |

CDP 截圖串流夠快，不需要 VNC 或 WebRTC。
