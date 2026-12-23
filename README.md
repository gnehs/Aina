# Aina

Aina 是自架的工作區，讓人和多個 AI 夥伴在同一個地方做事。資料全部放在你自己的機器上，一個容器、一個資料夾。

## 目前的狀態

Aina 還在早期開發，v0.1 還沒完成。現在能用的有這些：

- **帳號：** 用帳號密碼、passkey、一次性連結或 OIDC 身分服務（例如 Pocket ID）登入，在「裝置」裡查看和登出其他登入。管理員在「設定 → 帳號和邀請」邀請人和管理帳號。身分服務支援 SCIM 時，在那邊移除的人會自動停用。
- **專案和成員：** 建立、封存和取消封存專案，邀請成員並設定角色，移交擁有權。
- **範例專案：** 新帳號第一次登入時有兩個自己的專案：「歡迎使用 Aina」帶你把 AI 夥伴接上來、讓它做第一件事；「旅行安排」是一份填好的範例行程，有文件、試算表、資料庫和一個 APP。可以改名、封存或刪掉，不會再長回來，之後能從「新增專案」再加一份。
- **AI 夥伴：** 貼一段 prompt 給 AI 夥伴，在網頁上確認它能進哪些專案，見下面的「連接 AI 夥伴」。也可以在設定裡手動建立 AI 夥伴和 token。AI 夥伴從 MCP 端點（`/mcp`）讀寫，建立的專案先是草稿。
- **文件、試算表和資料庫：** 都能直接在網頁上編輯，人和 AI 夥伴改到同一個地方時會提示衝突。資料庫有表格、月曆、時間軸和圖庫檢視，也能用 SQL 查詢。
- **匯入和匯出：** 匯入 xlsx、csv、tsv、docx、md、html 和 txt，匯出 xlsx、csv、docx 和 md。
- **檔案庫：** 拖入檔案或資料夾、斷線續傳、預覽、標籤、舊版本。AI 夥伴也能列出、下載和上傳檔案。
- **修改紀錄和資料時光機：** 每一次修改都有紀錄，可以復原一筆或一整組。每小時自動建立還原點，也能手動建立，並把整個專案倒回去。
- **APP：** AI 夥伴用 git 寫 APP，推送後自動建置，你預覽、上線、一鍵換回舊版。APP 用打開的人自己的權限讀寫專案資料。
- **瀏覽器：** 你允許的 AI 夥伴用真的 Chromium 開網頁，你在旁邊即時看、暫停、接手和核准。預設關閉，要另外啟動，見下面的「瀏覽器」。
- **終端機：** AI 夥伴跑指令、寫程式、處理檔案，你看著輸出、隨時停止，也能自己開 shell。每個專案各自隔離，預設連不到任何網站。同樣預設關閉，見下面的「終端機」。
- **自動化和密鑰：** 排程或 webhook 叫醒 AI 夥伴、呼叫外部網址，每次執行都有紀錄。密鑰由 Aina 代為放進請求，AI 夥伴看不到內容。見下面的「自動化」。
- **搜尋：** 找標題、文件內容、資料庫的列、檔名和標籤。試算表的格子和檔案內容找不到。

還沒做的有這些：

- 用連結分享，以及只分享專案裡的一份內容。
- 儀表板、產生圖片、行事曆訂閱。
- 專案的分身。
- 內建 HTTPS。要加密連線請放在反向代理或 VPN 後面。

每一項的進度和缺少的部分在 [v0.1 還缺什麼](docs/decisions/20-v0.1-scope.md)。

## 用 Docker 啟動

需要 Docker 和 Docker Compose。

1. 取得原始碼，在 repo 根目錄啟動：

   ```sh
   git clone <這個 repo 的網址> aina
   cd aina
   AINA_ORIGIN=http://192.168.1.10:3000 docker compose up -d --build
   ```

   把 `192.168.1.10:3000` 換成你在瀏覽器打開 Aina 的位址。第一次建置要幾分鐘。只在這台機器上用 `http://localhost:3000` 開的話，可以省略 `AINA_ORIGIN=…`。
2. 等容器變成 healthy，再看紀錄：

   ```sh
   docker compose ps
   docker compose logs aina
   ```

3. 紀錄裡有一行「還沒有任何帳號」，下面是建立第一個管理員的連結。在瀏覽器打開它，填帳號名稱、顯示名稱和時區，送出就登入了。連結 15 分鐘內有效，只能用一次。過期就重新啟動容器（`docker compose restart aina`），紀錄會印出新的連結。建立管理員之後，紀錄不再印這個連結。
4. 之後要登入新的瀏覽器，在主機上產生一次性登入連結：

   ```sh
   docker compose exec aina bun server/src/cli.ts login-link <帳號名稱>
   ```

   指令印出連結，15 分鐘內有效，只能用一次。登入後瀏覽器保持登入，閒置 30 天或登入滿 180 天才會結束。

不用 Compose 的話，一行 `docker run` 也行：

```sh
docker build -t aina .
docker run -d --name aina -p 3000:3000 -e AINA_ORIGIN=http://192.168.1.10:3000 -v aina-data:/data aina
```

### 從別的裝置連線要設 `AINA_ORIGIN`

Aina 只回應 `AINA_ORIGIN` 列出的網址。沒設時，只回應這台機器自己的名稱：`http://localhost:<埠>`、`http://127.0.0.1:<埠>`、`http://[::1]:<埠>`，埠是伺服器實際監聽的連接埠。用區網 IP、主機名稱或網域打開的請求，包括只是讀取的請求，一律回 403，回應內容說明要設什麼。啟動紀錄也會印出一行說明目前只能從哪裡連線。

這是為了擋 DNS rebinding：別人的網站可以讓自己的網域解析到你的機器，瀏覽器就會帶著 Aina 的登入 cookie 去讀寫。Aina 只認得你設定的網址，所以這種請求一定被拒絕。

以前沒設 `AINA_ORIGIN` 也能用區網 IP 打開，現在不行。最短的設定是把你在瀏覽器輸入的網址告訴 Aina：

```sh
AINA_ORIGIN=http://192.168.1.10:3000 docker compose up -d
```

用好幾個網址開的話，全部列出來，用逗號分隔，例如 `AINA_ORIGIN=https://aina.example.com,http://192.168.1.10:3000`。用 Docker 而且對外的連接埠不是 3000 時（例如 `-p 8080:3000`），容器內的伺服器不知道對外的連接埠，即使只在本機用 `http://localhost:8080` 開，也要設 `AINA_ORIGIN=http://localhost:8080`。Compose 沒設 `AINA_ORIGIN` 時預設是 `http://localhost:<AINA_PORT>`。

`/healthz` 不檢查網址，Docker 的健康檢查和監控程式可以用任何位址連。

## 設定

| 變數 | 預設 | 說明 |
|---|---|---|
| `AINA_ORIGIN` | 空 | 你在瀏覽器輸入的位址，例如 `http://192.168.1.10:3000` 或 `https://aina.example.com`，用逗號分隔可以列多個。Aina 只回應這些網址，紀錄和 `login-link` 印出的連結用第一個。沒設時只回應 `http://localhost:<容器內的連接埠>`（和 `127.0.0.1`、`[::1]`），見上面的「從別的裝置連線要設 `AINA_ORIGIN`」。 |
| `AINA_TRUSTED_PROXIES` | 空 | 前面有反向代理時才設，見下面的「放在反向代理後面」。可以是代理的層數（`1`），或代理的 IP 和網段，用逗號分隔（`172.18.0.0/16`）。沒設時 Aina 不讀 `X-Forwarded-For`。 |
| `PORT` | `3000` | 容器內的連接埠。要換對外的連接埠，改 `ports` 的左邊那個數字，不要改這個。 |
| `AINA_DATA` | `/data` | 資料夾位置。映像已經設好，不用動。 |
| `AINA_MASTER_KEY_FILE` | 空 | 主金鑰放在別的檔案時填它的路徑，例如 Docker secret。沒設時用 `/data/master.key`，第一次啟動自動產生。見下面的「主金鑰」。 |
| `AINA_MASTER_KEY` | 空 | 直接給主金鑰的內容：64 個十六進位字元或 base64。設了就不看檔案。 |
| `AINA_MAX_FILE_MB` | `2048` | 單一檔案的上限，單位 MB。前面有反向代理時，代理的請求大小上限也要夠：網頁一次送 8 MB，AI 夥伴用一次性網址時整個檔案一次送完。 |
| `AINA_MAX_PROJECT_FILES_MB` | `51200` | 一個專案所有檔案的總量上限，單位 MB。算的是磁碟上實際的大小，包括舊版本和已刪除的檔案，內容相同的只算一次。 |
| `AINA_OIDC_ISSUER` | 空 | 身分服務的網址，例如 `https://id.example.com`。設了才有 SSO，步驟見下面的「用 Pocket ID 登入」。 |
| `AINA_OIDC_CLIENT_ID` | 空 | 身分服務給 Aina 的 client ID。設了 `AINA_OIDC_ISSUER` 就一定要設。 |
| `AINA_OIDC_CLIENT_SECRET` | 空 | client secret。也可以用 `AINA_OIDC_CLIENT_SECRET_FILE` 指向一個檔案，例如 Docker secret。public client 不用設。 |
| `AINA_OIDC_NAME` | `SSO` | 按鈕上的名稱，例如 `Pocket ID`。 |
| `AINA_OIDC_GROUP` | 空 | 這個群組的人第一次登入就建立帳號，之後每次用 SSO 登入也要還在群組裡。沒設時要有邀請，或在 SCIM 名冊裡。 |
| `AINA_OIDC_ADMIN_GROUP` | 空 | 這個群組的人是管理員，每次用 SSO 登入時更新。沒設時 SSO 不改管理員身分。 |
| `AINA_BROWSER` | 空 | 設成 `off` 就完全不提供瀏覽器。其他瀏覽器設定見下面的「瀏覽器」。 |
| `PUID`、`PGID` | `1000` | `/data` 裡檔案的擁有者。Unraid 通常設 `99` 和 `100`。不可以是 `0`。 |

容器啟動時是 root，只做一件事：讓 `/data` 屬於 `PUID:PGID`，然後切換成那個使用者執行伺服器。伺服器本身不用 root 執行。

你也可以改用 Compose 的 `user: "99:100"`（或 `docker run --user 99:100`）。這時容器不會幫你改 `/data` 的擁有者，所以那個資料夾必須已經能被這個使用者寫入，否則伺服器啟動時會因為打不開資料庫而結束。

### 放在反向代理後面

把 `AINA_ORIGIN` 設成使用者實際輸入的 HTTPS 位址，例如 `https://aina.example.com`。反向代理要原樣轉送 `Host` 標頭：Aina 用它判斷請求是不是打到你設定的網址，`Host` 不在 `AINA_ORIGIN` 裡就回 403。Aina 不讀 `X-Forwarded-Host`，設了 `AINA_TRUSTED_PROXIES` 也一樣。Caddy 和 Traefik 預設就原樣轉送；nginx 要加 `proxy_set_header Host $host;`。登入 cookie 是否標成只走加密連線，看的是瀏覽器自己用的網址，不用另外送 `X-Forwarded-Proto`。

再設 `AINA_TRUSTED_PROXIES` 告訴 Aina 前面有誰，它才會從 `X-Forwarded-For` 取得使用者的位址：

- 只有一層代理（Caddy、nginx、Traefik 直接接到 Aina）：設 `1`。
- 代理的位址固定：列出來，例如 `172.18.0.0/16` 或 `10.0.0.2,10.0.0.3`。Aina 從右往左跳過這些位址，取第一個不在清單裡的。

代理必須自己覆寫或附加 `X-Forwarded-For`，不能原樣轉送使用者送來的值，否則使用者可以假造位址。

沒設 `AINA_TRUSTED_PROXIES` 卻收到代理標頭時，Aina 在紀錄印一次警告，並把位址當作不知道：裝置清單不顯示位址，登入次數只以帳號和瀏覽器計，不以位址計。這時「一個位址對很多帳號猜密碼」的限制不會生效，其他保護照常。AI 夥伴的連接申請也分不出來源，全部共用一個額度，有人大量申請時別人會被擋住。

`compose.yaml` 裡有註解的範例。

### APP 的網址

AI 夥伴寫的 APP 就在 `AINA_ORIGIN` 底下的 `/app/<名稱>/`，不用另外設定網域、DNS 或憑證。反向代理要把 `/app/` 原樣轉送，也不要改掉 `Content-Security-Policy` 和 `Connection-Allowlist` 這兩個回應標頭：APP 靠它們和你的登入隔開。

反向代理也要能轉送 WebSocket。Aina 的終端機和瀏覽器即時畫面、APP 開發中的即時更新都用它。Caddy 和 Traefik 預設就可以，nginx 要加 `proxy_http_version 1.1;`、`proxy_set_header Upgrade $http_upgrade;` 和 `proxy_set_header Connection "upgrade";`。沒有轉送時，開發中的 APP 打得開，但存檔後要自己重新整理。

請用新版的瀏覽器：Chrome、Edge、Firefox，或 Safari 16.4 以上。

以前設過 `AINA_APP_ORIGIN` 的話可以拿掉，現在沒有作用。舊的子網域網址不能用了，APP 不用重做，第一次打開會慢幾秒。

升級之後，原本上線的 APP 只有擁有者和開發者打得開。要給專案成員或有連結的人看，由擁有者在那個 APP 的「開放」打開。連結的隨機碼在網址裡，會出現在反向代理的存取紀錄，紀錄不要給別人看。

### Unraid 和 NAS

- 把 `/data` 掛到 cache 或 pool 的直接路徑，例如 `/mnt/cache/appdata/aina`，不要放在 `/mnt/user`。SQLite 在 `/mnt/user` 的 FUSE 檔案系統上可能遇到檔案鎖定問題。
- 在 Unraid 把 `PUID` 設 `99`，`PGID` 設 `100`。
- 資料夾要放在本機磁碟。網路磁碟（NFS、SMB）上的 SQLite 不可靠。

### 子程序的隔離

匯入、匯出、APP 建置、SQL 查詢、公式計算和文件的 Markdown 都要處理別人給的內容。Aina 在另外的程序裡做這些事，那些程序在收到內容之前就先把自己鎖起來，不能開檔案、連網路或啟動程式。

Aina 每次啟動都會實際試一次。鎖不住時，**這六項功能會停用，其他功能照常**，紀錄裡有一行「已停用匯入、匯出……」和原因。用 `docker compose logs aina | grep -E '已停用匯入|檢查子程序'` 查看，沒有東西就是正常。

| 紀錄寫的原因 | 怎麼修 |
|---|---|
| 主機的核心沒有 seccomp | 核心要 3.17 以上，而且編入 `CONFIG_SECCOMP_FILTER`。用 `zgrep CONFIG_SECCOMP_FILTER /proc/config.gz` 查看。有些 Synology 機型沒有，這種主機請把 Aina 裝在虛擬機器裡 |
| 容器不准子程序加上自己的 seccomp 限制 | 拿掉 `compose.yaml` 裡 `aina` 自訂的 `seccomp=` 設定，用 Docker 內建的 |
| 子程序關上之後還是做得到這些事，或做不出限制的清單 | 這是 Aina 的錯誤，請回報，並附上那一行 |
| 檢查子程序有沒有關住時，子程序沒有回應 | 多半是機器太忙或記憶體不夠。下次有人用到時會再檢查一次，一直出現就看主機的記憶體 |

不需要 `privileged`，也不需要多給任何權限。做法和限制在[決定 33](docs/decisions/33-confined-children.md)。

## 資料在哪裡

整個 `/data` 是唯一的資料卷。

| 路徑 | 內容 |
|---|---|
| `aina.db` | 帳號、登入、token、專案清單和權限，還有自動化（包括 webhook 收到的內容和對方的回應，最多留 30 天）和加密過的密鑰 |
| `master.key` | 主金鑰，見下面的「主金鑰」。不要刪 |
| `projects/<專案編號>/data.db` | 專案的樹和內容 |
| `projects/<專案編號>/log.db` | 專案的修改紀錄 |
| `projects/<專案編號>/snapshots/` | 資料時光機的還原點 |
| `projects/<專案編號>/blobs/` | 檔案庫的檔案本體，檔名是內容的雜湊。還原點和舊版本會用到，不要自己刪。刪除檔案目前不會空出空間 |
| `projects/<專案編號>/app.git/` | 專案裡所有 APP 的程式碼，一個 git repo |
| `projects/<專案編號>/app-builds/` | 建好的 APP，每一版一個資料夾 |
| `projects/<專案編號>/uploads/` | 上傳到一半的檔案。24 小時沒有動靜就自動刪除 |
| `packages/` | APP 用到的 npm 套件，原樣存著的壓縮檔。所有專案共用，最多 2 GB，最久沒用的先刪。刪掉只是下次重新下載，不用備份 |
| `users/<帳號編號>/browser/<專案編號>/` | 那個人在那個專案的瀏覽器：登入狀態、分頁清單、網站圖示、各網站的縮放和下載中的檔案。拿到它就等於拿到那些網站的登入，備份要收好。不在還原點裡。刪掉只會讓瀏覽器變回全新的 |
| `workspaces/<專案編號>/` | 專案在終端機裡的工作資料夾。擁有者是那個專案自己的系統使用者（編號從 20000 起），不要改。不在還原點裡。封存專案後會留著，刪除專案時才一起刪。終端機沒開時先留著，開了會補刪 |
| `pre-migration/` | 升級前自動複製的資料庫，見下面的「升級」 |
| `*.db-wal`、`*.db-shm` | SQLite 的暫存檔，只在伺服器執行中出現。正常關閉時伺服器把內容寫回 `.db` 並刪掉它們。它們和 `.db` 是一組，不要單獨刪除 |

擁有者可以在專案的「成員與分享」最下面刪除已封存的專案。上面每個資料夾裡屬於它的東西都會刪掉，連同它的自動化、密鑰和還原點，救不回來。升級前複製的 `aina.db`（最近 3 份）和你自己做的備份不會動。

### 主金鑰

Aina 替你保管的密碼和密鑰會先用主金鑰加密，再存進 `aina.db`。主金鑰在 `/data/master.key`，第一次啟動自動產生，只有執行伺服器的使用者能讀。

- **弄丟就解不開。** 帳號和專案內容不受影響，但每一個密鑰都要重新填。伺服器會照常啟動，並在紀錄列出要重填的設定。
- **不小心刪掉時，先停止伺服器，把備份的 `master.key` 放回去再啟動。** 找不到檔案時伺服器會產生一把新的，之後填的密鑰就用新的加密。
- **拿到整份 `/data` 備份的人也拿到主金鑰。** 不要這樣的話，用 `AINA_MASTER_KEY_FILE` 或 `AINA_MASTER_KEY` 從別處提供，並自己留一份。請在第一次啟動前設好；已經在用的話，把 `master.key` 的內容原樣搬過去。
- 主金鑰擋的是只拿到 `aina.db` 的人。能讀整個 `/data` 的人，它擋不住。

## 自動化

從專案選單打開「自動化」。要有「開發」權限才看得到。

- **排程**用 cron，每個排程有自己的時區，預設 `Asia/Taipei`。上一次還沒跑完就跳過；伺服器關機時錯過的，開機後最多補一次。
- **Webhook** 的網址是 `<AINA_ORIGIN 的第一個網址>/hooks/<編號>/<密鑰>`。前面有反向代理、VPN 或 WAF 時，要讓對方服務連得到 `/hooks/`，其他路徑可以照舊擋住。網址本身就是密鑰，別讓代理把完整路徑寫進別人看得到的紀錄。一次最多 256 KB，每分鐘 60 次。
- **叫醒 AI 夥伴**要先在「設定 → AI 夥伴」填它的叫醒網址。別人的自動化要叫醒你的 AI 夥伴，得先經過你同意。
- **執行紀錄**每個自動化留最近 100 筆，最多 30 天。
- **封存或倒回專案**會停掉它的自動化，之後由你勾選要重新開啟的。

**密鑰**放在「設定 → 密鑰」（只有你的 AI 夥伴能用），或專案的「自動化」頁最下面（由專案擁有者設定）。每個密鑰只會送往你列出的網站，回應裡出現密鑰會遮掉。Aina 擋不住的有兩件：能用密鑰的 AI 夥伴可以對那些網站做密鑰允許的任何事；對方把密鑰改寫成別的樣子傳回來，Aina 認不出來。請用權限最小的密鑰。

自動化預設連不到內部網路。要連的話，管理員在「設定 → 瀏覽器和終端機」開放位址並勾選「自動化和密鑰」。`AINA_AUTOMATION_ALLOW_PRIVATE`（`主機:埠`，用逗號分隔）不受那份清單限制，只給測試或特殊情況用。

## 備份

Aina 不做備份功能，沒有 `aina backup` 指令。備份靠你自己，或靠 RAID 之類的底層做法。有三件事要知道：

- **要先停止容器再複製。** 伺服器執行時，資料庫的一部分內容還在 `-wal` 暫存檔裡，其他程式複製出來的 `.db` 和 `-wal` 可能不是同一個時間點，還原後資料庫會壞掉。停止容器時伺服器會等進行中的請求結束（最多 6 秒），把每個 `-wal` 的內容寫回 `.db`，再關閉資料庫，所以正常關閉後資料夾裡沒有 `-wal` 和 `-shm`，只複製 `.db` 就完整。如果停止後還看到 `-wal`，表示伺服器不是正常關閉（被強制結束、斷電、當機），這時 `-wal` 裡可能有還沒寫回的資料，要和同名的 `.db` 一起複製，不要刪掉。
- **還原點和原始資料在同一顆硬碟。** 硬碟壞了，兩者一起沒有。還原點不是備份，要把 `/data` 複製到別顆硬碟或別台機器。
- **主金鑰要一起備份。** 複製整個 `/data` 就包含了。用環境變數給的話，要另外留一份。

備份，資料卷是 Docker 的具名卷時：

```sh
docker compose stop aina
docker run --rm -v aina_aina-data:/data:ro -v "$(pwd)":/backup alpine \
  tar czf /backup/aina-backup.tar.gz -C /data .
docker compose start aina
```

具名卷的實際名稱用 `docker volume ls` 查，Compose 預設是 `<資料夾名稱>_aina-data`。如果 `/data` 掛的是主機路徑，停止容器後直接 `tar czf aina-backup.tar.gz -C /mnt/cache/appdata/aina .` 就行。

還原：

1. 停止並移除舊容器：`docker compose down`。不要加 `-v`。
2. 準備一個空的資料夾或新的卷。舊資料夾先改名留著。
3. 把備份解開到那裡：

   ```sh
   docker volume create aina-restored
   docker run --rm -v aina-restored:/data -v "$(pwd)":/backup:ro alpine \
     tar xzf /backup/aina-backup.tar.gz -C /data
   ```

4. 讓 `compose.yaml` 的 `/data` 指向這個卷或資料夾，再 `docker compose up -d`。擁有者不對時，容器啟動會依 `PUID` 和 `PGID` 自動修正。
5. 用 `login-link` 登入，確認專案都在。

## 升級

升級是重新建置映像再啟動：

```sh
git pull
docker compose up -d --build
```

啟動時，如果有還沒套用的資料庫升級（migration），伺服器先用 `VACUUM INTO` 把要改的資料庫複製一份，再套用。複本放在 `/data/pre-migration/<時間>-<名稱>/`，名稱是 `aina`，或 `<專案編號>-data`、`<專案編號>-log`。每個資料庫保留最近 3 份。複製失敗時不升級，伺服器直接停下來報錯。伺服器也會拒絕啟動，如果資料庫裡有這個版本不認得的升級，或已套用的升級檔被改過。

要退回舊版，停止容器，把 `pre-migration/` 裡對應的 `.db` 複製回原位置（先刪掉原位置的 `-wal` 和 `-shm`），再用舊版映像啟動。

## 管理員能做什麼

管理員在介面上看不到別人的專案內容，但這不是安全邊界。管理員可以產生任何帳號的重設連結，用它設新的密碼或 passkey，登入那個帳號，看到那個人看得到的所有東西。架設和管理伺服器的人本來就能讀 `/data` 裡的資料庫，Aina 擋不住，也不假裝擋得住。

Aina 做的是留下紀錄：

- 每個帳號在「設定 → 登入裝置」有一份帳號安全紀錄，記下誰在什麼時候產生或作廢重設連結、用重設連結重設、新增或移除密碼和 passkey、連結或解除 SSO、停用或啟用帳號、設為或取消管理員，以及刪除專案。只有本人看得到，管理員不能修改或刪除。
- 帳號被重設後，本人下次登入會看到通知，說是哪個管理員產生的連結。
- 重設會清掉原本的密碼、所有 passkey、SSO 連結和所有登入，所以本人一定會發現自己被登出。
- 「設定 → 帳號和邀請」列出所有還沒用掉的重設連結和邀請，任何管理員都能作廢。產生連結的人不再是管理員或被停用後，他產生的連結和邀請就不能用。

## 只用 passkey 登入

「設定 → 登入設定」的「允許用密碼登入」可以關掉，之後只能用 passkey 和伺服器指令印出的一次性連結登入。要關掉，Aina 的網址必須是 HTTPS（或 `localhost`），而且每個啟用中的帳號都要先有 passkey，或已經連結 SSO，否則「設定 → 登入設定」會列出還沒有的人並拒絕。關掉後，邀請和重設連結也只能設 passkey。

密碼在比對前會做 Unicode 正規化（NFKC），所以用輸入法打出的全形英數字和半形是同一個密碼。

## 用 Pocket ID 登入（SSO 和 SCIM）

下面用 Pocket ID v3 說明。其他支援 OIDC 的身分服務照同樣的方式設定，只是畫面不同。

### 登入

1. 在 Pocket ID 的 OIDC Clients 新增一個 client。Callback URL 填 `<Aina 的網址>/auth/sso/callback`，例如 `https://aina.example.com/auth/sso/callback`。`AINA_ORIGIN` 列了好幾個網址時，每個會用來登入的網址都要填一個。
2. 記下 client ID 和 client secret。secret 只顯示一次。
3. 在這個 client 的 Access 分頁決定誰可以登入（選群組或所有使用者）。新的 client 預設誰都不能登入。
4. 設定 Aina 的環境變數，重新啟動：

   ```sh
   AINA_OIDC_ISSUER=https://id.example.com
   AINA_OIDC_CLIENT_ID=<client ID>
   AINA_OIDC_CLIENT_SECRET=<client secret>
   AINA_OIDC_NAME="Pocket ID"
   AINA_OIDC_GROUP=family
   AINA_OIDC_ADMIN_GROUP=aina-admins
   ```

   群組填 Pocket ID 群組的 Name，不是 Friendly Name。Aina 只從環境變數讀這些設定，不存進資料庫，也不顯示 secret。
5. 已經有 Aina 帳號的人先用原本的方式登入，到「設定 → 登入方式」按「連結 Pocket ID」。

要知道的事：

- **Aina 用身分服務的網址加 `sub` 認人，不看 email，也不看帳號名稱。** 帳號名稱相同的人第一次用 SSO 登入時，會得到一個新帳號（例如 `ann-2`），不會進到原本的 `ann`。所以既有的人要自己連結，不能直接從登入頁進來。
- **靠群組自動建立的帳號，每次用 SSO 登入都要還在群組裡。** 離開群組的人會看到「這個身分不能登入」。帳號不會因此停用：已經登入的裝置、密碼、passkey 和 AI 夥伴都還有效，要靠 SCIM 或手動停用。靠 SCIM 名冊建立的帳號也一樣，離開名冊就不能再用 SSO 登入。
- 用邀請、重設連結，或自己在「設定 → 登入方式」連結的人不看群組，因為有人明確允許他。離開群組的人要留下來時，給他一個重設連結，請他選 SSO。
- 設了 `AINA_OIDC_ADMIN_GROUP` 後，SSO 登入會讓管理員身分和群組一致，包括取消。最後一位啟用中的管理員不會被取消。**第一次用 SSO 登入前，先把自己放進那個群組。**
- 還沒有任何帳號時，只有管理員群組的人可以用 SSO 建立第一個帳號。
- Aina 的伺服器要連得到 `AINA_OIDC_ISSUER`，瀏覽器也要連得到同一個網址。
- 身分服務請用 HTTPS。用 HTTP 時，同一個網路上的人可以冒充身分服務，登入任何帳號。啟動紀錄會警告，`localhost` 除外。

### SCIM：移除的人自動停用

只設 SSO 的話，在 Pocket ID 移除的人只是不能再用 SSO 登入。他已經登入的瀏覽器、密碼、passkey 和 AI 夥伴都還有效，要到 Aina 的「設定 → 帳號和邀請」手動停用。設好 SCIM 就會自動停用。

1. 在 Aina 的「設定 → 登入設定」最下面按「產生 token」，複製 SCIM 網址和 token。token 只顯示一次。
2. 在 Pocket ID 的 Administration → Configuration → Features 開啟 SCIM。
3. 在 client 的 SCIM 分頁貼上網址和 token，啟用，按 Sync now。
4. 回到 Aina 的「設定 → 登入設定」，會看到最近一次同步的時間和名冊人數。

Pocket ID 每小時同步一次，有人變動時約 5 分鐘後同步。同步之後：

- 被移除、停用或離開允許群組的人，Aina 帳號立刻停用，所有登入和 AI 夥伴都失效。專案留著。
- 重新加回來的人，同一個帳號會恢復，但不會恢復管理員身分。他下次用 SSO 登入時，在 `AINA_OIDC_ADMIN_GROUP` 裡才會再是管理員，或由別的管理員設定。
- 管理員在 Aina 停用的帳號不會被 SCIM 恢復。已經由身分服務停用的帳號，在「設定 → 帳號和邀請」按「改由管理員停用」也一樣。
- 停用帳號時，還沒用掉的重設連結和一次性登入連結一起作廢，恢復後也不能再用。
- 本人解除 SSO 連結，或改連別的身分，原本的身分被移除時帳號仍然會停用。
- 用重設連結重設過的帳號，和以前連結的身分完全切斷，SCIM 不再管它。要讓 SCIM 繼續管，重設時選 SSO，或之後到「設定 → 登入方式」重新連結。
- 最後一位啟用中的管理員不會被停用。Aina 對這個請求回 409，「設定 → 登入設定」會顯示。先設定另一位管理員，下次同步就會停用。
- 名冊裡的人第一次用 SSO 登入時不用邀請。名冊不會自己建立帳號。
- SCIM 的群組只存起來給 Pocket ID 核對，不給任何權限。

**管理員離開時，重新產生 token。** 產生 token 的人看過它，可能還留著。他被停用或不再是管理員之後，那把 token 只能停用帳號，不能恢復帳號，也不能讓新的人進名冊，Aina 對這些請求回 403。「設定 → 登入設定」會提醒你重新產生，再貼到 Pocket ID。

token 只能用在產生它時的身分服務。換了 `AINA_OIDC_ISSUER` 之後要重新產生。

Pocket ID 連到 Aina 用的主機名稱也要列在 `AINA_ORIGIN`，否則 Aina 回 403。例如 Pocket ID 在容器裡、Aina 直接跑在主機上時，SCIM 網址是 `http://host.docker.internal:3000/scim/v2`，`AINA_ORIGIN` 要設成 `http://localhost:3000,http://host.docker.internal:3000`。第一個要是你在瀏覽器用的網址。

### 只允許 SSO 登入

「設定 → 登入設定」可以打開「只允許 SSO 登入」，密碼和 passkey 就都不能登入。打開前，你自己要在同一個瀏覽器用 SSO 登入過，而且在 15 分鐘內。

打開後，已經登入的裝置不會被登出，包括之前用密碼或 passkey 登入的。那些登入會繼續有效，直到 30 天沒用或登入滿 180 天。想早點結束：

- 每個人在「設定 → 登入裝置」按「登出其他所有裝置」。
- 管理員在帳號清單停用一個帳號再啟用，會登出那個人的所有裝置，也會作廢他還沒用掉的連結。

Aina 沒有一次登出所有人的功能。

身分服務壞掉時，用伺服器指令 `login-link` 產生的一次性連結登入，再到「設定 → 登入設定」關掉。把 `AINA_OIDC_ISSUER` 拿掉重新啟動，密碼和 passkey 也會恢復。

### 在本機試 Pocket ID

- Pocket ID 的 `APP_URL` 要和瀏覽器打開它的網址完全相同，passkey 才能用。只能是 HTTPS 或 `http://localhost:1411`。
- Aina 直接跑在主機上時，`AINA_OIDC_ISSUER=http://localhost:1411` 可以用。Aina 也在容器裡時不行，因為容器裡的 `localhost` 是容器自己。這時請給 Pocket ID 一個兩邊都連得到的 HTTPS 網址。

## 連接 AI 夥伴

Claude Code、Codex 這類能執行指令的 AI 夥伴，貼一段話就能連上：

1. 打開「設定 → AI 夥伴」，複製「貼給 AI 夥伴的話」，貼給 AI 夥伴。
2. AI 夥伴會給你一個連結和一組代碼。打開連結，確認頁面上的代碼一樣。
3. 選它能進的專案和權限，按「連接」。AI 夥伴幾秒內就會連上。

- 連結 10 分鐘內有效。代碼不一樣，或不是你叫 AI 夥伴連的，就按「這不是我的」。
- 想先勾好某個專案，從那個專案的「成員與分享」按「連接 AI 夥伴」。
- 換電腦或重新安裝時，選「已有的 AI 夥伴」，原本的權限會留著。
- AI 夥伴要連得到你開 Aina 的網址。它在別台機器上時，不能用 `localhost`。
- 要停用時，在「設定 → AI 夥伴」撤銷它，或只撤銷其中一把 token。

不能執行指令的工具：在「設定 → AI 夥伴 → 手動建立」建立 AI 夥伴，授權專案，再從「詳細資訊和 token」發 token。

## 瀏覽器

AI 夥伴透過 MCP 操作真的 Chromium，你在「瀏覽器」節點上即時看、暫停、接手和核准。每個人在每個專案有自己的瀏覽器和登入狀態，別人看不到畫面，管理員也一樣。要用的人先在「設定 → AI 夥伴」替那個 AI 夥伴打開「可以用瀏覽器」。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上實際跑過，下面「檢查」的 1–6 和 9 都通過。**顯示卡（7、8）還沒有在真的卡上試過**，第一次啟動請照「檢查」做一遍。

### 用 compose 啟動

要 Docker 26 以上。瀏覽器是另一個容器，看得到的只有 `/data/users` 和一個 socket，看不到資料庫和專案。

```sh
COMPOSE_PROFILES=browser AINA_ORIGIN=http://192.168.1.10:3000 docker compose up -d --build
```

- `/data` 掛的是主機路徑（例如 Unraid）時，把 `browser` 服務的第一個 volume 改成 `- /mnt/cache/appdata/aina/users:/profiles`，舊版 Docker 也適用。
- `deploy/browser-seccomp.json` 是 Docker 預設的清單，加上 Chromium 自己的沙箱要用的四個系統呼叫（`clone`、`unshare`、`setns`、`chroot`）。少了它 Chromium 不會啟動，畫面會說是沙箱的問題。不要改用 `seccomp=unconfined`、`privileged` 或 `--no-sandbox`，網頁裡的惡意程式就靠沙箱擋。
- 主機關掉了 user namespace 也會有同樣的訊息。Debian 系看 `sysctl kernel.unprivileged_userns_clone`，Ubuntu 看 `sysctl kernel.apparmor_restrict_unprivileged_userns`。
- Chromium 的安全更新要重新建置才會拿到：`docker compose build --pull --no-cache browser`，建議每個月做一次。

### 一個容器

不用 compose 時，`docker build --target single -t aina-single .` 會做出含 Chromium 的映像。啟動時加 `--init --shm-size 1g --security-opt seccomp=deploy/browser-seccomp.json`。這種跑法隔離比較弱：瀏覽器程式和 Aina 是同一個系統使用者，只靠 Chromium 的沙箱隔開。開發機直接執行也一樣，它會找系統上的 Chromium 或 Playwright 裝的那一份。

找不到 Chromium 時 Aina 照常運作，瀏覽器節點和管理員設定會說明原因。

### 設定

有 `browser` 服務時設在那個服務，一個容器時設在 Aina。

| 變數 | 預設 | 說明 |
|---|---|---|
| `AINA_BROWSER_MAX`、`AINA_BROWSER_MAX_PER_PERSON` | `4`、`2` | 同時開著的瀏覽器，全部和每個人。 |
| `AINA_BROWSER_MEMORY_MB` | `4096` | 一個瀏覽器所有分頁加起來的記憶體上限，超過就關閉，分頁會留著。一個 YouTube 分頁約 1 GB。全部瀏覽器加起來另外受 `browser` 服務的 `mem_limit`（8 GB）限制，記憶體小的主機兩個都調低。 |
| `AINA_BROWSER_IDLE_MINUTES` | `10` | 沒有人看也沒有 AI 夥伴用多久就關閉。再打開時恢復分頁。 |
| `AINA_BROWSER_ALLOW_PRIVATE` | 空 | 通常不用設：內網位址由管理員在「設定」的「瀏覽器和終端機」開放。這裡的 `主機:埠`（用逗號分隔）不受那份清單的限制，連伺服器自己和 Aina 都能開，只給測試或特殊情況用。 |
| `AINA_DNS` | 空 | 主機或路由器用 Surge、Clash 這類代理工具、把網站解析成 `198.18.x.x` 假位址時才需要，例如 `1.1.1.1`，多個用逗號分隔。Aina 會向它查真的位址，確認是公開網站才連。瀏覽器打開的網站名稱會送到這個 DNS 伺服器。沒有設定時，這種網路上的網站一律打不開。以前叫 `AINA_BROWSER_DNS`，舊名稱還能用。 |
| `AINA_BROWSER_GPU` | `off` | `off`、`auto`、`intel` 或 `nvidia`，見下面。 |
| `AINA_CHROMIUM` | 空 | Chromium 的位置，映像已經設好。 |

### 顯示卡加速

加速的是網頁本身的繪製（Intel 另外包括影片解碼）。傳到你畫面上的影像由 Chromium 用 CPU 壓成 JPEG，**不會因此變快**。一般網頁差別不大，大量動畫或影片時才有感。**沒有顯示卡加速時，網頁沒有 WebGL**（3D 和部分地圖）：Linux 的 Chromium 用 CPU 畫 WebGL 時，繪圖程序進不了沙箱，所以關掉。NVIDIA 沒有影片解碼，因為 Linux 的 Chromium 解影片走 VA-API。

顯示卡找不到、沒有用上或一直當掉時，會自動改用 CPU，瀏覽器照常能用。不需要也不要加 `privileged`、`--disable-gpu-sandbox` 或整個 `/dev/dri`。

**Intel（例如 UHD 730）**

1. 主機上要有 `/dev/dri/renderD128`。Unraid 沒有的話，在 `/boot/config/modprobe.d/` 確認沒有停用 `i915`，再重開。
2. 有兩張卡時，確認哪一個是 Intel：`cat /sys/class/drm/renderD128/device/vendor`，`0x8086` 是 Intel，`0x10de` 是 NVIDIA。不是 128 就設 `RENDER_NODE=/dev/dri/renderD129`。
3. 啟動：

   ```sh
   COMPOSE_PROFILES=browser RENDER_GID=$(stat -c %g /dev/dri/renderD128) \
     docker compose -f compose.yaml -f compose.gpu-intel.yaml up -d --build
   ```

**NVIDIA（例如 RTX 5060 Ti）**

1. 主機先裝驅動和 NVIDIA Container Toolkit。Unraid 在 Apps 裝「Nvidia-Driver」外掛，兩樣都有。主機上 `nvidia-smi` 要看得到卡。
2. 啟動：

   ```sh
   COMPOSE_PROFILES=browser \
     docker compose -f compose.yaml -f compose.gpu-nvidia.yaml up -d --build
   ```

兩張都有時建議先用 Intel：省電，影片解碼也有，5060 Ti 留給別的工作。

### 檢查

在主機上照順序做，每一步都附上應該看到的結果。

1. `docker compose --profile browser ps`：`aina` 是 healthy，`browser` 是 running。
2. `docker compose logs browser`：有 `browser program ready: /usr/lib/chromium/chromium`。
3. `docker compose exec browser ls /data`：應該失敗，因為這個容器裡沒有 `/data`。
4. 在 Aina 建立「瀏覽器」節點，自己開 `https://example.com`，看得到畫面。每個網站都說打不開時，先看容器有沒有 DNS：`docker compose exec browser getent hosts example.com`。看到沙箱的訊息就回頭檢查 seccomp 和 user namespace。
5. 開 `http://<NAS 的 IP>` 和 `http://169.254.169.254`：兩個都要被拒絕。
6. 沙箱：開著一個網頁時，在主機上執行下面兩行。第一行要是 `0`。第二行的 `gpu-process` 和 `renderer` 都要是 `2`（Docker 一層，Chromium 自己一層），是 `1` 就代表那個程序沒有進沙箱。

   ```sh
   docker compose top browser | grep -c -- '--no-sandbox\|--disable-gpu-sandbox'
   docker compose exec browser sh -c 'for p in /proc/[0-9]*; do t=$(tr "\0" " " <$p/cmdline | grep -oE "type=(gpu-process|rendere[r])"); [ -n "$t" ] && echo "$t $(grep Seccomp_filters $p/status)"; done'
   ```
7. 顯示卡（有設才做）：開一個網頁，等 10 秒，`docker compose logs browser | grep graphics`。用上了會是 `using gpu`、`gpu_compositing enabled` 和卡的名稱，這是 Chromium 自己回報的。是 `using cpu` 就看 `note`：`no_device` 是裝置沒掛進來，`not_used` 是驅動不通，`not_sandboxed` 是驅動能用但繪圖程序進不了沙箱，`gpu_crashed` 是當掉後退回 CPU。管理員設定裡也看得到。
8. Intel 影片解碼：`docker compose exec browser vainfo --display drm --device /dev/dri/renderD128` 要列出 `VAEntrypointVLD`，而且上一步的 `video_decode` 是 `enabled`。
9. `docker compose stop browser`，再到主機 `ps aux | grep -c '[c]hromium'`：要是 `0`。

## 終端機

AI 夥伴用 MCP 跑指令、讀寫檔案，你在「終端機」節點上看輸出、停止指令、開自己的 shell。看和用都要「開發」權限。映像裡有 Bun、Python、git、ffmpeg、qpdf、poppler-utils 和中文字型，以及寫 APP 要用的 React、型別、`tsc` 和 Vite；其他套件用 `pip install` 或 `bun add` 裝進工作資料夾。

> 容器已在 arm64 的 Ubuntu 24.04（Docker 29）上實際跑過，下面「檢查」的每一項都通過。amd64 和 Unraid 還沒有試過。

專案有 APP 時，它的 git repo 會自動放在 `~/app`，`git pull` 和 `git push` 直接能用，所以 AI 夥伴自己的電腦上什麼都不用有。上線仍然要你按。

要邊改邊看，在 `~/app/apps/<名稱>` 執行 `aina-dev`，再從 APP 的詳細資訊打開「開發中的畫面」。存檔後畫面馬上更新。這個畫面只有「開發」以上的人看得到，資料只能讀。

### 啟動

要 Docker 26 以上。終端機是另一個容器，看得到的只有 `/data/workspaces` 和一個 socket，看不到資料庫、檔案庫和還原點。沒有掛 Docker socket。

```sh
COMPOSE_PROFILES=terminal AINA_ORIGIN=http://192.168.1.10:3000 docker compose up -d --build
```

- 和瀏覽器一起用時寫 `COMPOSE_PROFILES=browser,terminal`。
- `/data` 掛的是主機路徑（例如 Unraid）時，把 `terminal` 服務的第一個 volume 改成 `- /mnt/cache/appdata/aina/workspaces:/workspaces`。
- 容器用 root 啟動，因為它要替每個專案換成不同的系統使用者。`cap_add` 那七項和 seccomp 清單就是它需要的全部，不要改成 `privileged`，也不要加 `SYS_ADMIN`。隔離有一項不成立時，它不會提供終端機，節點上會寫原因。
- 只有一個容器的跑法（`--target single` 或 `aina`）沒有終端機。
- 映像裡工具的安全更新要重新建置才會拿到：`docker compose build --pull --no-cache terminal`。

### 可以連到哪裡

預設哪裡都連不到。

- **網站**由專案擁有者在終端機節點的「詳細資訊」允許。指令被擋下時，那裡會列出網域，按一下就能允許。
- **內網位址**先由管理員在「設定」的「瀏覽器和終端機」開放，專案擁有者再勾選。`localhost`、`169.254.x.x`、終端機自己那個容器的網路和 Aina 本身永遠不能開。這台伺服器的區網 IP 和其他 Docker 網路認不出來，所以請開放單一位址和埠，例如 `192.168.1.20:8123`。開放整個網段時，指令也連得到伺服器上的其他服務。
- 只走 HTTP 代理，所以 SSH 連不到。git 請用 `https://`。

**要知道的事：**

- 允許一個能上傳的網站（例如 GitHub），就等於允許把工作資料夾的內容送過去。
- 不要把密碼放在程式的參數裡，例如 `curl -u 帳號:密碼`。別的專案的指令看得到正在跑的程式和它的參數。指令全文、檔案內容和環境變數看不到，所以密碼放在檔案或環境變數。`/dev/shm` 也是所有專案共用的，裡面的檔名別人看得到，內容看不到。
- 同專案的指令也能在別人的指令執行期間，用那個人的名義 pull 和 push 這個專案的 repo，修改紀錄就會寫錯人。它不能上線，也碰不到 Aina 的其他資料。shell 不用時請關掉。
- 不要在 shell 裡輸入密碼。其他成員看不到你的 shell，但同專案的程式（包括 AI 夥伴寫的）和它用同一個系統帳號，看得到。

### 設定

設在 `terminal` 服務。上限都是每個專案各自計算。

| 變數 | 預設 | 說明 |
|---|---|---|
| `AINA_TERMINAL_COMMANDS` | `4` | 同時跑的指令。shell 另外算，也是這個數字。 |
| `AINA_TERMINAL_PROCESSES` | `200` | 程序數。 |
| `AINA_TERMINAL_MEMORY_MB` | `2048` | 記憶體。每秒看一次，超過就停止用最多的指令。一秒內衝過頭的，由容器的 `mem_limit` 擋下。 |
| `AINA_TERMINAL_DISK_MB` | `10240` | 工作資料夾。放不下的檔案不會寫入；指令寫到超過還繼續變大，就停止這個專案的所有程式。 |
| `AINA_TERMINAL_MINUTES`、`AINA_TERMINAL_MAX_MINUTES` | `10`、`60` | 指令沒說時能跑多久，以及最多多久。 |
| `AINA_TERMINAL_IDLE_MINUTES` | `30` | 沒有指令也沒有人看多久，就停掉這個專案的所有程式。 |
| `AINA_TERMINAL_MIN_FREE_MB` | `1024` | 磁碟剩不到這麼多時停止所有指令，也不收檔案，留給資料庫。 |
| `AINA_DNS` | 空 | 和「瀏覽器」的同一個設定。用 Surge、Clash 這類工具的網路才需要。 |

### 在 Mac 上試用

開發機不用容器：`AINA_TERMINAL=macos bun run --cwd server start`。它用系統的 `sandbox-exec` 隔離，**比容器弱**：指令以你的帳號執行，沒有程序數上限，只適合自己試用。沒有設這個變數就不會開。

### 檢查

在主機上照順序做，每一步都附上應該看到的結果。

1. `docker compose --profile terminal ps`：`aina` 是 healthy，`terminal` 是 running。
2. `docker compose logs terminal`：有 `terminal program ready`。是 `not offered` 就代表隔離不成立，後面會寫是哪一項。
3. `docker compose exec terminal ls /data /var/run/docker.sock`：兩個都應該說找不到。
4. 在 Aina 建立「終端機」節點，開一個 shell，輸入 `id`：`uid` 是 20000 以上，不是 0。
5. 在 shell 裡執行 `ls /workspaces`、`echo x > /etc/x`、`curl --noproxy '*' -m 3 https://1.1.1.1`：三個都要失敗。
6. `curl -sS https://example.com`：回 403，「詳細資訊」的「被擋下的連線」出現 `example.com`。按允許後再跑一次就會成功。
7. `curl -x $http_proxy --noproxy '' http://169.254.169.254/`：說不能連到，就算把它加進允許的網站也一樣。
8. 建立第二個專案和它的終端機。在第一個專案跑 `python3 -m http.server 8000`，在第二個跑 `curl --noproxy '*' http://127.0.0.1:8000`：連不到。
9. `docker compose stop terminal`，再到主機 `ps -eo uid,args | awk '$1 >= 20000 && $1 < 30000'`：沒有東西。

## 用 HTTP 的風險

Aina 本身不提供 HTTPS。只用 HTTP 連線時，內容、登入連結和登入 cookie 在網路上都是明文，同一個網路上的人看得到。HTTP 下 cookie 也不能標成只走加密連線。所以 HTTP 只適合你信任的區網，或前面有 VPN、Tailscale 這類加密通道。

passkey 需要 HTTPS（`localhost` 例外），所以用 HTTP 連線時登入頁只提供帳號密碼。密碼在 HTTP 下同樣以明文經過網路，這是 HTTP 本身的限制，不是密碼登入造成的。

HTTP 下瀏覽器也不讓網頁讀剪貼簿，所以在試算表和瀏覽器的右鍵選單按「貼上」，可能貼不到別的程式複製的內容。請改用 Ctrl+V 或 ⌘V，複製不受影響。AI 夥伴寫的 APP 也用不到剪貼簿和 `crypto.randomUUID` 這類只給 HTTPS 的功能。

對外開放時，請放在有 HTTPS 的反向代理或隧道後面。

## 從原始碼執行和開發

開發環境、指令和專案規則見 [`CLAUDE.md`](CLAUDE.md)。規格在 [`docs/AINA-完整構想.md`](docs/AINA-完整構想.md)，和規格不同時以 [`docs/decisions/`](docs/decisions/) 為準。

## 圖示

頁面和專案的圖示來自 [Solar Icons](https://solar-icons.dev)，圖案由 [480 Design](https://www.figma.com/community/file/1166831539721848736) 設計，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授權，套件是 MIT 授權。Aina 只用其中的實心（Bold）樣式，並把座標四捨五入到小數第二位。

## 授權

Aina 以 [MIT](LICENSE) 授權。圖示和用到的套件依各自的授權。
