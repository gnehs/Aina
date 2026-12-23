# 安裝和設定

## 用 Docker 啟動

需要 Docker 和 Docker Compose。

1. 取得原始碼，在 repo 根目錄啟動：

   ```sh
   git clone https://github.com/gnehs/Aina.git aina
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
| `AINA_MASTER_KEY_FILE` | 空 | 主金鑰放在別的檔案時填它的路徑，例如 Docker secret。沒設時用 `/data/master.key`，第一次啟動自動產生。見[主金鑰](data.md#主金鑰)。 |
| `AINA_MASTER_KEY` | 空 | 直接給主金鑰的內容：64 個十六進位字元或 base64。設了就不看檔案。 |
| `AINA_MAX_FILE_MB` | `2048` | 單一檔案的上限，單位 MB。前面有反向代理時，代理的請求大小上限也要夠：網頁一次送 8 MB，AI 夥伴用一次性網址時整個檔案一次送完。 |
| `AINA_MAX_PROJECT_FILES_MB` | `51200` | 一個專案所有檔案的總量上限，單位 MB。算的是磁碟上實際的大小，包括舊版本和已刪除的檔案，內容相同的只算一次。 |
| `AINA_OIDC_ISSUER` | 空 | 身分服務的網址，例如 `https://id.example.com`。設了才有 SSO，步驟見[用 Pocket ID 登入](accounts.md#用-pocket-id-登入sso-和-scim)。 |
| `AINA_OIDC_CLIENT_ID` | 空 | 身分服務給 Aina 的 client ID。設了 `AINA_OIDC_ISSUER` 就一定要設。 |
| `AINA_OIDC_CLIENT_SECRET` | 空 | client secret。也可以用 `AINA_OIDC_CLIENT_SECRET_FILE` 指向一個檔案，例如 Docker secret。public client 不用設。 |
| `AINA_OIDC_NAME` | `SSO` | 按鈕上的名稱，例如 `Pocket ID`。 |
| `AINA_OIDC_GROUP` | 空 | 這個群組的人第一次登入就建立帳號，之後每次用 SSO 登入也要還在群組裡。沒設時要有邀請，或在 SCIM 名冊裡。 |
| `AINA_OIDC_ADMIN_GROUP` | 空 | 這個群組的人是管理員，每次用 SSO 登入時更新。沒設時 SSO 不改管理員身分。 |
| `AINA_BROWSER` | 空 | 設成 `off` 就完全不提供瀏覽器。其他設定見[瀏覽器](browser.md#設定)。 |
| `PUID`、`PGID` | `1000` | `/data` 裡檔案的擁有者。Unraid 通常設 `99` 和 `100`。不可以是 `0`。 |

容器啟動時是 root，只做一件事：讓 `/data` 屬於 `PUID:PGID`，然後切換成那個使用者執行伺服器。伺服器本身不用 root 執行。

你也可以改用 Compose 的 `user: "99:100"`（或 `docker run --user 99:100`）。這時容器不會幫你改 `/data` 的擁有者，所以那個資料夾必須已經能被這個使用者寫入，否則伺服器啟動時會因為打不開資料庫而結束。

### 放在反向代理後面

把 `AINA_ORIGIN` 設成使用者實際輸入的 HTTPS 位址，例如 `https://aina.example.com`。反向代理要原樣轉送 `Host` 標頭：Aina 用它判斷請求是不是打到你設定的網址，`Host` 不在 `AINA_ORIGIN` 裡就回 403。Aina 不讀 `X-Forwarded-Host`，設了 `AINA_TRUSTED_PROXIES` 也一樣。Caddy 和 Traefik 預設就原樣轉送；nginx 要加 `proxy_set_header Host $host;`。登入 cookie 是否標成只走加密連線，看的是瀏覽器自己用的網址，不用另外送 `X-Forwarded-Proto`。

再設 `AINA_TRUSTED_PROXIES` 告訴 Aina 前面有誰，它才會從 `X-Forwarded-For` 取得使用者的位址：

- 只有一層代理（Caddy、nginx、Traefik 直接接到 Aina）：設 `1`。
- 代理的位址固定：列出來，例如 `172.18.0.0/16` 或 `10.0.0.2,10.0.0.3`。Aina 從右往左跳過這些位址，取第一個不在清單裡的。

代理必須自己覆寫或附加 `X-Forwarded-For`，不能原樣轉送使用者送來的值，否則使用者可以假造位址。

沒設 `AINA_TRUSTED_PROXIES` 卻收到代理標頭時，Aina 在紀錄印一次警告，並把位址當作不知道：裝置清單不顯示位址，登入次數只以帳號和瀏覽器計，不以位址計。這時「一個位址對很多帳號猜密碼」的限制不會生效，其他保護照常。AI 夥伴的連接申請也分不出來源，全部共用一個額度，有人大量申請時別人會被擋住。用檢視連結或 APP 公開連結進來的訪客也共用一個額度，一個人就能讓其他訪客都要等。

`compose.yaml` 裡有註解的範例。

### APP 的網址

AI 夥伴寫的 APP 就在 `AINA_ORIGIN` 底下的 `/app/<名稱>/`，不用另外設定網域、DNS 或憑證。反向代理要把 `/app/` 原樣轉送，也不要改掉 `Content-Security-Policy` 和 `Connection-Allowlist` 這兩個回應標頭：APP 靠它們和你的登入隔開。

反向代理也要能轉送 WebSocket。Aina 的終端機和瀏覽器即時畫面、APP 開發中的即時更新都用它。Caddy 和 Traefik 預設就可以，nginx 要加 `proxy_http_version 1.1;`、`proxy_set_header Upgrade $http_upgrade;` 和 `proxy_set_header Connection "upgrade";`。沒有轉送時，開發中的 APP 打得開，但存檔後要自己重新整理。

請用新版的瀏覽器：Chrome、Edge，或 Safari 16.4 以上。其他瀏覽器沒有測試過。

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

不需要 `privileged`，也不需要多給任何權限。做法和限制在[決定 33](../decisions/33-confined-children.md)。

## 升級

升級是重新建置映像再啟動：

```sh
git pull
docker compose up -d --build
```

啟動時，如果有還沒套用的資料庫升級（migration），伺服器先用 `VACUUM INTO` 把要改的資料庫複製一份，再套用。複本放在 `/data/pre-migration/<時間>-<名稱>/`，名稱是 `aina`，或 `<專案編號>-data`、`<專案編號>-log`。每個資料庫保留最近 3 份。複製失敗時不升級，伺服器直接停下來報錯。伺服器也會拒絕啟動，如果資料庫裡有這個版本不認得的升級，或已套用的升級檔被改過。

要退回舊版，停止容器，把 `pre-migration/` 裡對應的 `.db` 複製回原位置（先刪掉原位置的 `-wal` 和 `-shm`），再用舊版映像啟動。

## 用 HTTP 的風險

Aina 本身不提供 HTTPS。只用 HTTP 連線時，內容、登入連結和登入 cookie 在網路上都是明文，同一個網路上的人看得到。HTTP 下 cookie 也不能標成只走加密連線。所以 HTTP 只適合你信任的區網，或前面有 VPN、Tailscale 這類加密通道。

passkey 需要 HTTPS（`localhost` 例外），所以用 HTTP 連線時登入頁只提供帳號密碼。密碼在 HTTP 下同樣以明文經過網路，這是 HTTP 本身的限制，不是密碼登入造成的。

HTTP 下瀏覽器也不讓網頁讀剪貼簿，所以在試算表和瀏覽器的右鍵選單按「貼上」，可能貼不到別的程式複製的內容。請改用 Ctrl+V 或 ⌘V，複製不受影響。AI 夥伴寫的 APP 也用不到剪貼簿和 `crypto.randomUUID` 這類只給 HTTPS 的功能。

對外開放時，請放在有 HTTPS 的反向代理或隧道後面。
