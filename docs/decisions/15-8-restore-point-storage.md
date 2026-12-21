# 還原點怎麼存

日期：2026-12-21

背景在 `02-underestimated-difficulties.md` 第 3 項。規格第 8.1 節用 `VACUUM INTO` 做還原點，每份都是完整複製，76 份就是 76 倍的資料庫。這份文件記錄實測結果和決定。

## 決定

還原點改用**依頁切塊去重加 zstd**（下文的 `chunk-zstd`）。做法是用 `bun:sqlite` 的 `serialize()` 取得資料庫的一致頁面影像，每 4096 bytes 一塊，用 SHA-256 當鍵存進 `snapshots/points.db`，新塊各自用 zstd 壓縮。每個還原點只記一份塊清單。

在 200 MB 的專案上連續建立 76 個還原點，`VACUUM INTO` 占 14.2 GiB 到 18.9 GiB。`chunk-zstd` 占 176 MiB 到 576 MiB，大約是資料庫本身的 0.9 到 1.8 倍。四項硬性要求都通過：倒回整個專案、把任一點打開成唯讀 SQLite、倒回後再倒回去、還原後 `integrity_check` 通過。在 351 MB 的資料庫上，建立一個還原點約 0.3 秒，取出約 0.65 秒，倒回約 1.5 秒。

規格第 8.1 節和第 8.2 節裡「用 `VACUUM INTO` 產生快照」的寫法要改。分身從還原點長出來時，用「取出成資料庫檔」那一步，不另外 `VACUUM INTO`。

## 量測環境

除非另外標示，數字都是**量到的**。

- 機器是 Apple Silicon Mac，18 核，APFS SSD。量測期間的 load average 在 3.8 到 4.5 之間，有其他程式在跑。Bun 1.4.4，系統 SQLite 3.54.0。
- 資料庫由 `project.ts` 依固定亂數種子產生。資料表有逐格儲存的試算表格子表（`_aina_cells`，20 張工作表約 118 萬格）、文件段落表（約 4.6 萬段繁中混英文）、`trigram` 分詞的 FTS5 全文索引、修改紀錄暫存表，以及 `bookings`、`expenses`、`contacts` 三張一般資料表。起始大小 196 MiB，WAL 模式，`page_size=4096`，`auto_vacuum=NONE`。
- 每次寫入都是一筆交易，交易裡同時更新節點版本號、寫一筆修改紀錄暫存，之後清掉暫存，模擬 `01-design-gaps.md` 定下的寫入方式。
- **輕度**一批：改 40 格、加 2 列格子、改 5 段文字、加 1 段、加 5 筆訂房、改 1 筆支出。
- **重度**一批：輕度的內容，再加匯入 1 萬筆訂房（一筆交易）、改掉一張工作表的一整欄（約 2950 格）、刪掉 3000 筆最舊的訂房、改寫一份文件的全部段落。76 批跑完後資料庫從 196 MiB 長到 328 MiB。
- 每批之後依序替每種方案建立一個還原點，順序每批輪替，避免快取和暖機只偏向一方。

## 結果

用 `bun summarize.ts` 從 `experiments/restore-points/results/*.json` 產生。單位是 MiB 和毫秒。建立時間是 76 次的中位數，括號是最小到最大值。取出時間是 6 次，倒回是 2 次（倒回和倒回去各一次）。「刪 20 點後」是刪掉最舊的 20 個還原點並跑完回收之後的占用。

| 工作量 | 方案 | 76 點總占用 | 建立 | 取出成可讀 SQLite | 倒回整個專案 | 刪 20 點後 | 回收耗時 |
|---|---|---|---|---|---|---|---|
| 輕度 | `VACUUM INTO` | 14574 | 378 (355–419) | 5 (3–7)* | 731 (686–731) | 10749 | 0 |
| 輕度 | 切塊去重 | 273 | 155 (136–933) | 126 (116–128) | 680 (653–680) | 259 | 90 |
| 輕度 | 切塊去重加 zstd | 176 | 152 (135–1520) | 371 (347–394) | 873 (869–873) | 167 | 83 |
| 重度 | `VACUUM INTO` | 19350 | 476 (354–637) | 5 (3–7)* | 1010 (982–1010) | 15167 | 0 |
| 重度 | 切塊去重 | 1072 | 261 (183–1113) | 211 (150–245) | 1357 (1048–1357) | 926 | 804 |
| 重度 | 切塊去重加 zstd | 576 | 284 (207–1542) | 678 (425–706) | 1435 (1328–1435) | 512 | 513 |

\* `VACUUM INTO` 的取出是用 `copyFileSync` 複製檔案，在 APFS 上它走 clonefile，幾乎不花時間。在不支援 reflink 的檔案系統上要真的複製，見下面的時間拆解。

儲存空間的數字是確定性的：資料由固定種子產生，第二次完整重跑（改了倒回的做法之後）得到的占用和第一次相差不到 1 MiB。建立時間的最大值都是第一個還原點，那時所有頁都是新塊。

**為什麼 `chunk-zstd` 是這個大小。** 總占用約等於「一份壓縮過的資料庫，加上每個還原點之間改到的頁」。第一個還原點占 144 MiB，`VACUUM INTO` 的完整複本是 191 MiB。之後輕度每點平均新增 136 塊，壓縮後 0.29 MiB。重度每點新增 2652 塊，壓縮後 5.3 MiB。`churn.ts` 逐頁比對一批重度修改前後的影像，改到的頁依所屬的表分：`bookings` 的 `checkin` 索引 930 頁、格子表 664 頁、`bookings` 本身 431 頁、FTS5 資料 307 頁、空閒頁 116 頁。最大的一塊是隨機日期的次要索引：一萬筆新訂房的日期散在整個索引裡，幾乎每個葉頁都被碰到。改一整欄只占第二。輕度一批只改到 130 頁左右，其中 80 頁在格子表。

**`chunk-raw` 比塊內容本身多約 10%。** 輕度跑完時 57585 塊共 236 MB，`points.db` 實際 270 MB。用 `dbstat` 看，差在塊表 B-tree 頁的空隙 23 MB、塊清單 7.7 MB、雜湊索引 2.7 MB。塊清單目前直接用 zstd 壓 uint32 陣列，每份約 130 KB，改存差值可以再縮小，沒做。

### 時間拆解（重度，351 MB 資料庫，7 輪交錯，`timing.ts`）

| 項目 | 中位數 ms | 範圍 |
|---|---|---|
| `serialize()` 取得頁面影像 | 80 | 60–88 |
| 逐頁 SHA-256 | 117 | 113–127 |
| 逐頁查雜湊索引 | 123 | 116–125 |
| `chunk-raw` 建立 | 307 | 275–340 |
| `chunk-zstd` 建立 | 324 | 295–366 |
| `chunk-raw` 取出 | 245 | 223–255 |
| `chunk-zstd` 取出 | 655 | 634–668 |
| `chunk-raw` 倒回 | 1066 | 1024–1143 |
| `chunk-zstd` 倒回 | 1481 | 1453–1586 |
| 一般複製 351 MB 加 fsync | 60 | 57–61 |
| `VACUUM INTO` | 561 | 545–637 |

建立的時間就是三段相加：取影像、算雜湊、查索引，都在單一核心上。SHA-256 跑到約 3 GB/s，和 ARM 硬體加速的速度相符。查索引可以先和上一個還原點同一頁的雜湊比對來省掉大部分，這是推估，沒實作。zstd 只壓新塊，所以建立只多 17 ms。取出時要解壓每一塊，所以多約 410 ms。倒回等於「先建一個倒回前的還原點，再取出目標點，再用 SQLite 的 backup 寫回 `data.db`」：307 加 245，剩下約 510 ms 是 backup 寫進 WAL 再 checkpoint 回主檔。

一般複製的 60 ms 是熱快取加 macOS 的 `fsync`（不保證寫到碟片），所以 6 GB/s 的速度不代表 Unraid 的硬碟。在 Unraid 上的數字 **INCONCLUSIVE**。

## 正確性

- `restore-points.test.ts`（`bun test`）在小資料庫上對三種方案各建 12 個還原點，挑 5 個取出，逐表比對每一列的雜湊，跑 `PRAGMA integrity_check` 和 FTS5 的 `integrity-check`。再測倒回、在倒回後加一批修改、再倒回去，結果要和倒回前一致。最後刪掉一半還原點並回收，剩下的點仍要能取出且內容不變。約 4 秒跑完。
- `bench.ts` 在完整大小上對每個方案挑 6 個還原點（第 1、11、38、48、61、76 個），和建立當下記下的逐表雜湊比對，並跑兩種 integrity check。也做了倒回和倒回去。上表 12 組全部通過。

## 當機安全

`crash.ts` 讓子程序反覆執行「修改、建立還原點、每 4 次倒回一次、每 5 次刪舊點並回收」，在 0.4 到 1.6 秒之間隨機 `SIGKILL`。每次殺掉後檢查：`data.db` 通過 integrity check，列得出來的每個還原點都能取出、通過 integrity check，內容和建立前記下的摘要一致。

| 方案 | 次數 | 殺在建立中 | 殺在倒回中 | 檢查的還原點 | 有摘要可比對 | 問題 |
|---|---|---|---|---|---|---|
| 切塊去重 | 40 | 14 | 11 | 288 | 221 | 0 |
| 切塊去重加 zstd | 40 | 11 | 12 | 269 | 200 | 0 |
| `VACUUM INTO` | 40 | 20 | 10 | 258 | 202 | 0 |

切塊方案把一個還原點的所有新塊和塊清單寫在 `points.db` 的同一筆交易裡，交易沒提交就看不到，所以不會有一半的還原點。`VACUUM INTO` 方案要先寫到 `.tmp`、fsync，再改名，否則中途當掉會留下一個讀得到但不完整的檔案。回收這一步沒有被殺到過（0 次），因為小資料庫上它只要幾十毫秒。它也是單一交易，但這一點沒被當機測試驗到。

殺掉的是 Bun 程序。倒回中途被殺時，負責 backup 的 `sqlite3` 子程序不會跟著死，可能繼續跑完，所以「backup 本身中途斷掉」沒有直接驗到。backup 寫回是一筆 SQLite 交易，依 SQLite 的設計中途斷掉會整筆回滾，這是推論。

這是 `SIGKILL`，不是斷電。斷電時要靠 `synchronous=FULL` 和硬碟本身誠實回報 fsync，這部分沒驗。

## 其他方案

**WAL 增量（類似 Litestream）不做。** 它存的是每次提交寫出的頁框，同一頁在兩個還原點之間被改幾次就存幾份。實測兩個還原點之間的 WAL 頁框數，輕度是切塊方案新塊數的 2.64 倍，重度是 1.30 倍。所以它在空間上只會比切塊方案大，取出時還要從基底一路重播，越舊的點越慢。它唯一的好處是能倒回任意一次提交，但規格只要求每小時的點。

**檔案系統 reflink 不採用。** 在獨立的 APFS 磁碟映像上測：每次 checkpoint 後 clonefile 一份 `data.db`。建立只要 0.3 ms，取出 30 到 110 ms。但 76 點跑完，輕度多用了 149 MiB、重度多用了 1763 MiB，加上原始檔分別約 343 MiB 和 1960 MiB，都比 `chunk-raw` 大。原因推估是 APFS 的寫時複製以 16 KB 為單位（單頁寫入實測多用 16 KB），比 SQLite 的 4 KB 頁大。它也依賴檔案系統：XFS 要格式化時開 reflink，Unraid 常用的 ZFS 預設不開 block cloning。在 XFS、btrfs 上的數字 **INCONCLUSIVE**。

**每塊一個檔案不採用。** 把 50600 塊 4 KB 各寫成一個檔案要 4.2 秒，全部讀回要 1.0 秒。存進 SQLite 的同樣資料，建立第一個點約 1 秒，取出 0.12 秒。

## 頁大小、`auto_vacuum` 和 checkpoint 的影響

重度工作量，76 點總占用（MiB）：

| 設定 | `chunk-raw` | `chunk-zstd` |
|---|---|---|
| `page_size=4096`，`auto_vacuum=NONE` | 1072 | 576 |
| `page_size=4096`，`auto_vacuum=FULL` | 1056 | 560 |
| `page_size=4096`，`auto_vacuum=INCREMENTAL` | 1088 | 576 |
| `page_size=8192` | 1328 | 608 |
| `page_size=16384` | 1792 | 656 |

- **頁大小維持 4096。** 頁越大，改一格就要存越大的塊。壓縮後差距較小，但仍然是 4096 最省。
- **`auto_vacuum` 在這個工作量下沒有明顯影響**，差距在 3% 以內。工作量裡的刪除都是刪最舊的連續列，沒測零散刪除大量資料的情況。
- **checkpoint 時機不影響去重。** `serialize()` 經過 SQLite 的 pager 讀頁，讀到的是交易一致的邏輯頁面，不管 WAL 裡還有多少頁框沒寫回。這是依 SQLite 的行為推論的，每個還原點都通過內容比對，但沒有另外跑「不 checkpoint」的對照組。
- **`VACUUM` 會讓去重歸零一次。** 量測裡 `VACUUM INTO` 方案的倒回把重排過的頁面寫回了 `data.db`，之後切塊方案的下一個還原點有 44643 頁是新塊，占全部 81928 頁的 54%。所以平台不能對 `data.db` 跑 `VACUUM`，倒回時也要用切塊方案自己取出的影像，頁面位置才會原封不動。

## 介面草稿

呼叫端只看得到這個介面。第一版就用 `chunk-zstd`，以後要換成別的存法，只要換掉實作。

```ts
type RestorePointId = number & { readonly __brand: "RestorePointId" };

type RestorePointKind = "auto" | "manual" | "before-schema-change" | "before-deploy" | "before-rollback";

type RestorePointInfo = {
  id: RestorePointId;
  createdAt: number;
  kind: RestorePointKind;
  label: string;
  gitCommit: string;
  files: string[];          // blobs/ 裡的內容雜湊
};

interface RestorePoints {
  create(input: { kind: RestorePointKind; label: string; gitCommit: string; files: string[] }): RestorePointId;
  list(): RestorePointInfo[];
  open(id: RestorePointId): { db: Database; close(): void };
  rollback(id: RestorePointId): { undo: RestorePointId };
  remove(id: RestorePointId): void;
  collect(): { reclaimedBytes: number };
}
```

- `create` 在一筆 `points.db` 交易裡寫入新塊和清單。失敗或當機時什麼都不留下。
- `open` 把還原點取出成暫存目錄裡的獨立 SQLite 檔，以唯讀模式開啟，`close` 時刪掉。單一節點的還原由呼叫端 `ATTACH` 這個檔，把那個節點的列複製回 `data.db`，再照一般寫入規則把版本號往前推。
- `rollback` 先建一個 `before-rollback` 點，再把目標點取出到 `data.db.restore`，然後在另一個程序裡用 SQLite 的 backup API 把它寫回 `data.db`（目前用 `sqlite3 data.db ".restore data.db.restore"`）。平台持有的連線不用關，寫回是一筆普通的寫入交易，提交後連線就看到倒回後的內容。回傳的 `undo` 就是倒回去用的點。節點版本號只往前、暫停 cron 和 webhook，由呼叫端在寫回前後處理。
- `remove` 只刪清單，不碰塊。空間由 `collect` 回收。
- 保留規則（兩天內每小時、之後每天、30 天後刪除、手動的永久保留）放在呼叫端，它決定要 `remove` 哪些點。

### 為什麼倒回不用換檔

第一版的倒回是關掉連線、刪掉 `-wal` 和 `-shm`、再把取出的檔案改名成 `data.db`。實驗中發現 `bun:sqlite` 的 `close()` 在還有沒 finalize 的 prepared statement 時不會真的關閉連線，用 `lsof` 看檔案仍開著。macOS 的系統 SQLite 還會在關閉後保留 `-wal` 檔。量測工具裡真的撞到一次：前一份資料庫留下的 `-wal` 被套到新複製進來的檔案上，SQLite 回報 `database disk image is malformed`。另外，舊連線晚一點才真的關閉時，可能會對換上來的新檔案做 checkpoint 或刪掉它的 WAL，這一點是推論，沒有重現。

改用 backup API 寫回之後，平台不需要保證所有 statement 都關掉。backup 逐頁複製，頁面位置不變，所以倒回後下一個還原點只多 1 塊（第 1 頁的檔頭計數器）。這一點寫進了 `restore-points.test.ts`。backup 要在另一個程序裡跑。`bun:sqlite` 沒有開放 backup API，而在同一個程序裡用 FFI 載入第二份 SQLite，依 SQLite 文件會讓兩份的 POSIX 檔案鎖互相干擾。代價是容器裡要裝 `sqlite3` 命令列工具，而且寫回時 WAL 會暫時長到和資料庫一樣大。

## 回收和 `blobs/`

**回收用標記清除，不用參照計數。** `collect` 在一筆交易裡讀出所有還在的還原點清單，把用到的塊標起來，刪掉其他塊，再跑 `PRAGMA incremental_vacuum` 把空出來的頁還給檔案系統。量到的成本：重度刪 20 點後回收要 0.5 到 0.75 秒，收回 64 到 146 MiB。參照計數要在每次建立和刪除時更新上萬列，當機時還要對帳。標記清除每次都從頭算，重跑幾次結果都一樣。

**`blobs/` 可以共用回收的流程，不共用存放的位置。** 兩邊都依 SHA-256 存放，都是「沒有任何根指向就能刪」。共用的做法是 `collect` 一次標記兩種東西：每個還原點的塊清單標記塊，每個還原點的 `files` 加上現在的檔案清單標記 blob。刪一個還原點時，只有它用到的頁和檔案會一起被收走。存放位置要分開：blob 是大檔，適合一個檔案一個雜湊；塊是 4 KB 小片，放在 SQLite 裡比一塊一個檔快 8 倍（見上面的「每塊一個檔案」）。

## 風險和沒驗到的部分

- **記憶體。** `serialize()` 和取出都把整個資料庫放進記憶體，351 MB 的資料庫就要 351 MB 以上。資料庫長到數 GB 時要改成逐頁讀。Bun 在 Linux 上內建的 SQLite 是否有 `sqlite_dbpage` 可以逐頁讀，**INCONCLUSIVE**，macOS 的系統 SQLite 沒有。
- **只在 macOS APFS 上量。** Unraid 上的速度和空間占用都 **INCONCLUSIVE**。空間數字主要取決於改了幾頁，應該差不多。時間數字不能直接搬過去。
- **每日點之間的修改量被低估。** 76 個還原點之間都只隔一批修改，但真實情況下，兩天後每天一個點，點與點之間隔了 24 小時的修改。輕度每小時一批時，一天最多約 24 × 136 頁，壓縮後約 7 MiB，28 天最多多出約 200 MiB。這是推估的上限。
- **合成資料的壓縮率。** 文字由固定字表依 Zipf 分布隨機產生，真實的繁中文件、試算表的壓縮率可能不同。zstd 省下的比例（量到 35% 到 46%）在真實資料上 **INCONCLUSIVE**。
- **徹底清除會變複雜。** 一段誤貼的密碼可能出現在很多還原點共用的塊裡，也可能留在 SQLite 的空閒頁裡。清除時要逐一取出受影響的還原點、刪掉內容並把空閒頁清零（`PRAGMA secure_delete`）、重新切塊，再回收舊塊。這條路沒實作也沒量。
- **斷電沒驗**，只驗了 `SIGKILL`。
- **並行沒驗。** 量測只有一個程序、一條連線。倒回時 backup 要拿到 `data.db` 的寫鎖，若有長交易，它會等到 `.timeout` 的 10 秒後失敗。倒回期間其他程序同時寫入的情況沒測。`01-design-gaps.md` 讓 `runner` 碰不到 `data.db`，所以寫入者只有平台自己。

## 重跑

在 `experiments/restore-points/` 下：

- `bun test`：小資料庫上的正確性測試。
- `./run-main.sh`：輕度和重度的主要量測，三種方案，約 15 分鐘，暫存區要有約 40 GB 空間給 `VACUUM INTO` 的複本。
- `./run-variants.sh`：reflink（需要先掛好 `/Volumes/aina-rp` 這個 APFS 映像）和頁大小、`auto_vacuum` 的變化。
- `bun crash.ts parent raw x 40`（`raw`、`zstd`、`full` 三種）：當機測試。
- `bun timing.ts <重度量測的 run 目錄>`：時間拆解。
- `bun summarize.ts`：產生上面的結果表。

## 併入時的補充（主線）

儲存格式照這份文件：依頁切塊去重加 zstd，存在 `snapshots/points.db`。**倒回的換檔方式不照這份文件**，維持底座現有的做法：把還原點取出成暫存檔，寫好倒回紀錄，關掉連線，再用改名換上去。

理由：

- 改名是原子的，當機只會停在換之前或換之後，底座對這兩個點都有強制終止的測試。用 `sqlite3 .restore` 直接覆寫使用中的 `data.db` 不是原子的，中途斷掉會留下一半舊一半新的檔案，而這份文件自己把這個情況列為沒驗到。
- 這份文件擔心的「`close()` 沒有真的關閉連線」在底座上沒有重現。在底座上連續倒回 25 次，每次之後用 `lsof` 數這個程序開著的 `data.db` 相關檔案，一直是 4 個，沒有增加，最後 `integrity_check` 通過，節點數也都正確。底座的連線包裝在 `store/sqlite.ts`，和實驗的量測工具不是同一份程式。
- 不用在容器裡多裝 `sqlite3`。

換引擎時要一起處理的：

- 底座每次倒回會在 `incoming/` 留下暫存檔的 `-wal` 和 `-shm`（25 次倒回留下 50 個小檔）。換引擎時改成取出的檔案不進 WAL 模式，或換檔後清掉。
- 平台不對 `data.db` 跑 `VACUUM`，寫進 `CLAUDE.md` 的「不能做的事」。
- 加一個測試：倒回很多次之後，程序開著的檔案數不增加。上面那個檢查目前只是一次性的腳本。

排程：可玩版之後、M1 驗收之前。在那之前底座用完整複製，功能正確，只是占空間。
