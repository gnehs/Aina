# Aina

Aina 是自架的工作區，讓人和多個 AI Agent 在同一個地方做事。資料全部放在你自己的機器上，一個容器、一個資料夾。

## 目前的狀態

Aina 還在早期開發。現在能用的有這些：

- 建立第一個管理員，用一次性連結登入，並在「裝置」裡查看和登出其他登入。
- 建立、退休和復職專案。每個人有一個預設的「筆記」專案。
- 在專案裡建立文件、試算表、資料庫節點，改名、搬移、換圖示、刪除和還原刪除。
- 每一次修改都有紀錄，可以復原。
- 資料時光機：建立還原點、查看還原點當時的樹、倒回。
- 用標題搜尋節點。
- 網頁介面，以及同一個連接埠上的 API 和 MCP 端點（`/mcp`）。

還沒做的有這些：

- 文件、試算表、資料庫的編輯器。節點可以建立，但打開是空的。
- OIDC 登入。帳號密碼、passkey、邀請和重設連結已經可以用，管理員在帳號選單的「管理」邀請人和管理帳號。
- 建立 Agent token 的介面。
- 加密主金鑰。伺服器還不會產生 `master.key`，也還沒有存放密鑰的功能。
- 檔案庫、runner（執行 app 和指令）、瀏覽器、排程。
- 內建 HTTPS。要加密連線請放在反向代理或 VPN 後面。

## 用 Docker 啟動

需要 Docker 和 Docker Compose。

1. 取得原始碼，在 repo 根目錄啟動：

   ```sh
   git clone <這個 repo 的網址> aina
   cd aina
   AINA_ORIGIN=http://192.168.1.10:3000 docker compose up -d --build
   ```

   把 `192.168.1.10:3000` 換成你在瀏覽器打開 Aina 的位址。第一次建置要幾分鐘。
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

## 設定

| 變數 | 預設 | 說明 |
|---|---|---|
| `AINA_ORIGIN` | 空 | 你在瀏覽器輸入的位址，例如 `http://192.168.1.10:3000` 或 `https://aina.example.com`。紀錄和 `login-link` 印出的連結用它的第一個值。網頁寫入只接受這些來源，用逗號分隔可以列多個。沒設時，連結會寫成 `http://localhost:<容器內的連接埠>`，從別台機器打不開。 |
| `PORT` | `3000` | 容器內的連接埠。要換對外的連接埠，改 `ports` 的左邊那個數字，不要改這個。 |
| `AINA_DATA` | `/data` | 資料夾位置。映像已經設好，不用動。 |
| `PUID`、`PGID` | `1000` | `/data` 裡檔案的擁有者。Unraid 通常設 `99` 和 `100`。不可以是 `0`。 |

容器啟動時是 root，只做一件事：讓 `/data` 屬於 `PUID:PGID`，然後切換成那個使用者執行伺服器。伺服器本身不用 root 執行。

你也可以改用 Compose 的 `user: "99:100"`（或 `docker run --user 99:100`）。這時容器不會幫你改 `/data` 的擁有者，所以那個資料夾必須已經能被這個使用者寫入，否則伺服器啟動時會因為打不開資料庫而結束。

### 放在反向代理後面

把 `AINA_ORIGIN` 設成使用者實際輸入的 HTTPS 位址，例如 `https://aina.example.com`。反向代理要原樣轉送 `Host` 標頭，並送出 `X-Forwarded-Proto: https`，Aina 才會把登入 cookie 標成只走加密連線。`compose.yaml` 裡有註解的範例。

### Unraid 和 NAS

- 把 `/data` 掛到 cache 或 pool 的直接路徑，例如 `/mnt/cache/appdata/aina`，不要放在 `/mnt/user`。SQLite 在 `/mnt/user` 的 FUSE 檔案系統上可能遇到檔案鎖定問題。
- 在 Unraid 把 `PUID` 設 `99`，`PGID` 設 `100`。
- 資料夾要放在本機磁碟。網路磁碟（NFS、SMB）上的 SQLite 不可靠。

## 資料在哪裡

整個 `/data` 是唯一的資料卷。

| 路徑 | 內容 |
|---|---|
| `aina.db` | 帳號、登入、token、專案清單和權限 |
| `projects/<專案編號>/data.db` | 專案的樹和內容 |
| `projects/<專案編號>/log.db` | 專案的修改紀錄 |
| `projects/<專案編號>/snapshots/` | 資料時光機的還原點 |
| `projects/<專案編號>/blobs/` | 檔案本體。目前還沒有功能使用它 |
| `pre-migration/` | 升級前自動複製的資料庫，見下面的「升級」 |
| `*.db-wal`、`*.db-shm` | SQLite 的暫存檔，伺服器執行中會出現。它們和 `.db` 是一組，不要單獨刪除或複製 |

`workspaces/` 還沒用到，等 runner 做好才會出現。

## 備份

Aina 不做備份功能，沒有 `aina backup` 指令。備份靠你自己，或靠 RAID 之類的底層做法。有三件事要知道：

- **要先停止容器再複製。** 伺服器執行時，資料庫的一部分內容還在 `-wal` 暫存檔裡，其他程式複製出來的 `.db` 和 `-wal` 可能不是同一個時間點，還原後資料庫會壞掉。停止容器時伺服器會正常關閉資料庫，這時複製才一致。
- **還原點和原始資料在同一顆硬碟。** 硬碟壞了，兩者一起沒有。還原點不是備份，要把 `/data` 複製到別顆硬碟或別台機器。
- **主金鑰。** 還沒有實作，現在 `/data` 裡沒有 `master.key`。設計是預設放在 `/data/master.key`，可以用 `AINA_MASTER_KEY_FILE` 改到別處。放在 `/data` 裡，複製一次就是完整備份，代價是拿到備份的人也拿到金鑰。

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

## 用 HTTP 的風險

Aina 本身不提供 HTTPS。只用 HTTP 連線時，內容、登入連結和登入 cookie 在網路上都是明文，同一個網路上的人看得到。HTTP 下 cookie 也不能標成只走加密連線。所以 HTTP 只適合你信任的區網，或前面有 VPN、Tailscale 這類加密通道。

現在只有一次性連結登入，所以每個新瀏覽器都要在主機上執行 `login-link`。帳號密碼登入已經決定要做但還沒做，目的是讓只有 HTTP 的人也能日常登入。做好之後，HTTP 的明文風險仍然在，因為那是 HTTP 本身的限制。

對外開放時，請放在有 HTTPS 的反向代理或隧道後面。

## 從原始碼執行和開發

開發環境、指令和專案規則見 [`CLAUDE.md`](CLAUDE.md)。規格在 [`docs/AINA-完整構想.md`](docs/AINA-完整構想.md)，和規格不同時以 [`docs/decisions/`](docs/decisions/) 為準。
