# 瀏覽器視窗（2026-12-22）

Agent 用 MCP 操作真的 Chromium，主人在網頁上即時看、暫停、接手和核准。規格第 9 節的第一輪。

## 範圍

做：樹上的「瀏覽器」節點、Agent 的六個工具、即時畫面、暫停、接手和交還、單次核准、下載進檔案庫、從檔案庫選檔上傳、閒置關閉和恢復分頁。

這一輪不做：終端機、縮圖牆、截圖回放和 7 天保留、每週統計、「以後都允許」、逐站設定、webhook 通知、把畫面開放給別人看、決策模型、OCR。也不解驗證碼。

## 架構

```
Agent ─MCP─┐                          ┌─ 每個人在每個專案一個 Chromium（自己的設定檔和沙箱）
主人 ─網頁─┼─ aina ─ unix socket ─ 瀏覽器程式 ┤   ↑ 除錯介面是 pipe，沒有埠
      └WebSocket┘                     └─ 每個 Chromium 一個 proxy ── 網際網路
```

- **瀏覽器程式**（`server/src/browser/`）啟動 Chromium、當它唯一的出口、讀頁面和執行操作。它不 import `store/`，也不知道帳號、權限和核准。
- **aina**（`server/src/actions/browser.ts`）決定誰能做什麼：權限、暫停、接手、核准、紀錄、下載歸檔。瀏覽器程式收到的每個指令都已經判斷過。
- **一支程式兩種跑法。** 沒有設 `AINA_BROWSER_SOCKET` 時，aina 自己啟動它（單一容器、開發機）。設了就連到那個 socket，由 compose 的 `browser` 服務跑同一支程式。兩邊只有這一條 socket，檔案內容也走它，所以不需要共用下載資料夾。
- **compose 的 `browser` 服務要另外指定才啟動**（`COMPOSE_PROFILES=browser`）。容器還沒實際跑過，不該讓它擋住原本的 `docker compose up`。

### 資料

| 東西 | 放哪裡 | 為什麼 |
|---|---|---|
| Agent 能不能用、暫停中、使用者操作中 | 能不能用是 `aina.db` 的 `agents.can_browse`，狀態是 `agent_controls` | 一個 Agent 在一個專案只有一種狀態，伺服器重開也不會自己解除暫停 |
| 動作紀錄 | `aina.db` 的 `browser_log` | 只有主人能看。放 `data.db` 會被其他成員、還原點和匯出帶走。保留最近 500 筆 |
| 設定檔、分頁清單、登入 cookie、網站圖示、縮放 | `users/<帳號 id>/browser/<專案>/` | 不在 `projects/` 底下，所以不進還原點和搜尋 |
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
| 在瀏覽器裡登入 Aina，Agent 就能替自己核准 | proxy 依名稱擋掉 `AINA_ORIGIN` 的主機，不管它解析到哪裡。APP 也在同一個主機上，所以一起擋掉。Agent 測自己寫的 APP 走另一條不連線的路，見[決定 17](17-browser-devtools.md) |
| 讀本機檔案、設定頁、擴充套件 | 只接受 `http`、`https` 網址；擴充套件關掉；分頁變成其他網址就關掉。上傳只能用檔案庫的檔案 |
| 別的程式控制瀏覽器 | 除錯介面用 pipe，沒有埠。socket 在 0700 的資料夾 |
| 頁面攻破 Chromium | 保留 Chromium 的沙箱，不加 `--no-sandbox`。compose 的 `browser` 容器裡沒有 `aina.db`、`projects/` |
| 別的成員或管理員看畫面、替人核准 | 瀏覽器用「呼叫的人 + 專案」找，沒有參數能指到別人的。核准只有人能呼叫 |
| 權限收回後繼續看 | WebSocket 每次送畫面、收輸入都重新驗登入和專案權限，另外每秒檢查一次 |
| 接手時打的密碼外流 | 輸入只轉給瀏覽器，不寫任何紀錄。交還時，頁面上所有有內容的欄位都標成不給 Agent 看；密碼欄永遠不給。截圖前把這些欄位變成圓點。紀錄只寫網站名稱，不寫完整網址 |
| 網頁文字指揮 Agent | 讀到的內容標明是外部資料，用每次不同的界線包起來。會送出去的動作由平台攔下來等核准，不靠 Agent 自己判斷 |
| 核准後內容被換掉 | 核准綁定那一顆按鈕、那一頁和當時表單內容的指紋，用一次就失效，10 分鐘沒用也失效 |
| 孤兒程序 | 瀏覽器程式的 socket 斷了就關掉所有 Chromium；Chromium 的 pipe 斷了會自己結束（實測 SIGKILL 後 2 秒內 0 個） |
| 記憶體或程序數失控 | 每人 2 個、全部 4 個瀏覽器，每個 4 GB（所有分頁加起來，共用的只算一次），閒置 10 分鐘關閉。容器另有 `mem_limit` 和 `pids_limit` |
| 瀏覽器容器被攻破 | 不是 root、沒有任何 capability、唯讀的檔案系統、不在 aina 的網路上。看得到的是所有人的瀏覽器設定檔，所以那裡面的網站登入算是外洩 |

**擋不到的。** 家裡對外的公開 IP 也是公開位址，路由器有做 NAT 迴流又把連接埠轉進來的話，瀏覽器連得到。Aina 自己會因為 Host 不對而拒絕，其他轉出去的服務不會。瀏覽器容器開了 IPv6 時，它也不知道主機的區網用哪一段公開 IPv6，擋不到那一段；Docker 預設沒有開。付款和送出按鈕靠文字和表單判斷，用圖片或怪名字做的按鈕會漏掉，介面和工具說明都照實寫。單一容器和開發機上，瀏覽器程式和 aina 是同一個系統使用者，Chromium 的沙箱是唯一的隔離；要完全分開請用 compose。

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

完成後的量測，真的伺服器加真的網頁（`web/scripts/verify-browser.ts`、`server/src/browser-live.test.ts`）：

| 項目 | 結果 |
|---|---|
| Agent 呼叫 `browser_act` 到使用者畫面出現那一下 | 25–43 ms，24 次 |
| 使用者在畫面上按下到畫面改變（經過 WebSocket、canvas） | 17–33 ms，24 次 |
| 按暫停到 Agent 下一個呼叫被退回 | 35–37 ms，4 次 |
| 一張畫面 | 一般網頁中位數 15 KB，最大 17 KB，JPEG 75 |
| 伺服器被 SIGTERM 或 SIGKILL | 2 秒內 0 個 Chromium |

這是同一台電腦上的數字，不含區網的來回時間。

## 決定

- **一個人在一個專案只有一個瀏覽器。** 建了兩個「瀏覽器」節點，看到的是同一個。節點只是門，不存任何網頁內容，所以刪除和還原節點都不影響登入狀態。
- **預設開啟，由 Agent 的主人在自己的 Agent 設定關掉。** 只在 AI 夥伴可以寫入的專案能用（[決定 41](41-agent-access.md)）。管理員能關掉整個功能，不能替別人打開。
- **接手後，待核准的要求作廢。** 頁面可能已經被人改過，Agent 要重新要求。
- **接手時填過的欄位，交還後一直不給 Agent 看**，直到那一頁離開。不只密碼欄：帳號、驗證碼、信用卡都可能在一般欄位裡。
- **攔下的是送出、付款、刪除、授權這類按鈕。** 搜尋和「同意 cookie」不攔，否則每一步都要人按。`confirm()` 和 `prompt()` 對 Agent 一律當作按了取消。
- **驗證碼交給人。** Agent 用 `request_help`，平台不解也不繞。
- **清除瀏覽資料會清掉登入和分頁，不清動作紀錄。** 紀錄是主人用來查 Agent 做過什麼的。
- **離開專案的人，設定檔會被刪掉。** 停用帳號只關閉瀏覽器，不刪，因為停用可以恢復。
- **代理工具的假位址不放行，改問真的 DNS。** Surge、Clash、sing-box 會把每個名稱都解析成 `198.18.0.0/15` 裡的位址，內網的名稱也一樣，所以從假位址看不出它通往哪裡。直接放行等於沒有內網檢查。設了 `AINA_DNS`（以前叫 `AINA_BROWSER_DNS`，還能用）才向那個伺服器查真位址，照同一套規則檢查，也連到檢查過的位址。沒設就拒絕，訊息會說明原因。
- **內網位址由管理員在介面上開放**，見 [16-terminal.md](16-terminal.md) 的「對外連線」。`AINA_BROWSER_ALLOW_PRIVATE` 留著，只能從啟動參數設定，要寫到主機和埠。它不受介面那份「永遠不能開」的限制，能連到伺服器自己。
- **手機接手時，網頁換成手機寬度**，交還時復原。可以在「⋮」選「電腦版面」換回去。

### 像一般的 Chrome（第二次修改，同一天）

分頁列、工具列、選單和快捷鍵的樣子在[決定 23](23-browser-ui.md)。

使用者要求：不要露出 Headless，行為像一般瀏覽器，要有右鍵選單，大小跟著容器。

- **網頁看到的是同一版 Chromium 有視窗時的樣子。** `HeadlessChrome` 在 User-Agent、`appVersion`、每個請求的標頭和三種 worker 裡都會出現，用 `--user-agent` 一次換掉。這個旗標會讓 client hints 的詳細版本變成空白，所以每個分頁再補上真的版本、系統和處理器。視窗比網頁高 87 像素，螢幕比視窗大；原本螢幕是 800×600，比視窗小。品牌照實寫 Chromium，不冒充 Google Chrome。
- **`navigator.webdriver` 說的是現在誰在操作。** Agent 操作時是 `true`，使用者自己的分頁和接手中的分頁是 `false`。它的用途就是分辨程式和人，而登入頁常用它擋人。Agent 遇到因此擋它的網站，就請使用者接手。
- **右鍵先交給網頁。** 按下時先在隔離的環境掛一個監聽，再把右鍵送進網頁：網頁自己有選單（擋掉預設行為）就不顯示我們的。選單依游標下的東西決定：連結、圖片、選取的文字、輸入框，都沒有就是上一頁、下一頁、重新整理。手機長按、鍵盤的選單鍵和 Shift+F10 也會打開。
- **複製寫到使用者自己的剪貼簿**，Ctrl/⌘+C、X 也可以。只有使用者操作中的分頁會回答選取了什麼，密碼欄永遠不回答，內容不寫進紀錄。用 HTTP 打開 Aina 時瀏覽器不給 `navigator.clipboard`，改用舊的複製指令；這時選單的「貼上」讀不到剪貼簿，會請使用者按鍵盤貼上。
- **開新分頁。** 選單的「在新分頁開啟」、中鍵、Ctrl/⌘+點擊開在後面，搜尋和網頁自己開的分頁換到前面。Chromium 不會說 Ctrl+點擊開的分頁從哪裡來，用三秒內最後按的分頁認；認不出來的直接關掉。使用者自己最多 20 個分頁，Agent 仍是 8 個。
- **網址列打的不是網址就用 Google 搜尋。** 沒有網域的名稱、`localhost` 和 IPv4 走 `http`，因為家裡的機器多半沒有憑證。
- **使用者操作的網頁和畫面一樣大。** 拉視窗時重新排版。Agent 操作中的分頁固定 1280×800，免得它按到一半版面跑掉；使用者接手才跟著畫面，交還時復原。
- **高解析螢幕傳兩倍的點。** 畫面串流的上限是視窗自己的倍率，不是分頁模擬的倍率，所以視窗固定兩倍，一般螢幕再縮回一倍。代價是整頁一直在動時多用 CPU（M5 Pro，不用顯示卡）：

  | 網頁大小 | 視窗一倍（原本） | 一般螢幕 | 高解析螢幕 |
  |---|---|---|---|
  | 1280×800 | 61% 一個核心 | 76% | 110% |
  | 1700×950 | 75% | 125% | 190% |

  都維持每秒 20 張。靜止的網頁不送畫面，沒有差別。
- **動作紀錄、可以用瀏覽器的 Agent 和清除瀏覽資料放在「詳細資訊」裡**，網頁用滿整個寬度。待核准、求助、選檔案仍在網頁上方，不必打開詳細資訊也看得到。兩邊共用一條連線。
- **語言是台灣中文。** 容器裡原本拿到英文：Debian 把 Chromium 的語言檔另外放在 `chromium-l10n`。映像裝了它，只留中文和英文。
- **順便修好的錯：容器裡中文檔名的檔案交不給網頁。** Chromium 用系統的 locale 解讀檔名，`zh_TW.UTF-8` 在容器裡不存在，就退回只認英文的 `C`，上傳沒有反應也沒有錯誤。改用一定存在的 `C.UTF-8`，語言另外由 `LANGUAGE` 指定。
- **順便修好的錯：畫面偶爾一直停在「正在打開」。** 分頁剛建立就開始觀看時，Chromium 偶爾會漏掉開始送畫面的要求，而且不回報；約 800 次有 4 次。現在一直到收到第一張畫面為止，會再要求一次。
- **順便修好的錯：網頁的 Web Worker 從來沒有執行。** 分頁開著「新目標先停住」，名單只寫了 iframe，結果 Chromium 連 worker 也停住，卻沒有人放行。現在名單加上 worker。

## 顯示卡

`AINA_BROWSER_GPU` 是 `off`（預設）、`auto`、`intel`、`nvidia`。檢查的步驟在 `docs/guide/browser.md`「檢查」。

**實測（2026-12-23，使用者的 NAS，在瀏覽器容器裡用 Aina 的啟動方式）：**

| 顯示卡 | ANGLE 的畫法 | 繪圖程序的沙箱 | 結果 |
|---|---|---|---|
| RTX 5060 Ti | Vulkan（原本的寫法） | 進不去 | 改用 CPU |
| RTX 5060 Ti | EGL | 正常 | 可用 |
| UHD 730 | EGL | 進不去 | 改用 CPU |

- **兩種卡都用 EGL（`--use-angle=gl-egl`）。** NVIDIA 原本用 Vulkan，沙箱進不去，顯示卡等於從來沒有用上。
- **兩張都在時，「自動選」先選 NVIDIA。** 原本先選 Intel，結果是改用 CPU。
- **UHD 730 目前用不了，也不為它放寬沙箱。** 原因看起來是 Intel 的 Mesa 驅動（25.0.7）一載入就開背景執行緒，而 Chromium 的繪圖程序要在還沒有這些執行緒時才進得了沙箱。那個容器裡有每個人的登入狀態，所以寧可用 CPU。`compose.gpu-intel.yaml` 留著，等新版的 Mesa 或 Chromium 再試。在 UHD 730 上試過、都不行的：

  | 試法 | 繪圖程序的沙箱 | 顯示卡 |
  |---|---|---|
  | 拿掉影片解碼的旗標 | 進不去 | 能用 |
  | 關掉著色器快取、glthread、Gallium 執行緒（分開關和一起關） | 進不去 | 能用 |
  | 上面全部關掉，再限制成一顆 CPU | 進不去，還剩 `sh0` 和 `traceq0` 兩條執行緒 | 能用 |
  | 改用 Vulkan | 進不去 | 只有部分能用 |
  | 讓沙箱先啟動（有、沒有預載驅動） | 正常 | 驅動載不進來 |

- **加速的範圍。** 網頁的合成、光柵化和 WebGL；Intel 另有 VA-API 影片解碼。CDP screencast 的 JPEG 編碼仍然在 CPU。
- **有用上顯示卡時，畫面傳得更密（2026-12-23）。** 每秒最多 20 張是 Aina 自己的上限，不是編碼的極限。現在有顯示卡時一般螢幕 60 張、高解析螢幕 30 張，沒有時維持 20 張。整頁一直捲動、從 Aina 的畫面量（M5 Pro，各一次 4 秒，網頁 1434×848；CPU 只算 Chromium，100% 是一個核心）：

  | 螢幕 | 不用顯示卡 | 用顯示卡 |
  |---|---|---|
  | 一般 | 20 張，99% | 60 張，74% |
  | 高解析 | 20 張，154% | 30 張，136% |

  代價是流量：每張仍是完整的 JPEG，這個網頁在高解析螢幕上每張約 0.57 MB。5060 Ti 還沒量。
- **看 Chromium 自己的回報，不看旗標。** 啟動後問 `SystemInfo.getInfo`，`gpu_compositing` 是 `enabled` 才算用上，之後每 5 秒再看一次。結果寫進伺服器紀錄，管理員設定也看得到。
- **退回 CPU。** 在這台 Mac 實測：連續砍掉 GPU 程序三次，Chromium 自己改用軟體繪製（`disabled_software`），砍到第六次整個瀏覽器結束。所以 Aina 一看到它退回，就讓之後的瀏覽器直接用 CPU，不會走到第六次。重新啟動瀏覽器服務才會再試。
- **安全優先。** 保留 GPU 程序的沙箱，只掛一個 render node，不用 privileged。驅動在沙箱裡跑不動的話，結果是退回 CPU，不是放寬。每個瀏覽器打開第一個網頁之前，先問 Chromium 繪圖程序有沒有在沙箱裡（`SystemInfo.getInfo` 的 `sandboxed`）；沒有就關掉重開，改用 CPU，並記成 `not_sandboxed`。
- **Linux 上沒有顯示卡就沒有 WebGL。** 容器實測：Chromium 用 SwiftShader 畫 WebGL 時，繪圖程序啟動沙箱前已經有多條執行緒，沙箱上不去（`sandboxed: false`）。那個程序直接處理網頁給的內容，而容器裡有每個人的登入狀態。加上 `--disable-software-rasterizer` 後沙箱就回來。要用 3D 網頁就開顯示卡。macOS 沒有這個問題，不受影響。
- **驅動放在另一個映像（`browser-gpu`）**，主映像不變，不用顯示卡的人也不必下載。

## 容器

- **瀏覽器用 Debian，主映像維持 Alpine。** Chromium、中文字型和 Intel 驅動在 Debian 都有套件。
- **只有一個打包好的檔案進瀏覽器映像。** `bun build` 把 `browser/main.ts` 包成一支，裡面沒有伺服器和資料庫的程式。後端測試真的用打包後的檔案跑過。
- **沒有新套件。** npm 這邊一個都沒加。映像裡的 Chromium 是 BSD 授權，Noto 字型是 OFL，Mesa 和 intel-media-driver 是 MIT。
- **seccomp 是 Docker 預設清單加四個呼叫。** `clone`、`unshare`、`setns`、`chroot`。Playwright 官方的做法是前三個；第四個因為這裡把 capability 全部拿掉，Docker 預設就不給了。

- **主建置階段跑在建置的機器上（`$BUILDPLATFORM`）。** 它的產物和處理器無關，跨架構建置時不必在模擬器裡跑 bun。

**驗證過的（2026-12-22，arm64、Ubuntu 24.04、Docker 29.5，`apparmor_restrict_unprivileged_userns=1`）。** 三個映像建得起來。compose 啟動後 Chromium 帶著沙箱執行，網頁和繪圖程序各有自己的 seccomp 過濾。內網、主機、metadata 和 Aina 自己的位址都打不開，WebRTC 沒有送出繞過代理的 UDP。Chromium 被砍掉、瀏覽器服務停止再啟動、Aina 重新啟動後，分頁都還在。

**沒有驗證的。** 顯示卡從 Aina 的畫面實際開網頁。5060 Ti 的 `video_decode` 顯示 `enabled`，但沒有確認影片真的由顯示卡解碼。UHD 730 以外的 Intel 顯示卡。

## 畫面

| | |
|---|---|
| 即時畫面和動作紀錄 | ![即時畫面](assets/browser-watching.png) |
| 自己的分頁，用滿整個寬度 | ![自己的分頁](assets/browser-own-tab.png) |
| 右鍵選單 | ![右鍵選單](assets/browser-menu.png) |
| 手機的詳細資訊 | ![手機的詳細資訊](assets/browser-mobile-details.png) |
| Agent 按下的位置 | ![按下的標記](assets/browser-press.png) |
| 請人幫忙 | ![請人幫忙](assets/browser-help.png) |
| 接手 | ![接手](assets/browser-control.png) |
| 核准 | ![核准](assets/browser-approval.png) |
| 其他成員看到的 | ![其他成員](assets/browser-others.png) |
| 深色 | ![深色](assets/browser-desktop-dark.png) |
| 手機 | ![手機](assets/browser-mobile-dark.png) ![手機接手](assets/browser-mobile-control.png) |

開發者工具（主控台、網路）和 Agent 測自己寫的 APP 在[決定 17](17-browser-devtools.md)。Agent 不能按貼上，因為剪貼簿裡可能是人複製的內容。
