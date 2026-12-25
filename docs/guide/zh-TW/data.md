[English](../data.md) · 繁體中文 · [日本語](../ja/data.md) · [简体中文](../zh-CN/data.md)

# 資料和備份

## 資料在哪裡

整個 `/data` 是唯一的資料卷。

要看自己的每個專案占了多少磁碟、占在哪裡，打開「設定」的「儲存空間」。管理員另外看得到其他人專案的大小（看不到內容）和磁碟剩餘空間。那裡不能刪東西。

| 路徑 | 內容 |
|---|---|
| `aina.db` | 帳號、頭貼、登入、token、專案清單和權限，還有自動化（包括 webhook 收到的內容和對方的回應，最多留 30 天）和加密過的密碼管理器欄位 |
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
| `workspaces/<專案編號>/` | 專案在終端機裡的工作資料夾。擁有者是那個專案自己的系統使用者（編號 20000 到 39999），不要改。不在還原點裡。封存專案後會留著，刪除專案時才一起刪。終端機沒開時先留著，開了會補刪 |
| `pre-migration/` | 升級前自動複製的資料庫，見[升級](install.md#升級) |
| `*.db-wal`、`*.db-shm` | SQLite 的暫存檔，只在伺服器執行中出現。正常關閉時伺服器把內容寫回 `.db` 並刪掉它們。它們和 `.db` 是一組，不要單獨刪除 |

擁有者可以在專案設定的「一般」按「刪除專案…」刪除已封存的專案。上面每個資料夾裡屬於它的東西都會刪掉，連同它的自動化、密碼管理器和還原點，救不回來。升級前複製的 `aina.db`（最近 3 份）和你自己做的備份不會動。

### 主金鑰

Aina 替你保管的帳號密碼、金鑰和其他機密會先用主金鑰加密，再存進 `aina.db`。主金鑰在 `/data/master.key`，第一次啟動自動產生，只有執行伺服器的使用者能讀。

- **弄丟就解不開。** 帳號和專案內容不受影響，但存起來的密碼、金鑰和其他機密都要重新填。伺服器會照常啟動，並在紀錄列出要重填的設定。
- **不小心刪掉時，先停止伺服器，把備份的 `master.key` 放回去再啟動。** 找不到檔案時伺服器會產生一把新的，之後填的內容就用新的加密。
- **拿到整份 `/data` 備份的人也拿到主金鑰。** 不要這樣的話，用 `AINA_MASTER_KEY_FILE` 或 `AINA_MASTER_KEY` 從別處提供，並自己留一份。請在第一次啟動前設好；已經在用的話，把 `master.key` 的內容原樣搬過去。
- 主金鑰擋的是只拿到 `aina.db` 的人。能讀整個 `/data` 的人，它擋不住。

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

4. 在 [`compose.override.yaml`](install.md#自己的修改放在-composeoverrideyaml) 讓 `aina` 的 `/data`（和 `browser`、`terminal` 的兩個資料夾）指向這個卷或資料夾，再 `docker compose up -d`。擁有者不對時，容器啟動會依 `PUID` 和 `PGID` 自動修正，專案的工作資料夾由終端機修正。
5. 用 `login-link` 登入，確認專案都在。
