# 發佈映像，更新只下載有變的層（2026-12-23）

以前只能在機器上從原始碼建置。每次重建，系統套件、Chromium 和依賴可能全部變成新的層。

## 決定

**GitHub Actions 把映像推到 `ghcr.io/gnehs/`，NAS 用 `docker compose pull && docker compose up -d` 更新。** repo 是公開的，映像裡沒有 repo 以外的東西。用 `GITHUB_TOKEN` 從公開 repo 發佈的套件應該跟著公開，第一次發佈後要不登入拉一次確認；是私有的就在套件設定逐一改公開（改了不能改回去），或在 NAS 上用只有 `read:packages` 的 token 登入。

**內容沒變的層，從零重建也要是同一個 digest，不靠快取。** 做法：

| 做法 | 擋掉什麼 |
|---|---|
| 基礎映像鎖 digest | 上游重推同一個標籤 |
| Debian 套件從 `snapshot.debian.org` 的固定時間點裝 | 不同天建置裝到不同版本 |
| 固定的 `SOURCE_DATE_EPOCH` 加 `rewrite-timestamp=true` | 檔案時間 |
| 裝完刪掉紀錄、快取和 `machine-id` | 每次都不同的內容 |
| CI 的 BuildKit 鎖版本 | 同樣的檔案壓成不同的位元組 |

`SOURCE_DATE_EPOCH` 是寫死的常數，不跟著 commit 或套件日期走。跟著走的話，沒有變的套件也會因為時間不同變成新的層。

**層從少變的排到常變的。** 基礎映像、中文字型（`browser` 和 `terminal` 共用同一層）、Chromium 或終端機工具、很少動的大套件（univer、lucide、exceljs、docx、esbuild-wasm；終端機的 kit 是 pnpm、lucide、TypeScript 和 rolldown 的執行檔）、其他依賴、子程序打包好的套件（決定 33）、程式、網頁裡沒有引用其他檔案的檔案、網頁的其他部分。`browser` 的程式永遠是最後一層。

**Debian 和 Alpine 套件每週更新，不用人動手。** `publish` 除了推送時，每週一也自己跑。`deploy/publish.sh` 把 `DEBIAN_SNAPSHOT` 和 `ALPINE_REFRESH` 設成最近的星期一（UTC），所以同一週的建置共用同樣的層，下一週的第一次建置拿到新的安全修補（Chromium 在內）。日期寫在 `aina` 的 label `io.github.aina.packages-date`。自己建置時用 `Dockerfile` 裡寫死的兩個日期。Bun 的版本和基礎映像的 digest 仍然寫在 `Dockerfile` 裡，升 Bun 時手動改三個 `ARG`（`docker buildx imagetools inspect oven/bun:<版本>-alpine` 和 `-slim`）。

**不讓瀏覽器和終端機白白重建。** compose 看映像的 digest 決定要不要重新建立容器，寫 commit 的 label 和 provenance 每次建置都不同。所以只有 `aina` 帶這些；`aina-browser`、`aina-terminal`、`aina-browser-gpu` 不帶，內容沒變就是同一個 digest，裡面開著的網頁和正在跑的指令不受更新影響。為了讓內容真的不變，這兩個程式不打包 `core/text.ts`，只帶自己用到的幾句（`core/text-programs.ts`），不然改任何一句介面文字都會讓它們重開。

**compose 要的檔案放在 `aina-deploy` 映像裡。** NAS 上不用放原始碼。它是獨立的映像，改 `compose.yaml` 不會動到其他映像。

**不發佈 `aina-single`（2026-12-29）。** 它把 Aina 和 Chromium 裝在同一個容器，給不用 compose 的人。它沒有終端機和 APP 後端，瀏覽器和 Aina 是同一個系統使用者，安裝時一樣要先取出 seccomp 檔，又常是建得最慢的映像。發佈過的版本留著不刪，不再更新，換到 compose 的步驟在 `docs/guide/browser.md`。`Dockerfile` 的 `single` 留著：瀏覽器的隔離測試在裡面跑，它也是唯一用 glibc 跑子程序隔離測試的地方，發佈前跑，不是每次推送都跑，所以 glibc 上的問題會晚一點才發現。

**CI。** `check`（typecheck、lint、分成五台跑的測試）、建置和 `containers` 同時開始，`check` 和 `start` 都過了才移動標籤。所以 `check` 沒過的 commit 也會在 ghcr.io 留下 `sha-<commit>-amd64` 映像，但 `main` 和版本號的標籤不會指到它。每個映像在自己的機器上建置（只有幾個檔案的 `aina-deploy` 和 `aina` 同一台），因為多半的時間花在改寫每一層的檔案時間，沒變的層也要。寫建置快取占建置將近一半的時間，所以套件、`Dockerfile` 和 `deploy/` 都沒變時只讀不寫（2026-12-29，`publish.sh` 的 `packages_key`）。測試檔照 `server/ci-times/` 裡的耗時分給各台，不照檔案數，差太多時用 `bun server/src/testing/ci-times.ts <run id>` 從一次執行的紀錄更新；不在裡面的檔案照樣會跑。GitHub 免費方案同時最多跑 20 個 job，現在用 17 個。映像的清單只寫在 `deploy/publish.sh`，workflow 用 `publish.sh plan` 拿。只有建置和標籤兩個 job 有 `packages: write`，PR（包括 fork 的）只跑 `check`，沒有寫入權限。第三方 action 鎖完整的 commit SHA。

**標籤移動之前，先在 amd64 的 runner 上真的啟動。** `start` job 用剛推的映像照安裝步驟跑 `deploy/smoke.sh`：`aina` healthy，瀏覽器和終端機都說 ready，否則標籤不動。失敗時紀錄裡有各容器的輸出、核心的 user namespace 和 AppArmor 設定，以及 AppArmor、seccomp 擋下了什麼。`containers` 用七台機器跑 `aina` 的 `test:confined`（兩台），以及 `test:terminal`（終端機兩台，APP 後端三台），系統套件從發佈映像的建置快取拿（`publish.sh like`），失敗看得到但先不擋發佈，在 GitHub 上跑過之後再決定。runner 的 AppArmor 和 user namespace 設定 GitHub 的文件沒有寫；同樣的容器在 `kernel.apparmor_restrict_unprivileged_userns=1` 的 Ubuntu 24.04（arm64）上跑得起來。

**推 `v*` 標籤就發佈那一版的映像和 GitHub Release（2026-12-24 加上 release）。** 更新日誌由 AI 在打標籤前寫好，英文放在 `docs/releases/<版本>.md`，繁體中文放在 `docs/releases/zh-TW/`（2026-12-24 改成兩種語言），發佈時 `deploy/release-notes.sh` 把它填進 release，後面接上怎麼升級。`compose.yaml` 或它要的檔案和上一版不同時，會提醒重新取出。寫法和步驟在 `CLAUDE.md` 的「發佈新版本」。

- 缺任何一種語言的日誌檔時在建置前就失敗，映像和 release 都不會有。補上檔案後重新打標籤。
- 映像的標籤移好了才建 release，所以看得到的版本一定拉得到映像。
- 名稱有 `-` 的（例如 `v0.2.0-beta.1`）標成測試版。
- 重跑時已經有 release 就不動它，手改過的內容不會被蓋掉。
- 不用 GitHub 的 `--generate-notes`：它列的是 PR，這裡直接 commit 到 `main`。

**`main` 標籤不倒退，不混兩版。**

- 同一個分支的發佈一次跑一個，跑到一半不取消。排隊的只留最新的。
- 打 `main` 標籤之前確認 `main` 還在這個 commit；晚到或重跑的舊執行只加 `sha-` 標籤。
- 六個套件的標籤沒辦法一次一起換，只能同時打，讓新舊混在一起的時間最短。其中一個失敗時，`main` 會是一部分新、一部分舊，重跑成功後就一致。

每次發佈另外打 `sha-<commit>-<套件日期>`。下週重新建置同一個 commit 會移動 `sha-<commit>`，帶日期的那個不動，所以壞掉的套件更新也退得回去。

取捨：

- 公開 repo 60 天沒有任何動靜，GitHub 會停掉排程，要到 Actions 頁面重新啟用，否則 `main` 的 Chromium 不再更新。
- 版本號的標籤（`1.2.3`）發佈後不再更新，跟著它的人拿不到安全修補。
- 每週的更新至少會換掉 Debian 升級和寫著套件來源日期的那一層，即使套件沒變。
- `snapshot.debian.org` 比一般鏡像慢，偶爾限速，建置會重試 5 次。它掛掉時，沒有快取的建置會失敗。
- Alpine 沒有這種封存。`aina` 映像裡 `git` 和 `su-exec` 那一層，快取清掉後重建時會拿當時的版本。那一層只有幾 MB。
- 「大套件」和「沒有引用其他檔案的網頁檔」只影響下載量。猜錯時檔案照樣進映像。

## 更新要下載多少

MB，壓縮後，2026-12-23 在 arm64 上用本機 registry 量的。「之前」是改之前的 `Dockerfile` 配同樣的原始碼。重跑的指令寫在 `server/src/testing/image-updates.ts`。

| 改了什麼 | `aina` 之前 | 之後 | `browser` 之前 | 之後 | `terminal` 之前 | 之後 |
|---|---:|---:|---:|---:|---:|---:|
| 第一次安裝 | 137.8 | 141.4 | 453.5 | 467.0 | 447.4 | 460.8 |
| 只改 `server/` | 17.6 | 1.5 | 0 | 0 | 0 | 0 |
| 只改 `web/` | 15.6 | 7.9 | 0 | 0 | 0 | 0 |
| 加一個伺服器依賴 | 73.2 | 26.8 | 0 | 0 | 61.6 | 0 |
| 什麼都沒改，清掉快取重建 | 79.7 | 0 | 368.3 | 0 | 362.1 | 0 |

較早的一版原始碼（`03e524eb`）另外量過、這次沒有重量的：改瀏覽器程式 `browser` 0.18、`single` 103.7 降到 1.2；改 `sdk/src` `aina` 15.5 和 `terminal` 34.7 都降到 0.01；改 `ui/src` `aina` 15.5 降到 7.8、`terminal` 34.7 降到 0.03；加一個網頁依賴 `aina` 15.4 降到 7.8；`single` 第一次安裝 557.0 對 570.2。

amd64 只有第一次安裝的大小，來自 2026-12-23 第一次發佈到 ghcr.io 的映像：`aina` 139.9、`browser` 464.8、`terminal` 469.1、`browser-gpu` 492.4、`single` 568.7。更新要下載多少、`browser-gpu` 清快取重建是否同一個 digest，在 amd64 上沒試。第一次安裝多 4 到 14 MB，是把系統套件升級到最新。

還沒解決的：

- 改 `web/` 或 `ui/` 會重抓引用關係在改動上游的整批網頁檔，最大的是試算表的那一塊。要再小就得改 Vite 的分塊方式。
- 加一個伺服器依賴會重抓大套件以外的所有依賴。

在 arm64 的虛擬機上用本機 registry 照安裝步驟跑過一次（發佈、安裝、改一行 `server/`、更新、退回上一版）：更新下載 0.93 MB，只有 `aina` 重新建立，`browser` 和 `terminal` 的映像 digest 沒變。

第一次發佈（2026-12-23，`1fed6396`）在 GitHub 的 amd64 機器上照安裝步驟從 ghcr.io 裝過一次，三個服務都啟動了，`containers` job 也通過，映像不用登入就能下載。從 ghcr.io 更新和退回還沒試過，要有第二個版本。

## CI 沒跑的測試

runner 上的 `bun run test` 跳過要瀏覽器的測試（`AINA_CHROMIUM=none`：Ubuntu 的 AppArmor 不讓 runner 的 Chrome 建沙箱）、要 `AINA_TERMINAL_TEST` 的 Linux 終端機測試（`containers` job 在容器裡跑）和只在 macOS 跑的測試。`web` 的 `verify` 不在 CI 裡，併入前在本機跑。

公開 repo 用標準 runner 不收分鐘數，ghcr.io 的儲存和流量目前也不收費。建置快取放在 `aina-cache` 套件裡。

## 不做

- SBOM。
- 在 arm64 的機器上模擬建 amd64。`bun install` 在 QEMU 下會卡住，`deploy/publish.sh build amd64` 要在 amd64 上跑。
- 自動清舊版本的套件。
- amd64 和 arm64 以外的架構。`browser-gpu` 只有 amd64。
