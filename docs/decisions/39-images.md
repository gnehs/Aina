# 發佈映像，更新只下載有變的層（2026-12-23）

以前只能在機器上從原始碼建置。每次重建，系統套件、Chromium 和依賴可能全部變成新的層。

## 決定

**GitHub Actions 把映像推到 `ghcr.io/gnehs/`，NAS 用 `docker compose pull && docker compose up -d` 更新。** 套件是私有的。要不要公開由 repo 的擁有者決定；公開的話 NAS 不用登入，任何人也都拉得到映像和裡面的程式碼。

**內容沒變的層，從零重建也要是同一個 digest，不靠快取。** 做法：

| 做法 | 擋掉什麼 |
|---|---|
| 基礎映像鎖 digest | 上游重推同一個標籤 |
| Debian 套件從 `snapshot.debian.org` 的固定時間點裝 | 不同天建置裝到不同版本 |
| 固定的 `SOURCE_DATE_EPOCH` 加 `rewrite-timestamp=true` | 檔案時間 |
| 裝完刪掉紀錄、快取和 `machine-id` | 每次都不同的內容 |
| CI 的 BuildKit 鎖版本 | 同樣的檔案壓成不同的位元組 |

`SOURCE_DATE_EPOCH` 是寫死的常數，不跟著 commit 或套件日期走。跟著走的話，沒有變的套件也會因為時間不同變成新的層。

**層從少變的排到常變的。** 基礎映像、中文字型（`browser` 和 `terminal` 共用同一層）、Chromium 或終端機工具、很少動的大套件（univer、lucide、exceljs、docx、esbuild-wasm）、其他依賴、程式、網頁裡沒有引用其他檔案的檔案、網頁的其他部分。`browser` 的程式永遠是最後一層。

**套件的安全更新有明確的時機。** `deploy/refresh-base.sh` 把基礎映像的 digest、Debian 的時間點和 Alpine 的日期移到今天。`base-age` workflow 在超過 14 天沒做時失敗。

取捨：

- 不自動更新。沒有人跑那支指令，Chromium 的漏洞就一直在。自動更新要給 workflow 寫入 repo 的權限，這裡不給。
- `snapshot.debian.org` 比一般鏡像慢，偶爾限速，建置會重試 5 次。它掛掉時，沒有快取的建置會失敗。
- Alpine 沒有這種封存。`aina` 映像裡 `git` 和 `su-exec` 那一層，快取清掉後重建時會拿當時的版本，Alpine 中間有更新就是新的層。那一層只有幾 MB。
- 「大套件」和「沒有引用其他檔案的網頁檔」只影響下載量。猜錯時檔案照樣進映像。

**compose 要的檔案放在 `aina-deploy` 映像裡。** repo 是私有的，NAS 上不用放原始碼，也不用另一組下載憑證。它是獨立的映像，改 `compose.yaml` 不會動到其他映像。

**CI。** `check`（typecheck、lint、測試）過了才建置。只有 `publish` 的建置和標籤兩個 job 有 `packages: write`，PR 只跑 `check`，沒有寫入權限。第三方 action 鎖完整的 commit SHA。標籤最後才加，取消到一半不會讓 `main` 指向一半新一半舊的映像。

## 更新要下載多少

MB，壓縮後，2026-12-23 在 arm64 上量的。amd64 沒量。量的是 `03e524eb` 的原始碼；之後併進來的功能會讓各層大一些（例如圖示檔移進了 `ui/src`），沒有重量。「之前」是改之前的 `Dockerfile` 配同樣的原始碼。重跑的指令寫在 `server/src/testing/image-updates.ts`。

| 改了什麼 | `aina` 之前 | 之後 | `browser` 之前 | 之後 | `terminal` 之前 | 之後 | `single` 之前 | 之後 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 第一次安裝 | 136.9 | 140.5 | 453.5 | 466.9 | 420.4 | 433.9 | 557.0 | 570.2 |
| 只改 `server/` | 16.7 | 1.2 | 0 | 0 | 0 | 0 | 16.7 | 1.2 |
| 只改 `web/` | 15.4 | 7.8 | 0 | 0 | 0 | 0 | 15.4 | 7.8 |
| 改瀏覽器程式 | 16.7 | 1.2 | 0.18 | 0.18 | 0 | 0 | 103.7 | 1.2 |
| 改 `sdk/src` | 15.5 | 0.01 | 0 | 0 | 34.7 | 0.01 | 15.5 | 0.01 |
| 改 `ui/src` | 15.5 | 7.8 | 0 | 0 | 34.7 | 0.03 | 15.5 | 7.8 |
| 加一個網頁依賴 | 15.4 | 7.8 | 0 | 0 | 34.7 | 0 | 15.4 | 7.8 |
| 加一個伺服器依賴 | 72.3 | 26.5 | 0 | 0 | 34.7 | 0 | 72.3 | 26.5 |
| 什麼都沒改，清掉快取重建 | 78.8 | 0 | 368.3 | 0 | 335.2 | 0 | 471.8 | 0 |

`browser-gpu` 只有 amd64，沒有量，清快取重建是否同一個 digest 也沒試。第一次安裝多 4 到 14 MB，是把系統套件升級到最新。

還沒解決的：

- 改 `web/` 或 `ui/` 會重抓引用關係在改動上游的整批網頁檔，最大的是試算表的那一塊。要再小就得改 Vite 的分塊方式。
- 加一個伺服器依賴會重抓大套件以外的所有依賴。

## CI 沒跑的測試

runner 上的 `bun run test` 跳過要瀏覽器的測試（`AINA_CHROMIUM=none`：Ubuntu 的 AppArmor 不讓 runner 的 Chrome 建沙箱）、要 `AINA_TERMINAL_TEST` 的 Linux 終端機測試，和只在 macOS 跑的測試。`test:confined`、`test:terminal` 和 `web` 的 `verify` 也不在 CI 裡，併入前在本機跑。

## 分鐘數

以下是估計，workflow 還沒在 GitHub 上跑過。私有 repo 的標準 runner 是 2 核，Linux x64 每分鐘 0.006 美元；Free 方案每月含 12 美元（約 2000 分鐘）。`check` 約 13 分鐘（本機限 2 核的 arm64 容器量到安裝 138 秒、測試 613 秒）。建置有快取時約 5 分鐘，沒有快取約 25 分鐘。一次推送約 20 分鐘，一個月約 100 次。arm64 預設關閉，打開後建置的分鐘數約兩倍。

ghcr.io 的儲存和流量目前不收費（GitHub 說改變前一個月通知）。建置快取放在 `aina-cache` 套件裡。

## 不做

- SBOM。
- 在 arm64 的機器上模擬建 amd64。`bun install` 在 QEMU 下會卡住，`deploy/publish.sh build amd64` 要在 amd64 上跑。
- 自動清舊版本的套件。
- amd64 和 arm64 以外的架構。`browser-gpu` 只有 amd64。
