# 伺服器的設定都在畫面裡改（2026-12-22）

使用者的要求：「SSO 設定要可以在設定裡調整，所有設定都要能在裡面調整」。

取代 [05-password-login.md](05-password-login.md) 和 rationale 第 140 條「SSO 的設定只放環境變數」。當時不放進畫面，是因為沒有主金鑰可以加密 client secret，現在有了（決定 21）。

## 使用者看到的

設定對話框的側邊欄分成兩組。「個人」和以前一樣：個人資料、登入方式、裝置、AI 夥伴、密鑰。「伺服器」只有管理員看得到，一個主題一頁：

| 頁 | 內容 |
|---|---|
| 帳號和邀請 | 帳號、邀請、重設連結 |
| 登入和 SSO | 密碼登入、SSO 的連線、群組、只能用 SSO、SCIM |
| 網址和代理 | Aina 的網址、反向代理 |
| 檔案 | 單一檔案和每個專案的上限 |
| 瀏覽器、終端機 | 開關、上限、閒置時間、顯示卡 |
| 內網和 DNS | 開放的內網位址、DNS、時區 |
| 紀錄和其他 | 誰改了哪一項，以及只能在啟動前決定的設定 |

每一項寫出單位、範圍和預設值，也寫目前的值從哪裡來：在這裡改的、環境變數給的、或預設。改過的可以「改回」。少用的收在「進階」。改了立刻生效；不是立刻的，那一項下面會說。

## 哪個值算數

畫面存的 → 環境變數 → 內建的預設。環境變數不會複製進資料庫，所以升級後行為不變，沒在畫面改過的項目仍然跟著環境變數走。「改回」是刪掉畫面存的值。

存的值可能壞掉，例如新版縮小了範圍。壞的不用，依序退回這一項上一次能用的值、環境變數、預設，並在啟動紀錄和畫面說明。啟動不會因此失敗。環境變數本身寫錯時和以前一樣：aina 的停止啟動並說明，瀏覽器和終端機的當作沒設。

## 全部的環境變數

`server/src/core/settings.ts` 是唯一的清單。畫面、驗證、伺服器指令和 README 的表都從它來，新增一項加一列，再到 `core/text.ts` 補名稱，最後跑 `bun run --cwd server settings:doc` 更新 README。程式讀了清單上沒有的環境變數，`settings-env.test.ts` 會失敗。

**畫面可改：**

| 環境變數 | 項目 | 誰用 | 什麼時候算數 |
|---|---|---|---|
| `AINA_ORIGIN` | 網址 | aina、瀏覽器、終端機 | 立刻 |
| `AINA_TRUSTED_PROXIES` | 反向代理 | aina | 立刻 |
| `AINA_OIDC_ISSUER`、`_CLIENT_ID`、`_CLIENT_SECRET`（或 `_FILE`）、`_NAME`、`_GROUP`、`_ADMIN_GROUP` | SSO | aina | 立刻。已經登入的人不受影響 |
| `AINA_MAX_FILE_MB`、`AINA_MAX_PROJECT_FILES_MB` | 檔案上限 | aina | 立刻，不影響已經在庫裡的檔案 |
| `AINA_BROWSER` | 瀏覽器開關 | aina | 立刻。關掉會關閉正在開的瀏覽器，分頁留著 |
| `AINA_BROWSER_MAX`、`_MAX_PER_PERSON` | 同時開幾個 | 瀏覽器 | 之後打開的才算，已經開著的不關 |
| `AINA_BROWSER_MEMORY_MB` | 記憶體上限 | 瀏覽器 | 調高立刻；調低等那個瀏覽器下次啟動 |
| `AINA_BROWSER_IDLE_MINUTES` | 閒置多久關閉 | 瀏覽器 | 立刻，分頁本來就會留著 |
| `AINA_BROWSER_GPU` | 顯示卡 | 瀏覽器 | 下次啟動瀏覽器 |
| `AINA_TERMINAL` | 終端機開關 | aina | 立刻。關掉會停止正在跑的指令 |
| `AINA_TERMINAL_COMMANDS`、`_MINUTES`、`_MAX_MINUTES` | 同時幾個指令、跑多久 | 終端機 | 之後開始的指令 |
| `AINA_TERMINAL_MEMORY_MB`、`_DISK_MB`、`_PROCESSES` | 每個專案的上限 | 終端機 | 調高立刻；調低等那個專案閒置停掉、下次再用 |
| `AINA_TERMINAL_IDLE_MINUTES`、`_MIN_FREE_MB` | 閒置多久停、磁碟要留多少 | 終端機 | 立刻。留的比現在剩的多會停掉所有指令，所以不讓你存 |
| `AINA_DNS`（舊名 `AINA_BROWSER_DNS`） | DNS | 瀏覽器、終端機、自動化和密鑰 | 下一次連線 |
| `TZ` | 網頁和指令看到的時區 | 瀏覽器、終端機 | 下次啟動瀏覽器；終端機是下次打開那個專案 |

顯示卡這一項要容器看得到顯示卡才有用，那部分仍然在 compose（`compose.gpu-*.yaml`），畫面會寫。

**只能啟動前決定**，畫面只顯示目前的值和去哪裡改：

| 環境變數 | 為什麼 |
|---|---|
| `AINA_DATA` | 設定就存在這個資料夾裡，要先知道它在哪裡 |
| `PORT`、`AINA_PORT` | 容器對外的連接埠由 Docker 決定，程式改不到。改錯會連畫面都打不開 |
| `PUID`、`PGID` | 啟動程式之前就要換好使用者 |
| `AINA_MASTER_KEY`、`_FILE` | 用來解開存在資料庫裡的密鑰，不能和密鑰放在一起 |
| `AINA_BROWSER_SOCKET`、`AINA_BROWSER_USERS`、`AINA_TERMINAL_SOCKET`、`AINA_TERMINAL_WORKSPACES`、`AINA_TERMINAL_RUNTIME` | 容器之間共用的位置，兩邊要在 compose 一起改 |
| `AINA_CHROMIUM` | 指定要執行哪個程式。能在畫面改，就等於能在伺服器上執行任何檔案 |
| `AINA_BROWSER_ALLOW_PRIVATE`、`AINA_TERMINAL_ALLOW_PRIVATE`、`AINA_AUTOMATION_ALLOW_PRIVATE` | 能連到伺服器自己，不受「永遠不能開」的限制。只給測試。一般的內網位址在畫面開放 |
| `LIBVA_DRIVER_NAME`、`NVIDIA_DRIVER_CAPABILITIES`、`RENDER_GID`、`RENDER_NODE` | 顯示卡驅動，和 compose 掛進來的裝置是一組 |
| `PATH`、`HOME`、`TMPDIR`、`XDG_RUNTIME_DIR`、`FONTCONFIG_PATH`、`NODE_ENV` | 作業系統的 |
| `COMPOSE_PROFILES` | 選要啟動哪些容器，Docker 讀的 |
| `AINA_BACKEND`、`AINA_FAILPOINT` | 測試和開發用，正式的伺服器不設 |

## 資料

- 值存在原本的 `settings` 表。每一項在環境變數、資料庫、指令和 socket 上都是同一種文字寫法，只有 `core/settings.ts` 會解讀。
- 新表 `setting_changes`（migration aina 0020）：哪一項、改之前、改之後、誰、什麼時候。只新增，不修改。上一個能用的值也從這裡找。密鑰只寫「更換了」或「清除了」，不寫內容。「允許用密碼登入」、「只能用 SSO 登入」、SCIM 的 token 和開放的內網位址有自己的開關，不在 `core/settings.ts`，但改了也記在這裡。
- 密鑰在 `server_secrets`，用主金鑰加密（決定 21）。`settings` 裡只記「有沒有」。主金鑰換掉而解不開時，SSO 當作沒設定，其他登入方式照常，畫面請管理員重填。

## 權限

只有管理員本人登入後能看和改。AI 夥伴、APP 和其他人一律 `not_found`。任何回應、紀錄和錯誤都不含密鑰。

**密鑰不能靠改網址騙出來。** 把 issuer 改到別的網站、又沿用原本的 client secret，secret 就會送到那個網站。所以換 issuer 的主機時一定要重新填 secret，或明說沒有。測試連線和試登入也一樣。

## 不會把自己鎖在外面

- **SSO**：儲存連線設定時伺服器先測試：讀得到 issuer 的設定和公鑰、client 沒有被拒絕。不通過就不存。client 有沒有被接受，用一個假的授權碼去問：回「client 不對」是拒絕，回「授權碼不對」是接受，其他算看不出來，畫面會請你試登入。
- **試登入**：儲存前可以用新設定真的登入一次。新設定放在伺服器的記憶體，10 分鐘有效，只有開始的那個登入能用。回來時顯示身分服務說你是誰、有沒有連到你的帳號、在不在管理員群組。試登入不建立帳號，不改任何東西。
- **只能用 SSO 登入**：要先用現在這組設定登入過。改 SSO 的連線會先把它關掉。
- **網址**：清單一定要包含你現在用的網址。會讓 passkey 失效時，先說有幾個人的幾個 passkey 不能用，確認才存。
- **反向代理**：存之前先顯示「這樣設，Aina 看到你的位址是…」。看不出你的位址時要再確認一次。
- 改完之後你自己沒有任何方式能登入，就不讓你存。別人會這樣，就列出名字，請你確認。
- **關掉瀏覽器或終端機**：先說正在用的有幾個。

需要確認的都由伺服器判斷並列出來（`warnings`），再送一次「我知道了」（`accept` 列出同一批名稱）才會存。中間狀況變了、多出別的警告，就再問一次。

伺服器上的指令，執行中也能用，一秒內生效：

```
bun run --cwd server settings                      列出每一項、目前的值、從哪裡來
bun run --cwd server settings set origins http://192.168.1.10:3000
bun run --cwd server settings reset <項目>         改回環境變數或預設。項目也可以是一整頁，或 all
```

密鑰不能用 `set` 填，因為指令會留在 shell 的紀錄裡。

## 瀏覽器和終端機

它們是另外的程式，可能在別的容器。aina 每次連上就先送「畫面改過的項目」和目前的網址，之後每次改動再送一次。沒改過的項目，它們用自己容器的環境變數，並回報給 aina 顯示。所以 compose 寫在 `browser` 服務上的設定照常有效。

aina 斷線時它們本來就會關掉所有東西，所以不會有用著舊設定的程式。

macOS 開發機上終端機預設關閉，因為隔離比較弱。畫面上可以打開，會先說明；`AINA_TERMINAL=macos` 也還能用。只寫 `AINA_TERMINAL=on` 不算同意，和以前一樣不開。

## 個人的設定

順手補了兩項：單獨登出一台裝置，替 passkey 改名。這些還是不能在畫面改：

| 項目 | 現在 |
|---|---|
| 帳號名稱 | 建立時決定，之後不能改。SSO 和 SCIM 用它對應帳號，要另外設計 |
| 刪除自己的帳號 | 只能請管理員停用 |
| 介面語言、淺色或深色 | 只有台灣繁體中文；深淺色跟著系統 |

## 不做

- 匯出和匯入設定檔。
- 每個專案或每個人自己的上限。
- 在畫面上改 Docker 的東西（連接埠、掛載、記憶體上限）。
