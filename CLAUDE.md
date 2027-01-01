# Aina

自架的工作區，讓人和多個 AI Agent 在同一個地方做事。規格在 `docs/AINA-完整構想.md`，`docs/decisions/` 的決定優先於規格。後端底座的設計在 `docs/architecture/foundation/`，先讀 `usage.md`。

## 指令

在 repo 根目錄執行：

| 指令 | 做什麼 |
|---|---|
| `bun install` | 安裝依賴。版本全部鎖定，不要改成範圍 |
| `bun run test --release` | 後端所有測試（`server/`，用真的 SQLite 檔，不啟動 HTTP），再跑不需要瀏覽器的測試（`web/`、`ui/`、`sdk/`）。發佈前才跑整套，沒加 `--release` 會直接拒絕並說該跑什麼。當天通過、之後看得到的檔案都沒變的測試檔不會重跑，加 `--fresh` 全部重跑。平常在 `server/`、`web/` 等資料夾裡用 `bun test <檔案>` 跑相關的 |
| `bun run typecheck` | `server/`、`sdk/`、`ui/` 和 `web/` 的型別檢查（TypeScript strict） |
| `bun run lint` | Biome：格式和 lint。`bunx biome check --write .` 自動修 |
| `bun run build:web` | 建置前端到 `web/dist`，`server/src/main.ts` 會直接提供這些檔案 |
| `bun run --cwd server start` | 啟動伺服器（`AINA_DATA` 指定資料夾，`PORT` 預設 3000，`AINA_ORIGIN` 是對外網址）。全新資料夾會在啟動紀錄印出建立第一個管理員的連結 |
| `bun run --cwd server login-link <帳號名稱>` | 印出一次性登入連結，伺服器執行中也能用。新指令加在 `server/src/cli.ts` 的指令表 |
| `bun run --cwd server settings` | 列出伺服器的設定和從哪裡來。`settings reset <項目>` 改回，`settings set <項目> <值>` 改，伺服器執行中也能用 |
| `bun run --cwd server settings:doc` | 從 `server/src/core/settings.ts` 重新產生 `docs/guide/` 每種語言的 `install.md` 的設定表 |
| `bun run languages` | 產生簡體中文、更新翻譯的鎖，並列出哪些翻譯少了、過期了或混到別的語言（決定 59）。原文改了但翻譯不用改時加 `--same <檔案>[:<段落>]` |
| `bun web/scripts/verify-languages-layout.ts` | 每種語言在 390 和 1280 寬度逐一打開主要畫面、設定和選單，找出撐破、被切掉和互相蓋住的字。約三到四分鐘。先 `bun run build:web` |
| `bun run --cwd web dev` | Vite 開發伺服器（http://localhost:5173），把 `/api`、`/auth`、`/mcp`、`/healthz`、`/git`、`/app/`、`/hooks`、`/calendar-feed` 轉給 `AINA_BACKEND`（預設 http://localhost:3000）。後端一定要用 `AINA_ORIGIN=http://localhost:5173 bun run --cwd server start` 起：伺服器只回應 `AINA_ORIGIN` 的網址（沒設時只有 `localhost:<PORT>`），印出的登入連結也才會指到開發伺服器。語言只看瀏覽器，要換就在網址加 `?lang=en` |
| `bun run --cwd web verify <名稱…>` | 建置前端，再跑指名的瀏覽器檢查（`web/scripts/verify*.ts`，`sidebar` 就是 `verify-sidebar.ts`）：用全新的暫存資料夾啟動真的伺服器，以 headless Chromium 操作。`--list` 列出每一支檢查什麼。不寫名稱就全部跑，同時跑幾支由它依電腦的核心數決定，不要在外面再包一層迴圈或分批。截圖在 `web/out/`。要更新文件裡的截圖時才加 `--pictures`，挑過的會蓋掉 `docs/decisions/assets/` 裡的；不加就只放在 `web/out/for-docs/`。第一次先 `bunx playwright install chromium` |
| `bun run --cwd server test:terminal` | 在 Docker 裡用 `compose.yaml` 的同一組權限跑終端機的測試，包括 `bun run test` 會跳過的 Linux 隔離測試。要有 Docker，後面可以加 `bun test` 的參數，例如 `-t apart`。改到 `server/src/terminal/`、`server/src/programs/` 或 `compose.yaml` 的 `terminal` 時要跑 |
| `bun run --cwd server test:confined` | 在 Docker 裡用 `aina` 和 `single` 兩種映像、最少的權限，跑子程序的隔離測試和在子程序裡做的功能（`single` 每種子程序都跑，但不重跑周邊的測試）。新增一種子程序時，把它的測試加進 `confined-docker.ts` 的兩份名單。要有 Docker，後面可以加 `bun test` 的參數。有測試被跳過就算失敗。改到 `server/src/isolate/`、任何 `*child.ts` 或 `Dockerfile` 時要跑 |
| `bun run --cwd server migrations:lock` | 把新的 migration 加進雜湊鎖（發布） |
| `bun run --cwd server schema:doc` | 從 migration 重新產生 `docs/architecture/foundation/schema.sql` |
| `deploy/release-notes.sh v0.2.0 HEAD` | 預覽那一版的 GitHub Release 內容，還沒打標籤也能用 |

交出任何改動前，跑 `typecheck`、`lint` 和跟改動相關的測試，不要跑整套：

- 相關的測試檔：你改的檔案旁邊的，和直接用到它的。新增或改動作時加上 `registry.test.ts`，改到誰 import 誰時加上 `layers.test.ts`。
- 改到 `web/` 的畫面：`bun run --cwd web verify <名稱…>`，只跑會經過那個畫面的，通常一到三支。改到大家共用的元件時，挑最常用到它的幾支，不用全跑。
- 改到 `server/src/terminal/` 或 `server/src/programs/`：`bun run --cwd server test:terminal`。
- 改到 `server/src/isolate/`、任何 `*child.ts` 或 `Dockerfile`：`bun run --cwd server test:confined`。

伺服器的測試裡，用 `beforeRelease`（`server/src/testing/before-release.ts`）取代 `test` 的，`bun test <檔案>` 會略過，只有 `bun run test --release`、`test:terminal`、`test:confined` 和 CI 會跑。正在改它守的東西時，用 `AINA_ALL_TESTS=1 bun test <檔案>`。新的測試一個要等超過三秒，而且同一個檔裡已經有較快的測試守同一件事（要等時限到、同一個守衛換個地方再試、重複很多次），就標成 `beforeRelease`。一件事唯一的測試不要標。大多在等真的瀏覽器或伺服器的測試，用 `testing/side-by-side.ts` 讓它們並排跑。

整套 `bun run test --release` 和全部的 `bun run --cwd web verify`（約十分鐘）在發佈前跑。瀏覽器檢查單獨跑大多在半分鐘內，只有這一支慢：

- `languages-layout`（四種語言的版面，約三到四分鐘，會用掉大半的核心）：改了介面文字或新增畫面、選單時跑一次，其餘留到發佈前。只看一種語言：先 `bun run build:web`，再在 `web/` 跑 `bun scripts/verify-languages-layout.ts en`。新的畫面和選單還是要加進它看的清單。
- `verify`（主流程）：只在改到登入、外框、側邊欄或 `state/workspace.ts` 這類每個畫面都用到的東西時跑。

瀏覽器檢查裡互不相干的步驟要並排跑，各用自己的伺服器和分頁（`web/scripts/harness.ts` 的 `startWorkspace`）。新增步驟時加進現有的一排，或自己開一排，不要接在整支的最後面依序跑。不要寫固定的等待，等東西本身出現。

權限、隔離、資料不遺失和 migration 的改動一定要有測試。一般的畫面改動不用各寫一支瀏覽器檢查，值得檢查的步驟加進現有的那一支。

## 資料夾

```
server/src/
  core/        純型別和純函式：身分、權限政策、錯誤、受追蹤表的宣告、介面文字（core/text.ts）
  isolate/     在子程序裡處理別人的內容，有逾時、記憶體和同時數量上限。子程序先把自己鎖起來才收到內容：
               開不了檔案、連不到網路、啟動不了程式。要用的檔案由 aina 遞給它（決定 33）
  sql/         在子程序的記憶體複本上執行 Agent 寫的 SQL，碰不到任何資料庫檔
  store/       SQLite 連線（store/sqlite.ts 是唯一 import bun:sqlite 的檔案）、磁碟配置、aina.db
  migrations/  aina/、project/、log/ 三套 migration 和雜湊鎖
  auth/        Session 的唯一鑄造處
  gate/        授權入口 Gate.open 和套用可見範圍的 ReadView
  changes/     committer、暫存紀錄搬移、撤銷
  snapshots/   還原點和倒回
  fts/         中文雙字切分和搜尋
  apps/        AI 夥伴寫的 APP：git repo、建置、版本、網址。專案的程式只被轉譯，從不執行（決定 13）
  actions/     defineAction 和 invoke
  account/ tree/ projects/ history/ timemachine/ search/   動作
  kinds/       內容種類，一種一個資料夾
  imports/     把檔案庫的檔案變成資料庫或文件。別人的檔案只在 imports/child.ts 的子程序裡打開
  exports/     把節點存成 xlsx、csv、docx、md，在 exports/child.ts 的子程序裡產生
  about/       「關於」頁的動作 `about.read`。版本和 commit 怎麼讀在 actions/about.ts，見 docs/decisions/75-about.md
  automation/  排程、webhook 和密鑰的動作。怎麼跑、怎麼往外送在 actions/automation.ts、secrets.ts 和 outbound.ts，見 docs/decisions/21-automation.md
  programs/    瀏覽器和終端機程式共用的：socket 協定、唯一出口的 proxy、內網位址的判斷、程序清單
  browser/     瀏覽器程式：另一個程序，跑 Chromium。權限、暫停和核准在 actions/browser.ts，見 docs/decisions/11-browser.md
  terminal/    終端機程式：另一個程序，替每個專案跑指令並隔開它們（Linux 用系統使用者和 namespace，macOS 用 sandbox-exec）。權限和紀錄在 actions/terminal.ts，見 docs/decisions/16-terminal.md
  registry.ts  動作名單
  skills/      動作 `skills.read`。內容在根目錄的 skills/，由 actions/skills.ts 讀進來
  adapters/    HTTP（Hono）和 MCP
  testing/     createWorld 等測試工具
web/src/
  api/         api.call：每個動作一個 POST /api/actions/<名稱>。型別用 import type 從 server/src/registry.ts 的 ActionContract 拿
  state/       workspace.ts 是唯一的狀態：專案、各專案的樹和 basis、寫入佇列、樂觀更新和還原
  ui/          畫面。kinds/registry.ts 每種內容一個延遲載入的 chunk，大的編輯器只能加在那裡
  text.ts      介面文字，全部集中在這裡
skills/        給 AI 夥伴讀的做法說明，用 MCP 的 `read_skill` 拿（決定 31）
sdk/           @aina/sdk，打包進 Agent 寫的網頁。src/types.ts 是給 Agent 看的型別和說明
ui/            @aina/ui，Agent 寫的 APP 和 Aina 自己共用的設計變數和元件（決定 27）。class 和變數都是 aina- 開頭。
               src/types.ts 的註解就是給 Agent 的元件目錄。`bun run --cwd ui gallery` 開展示頁，只在開發時有
server/samples/ 範例專案裡由檔案組成的 APP（app/ 是原始碼，repo/ 是套件版本），見 docs/decisions/40-first-projects.md
app-kit/       寫 APP 用得到的套件，放進終端機的映像，沒有網路也能用（決定 30）。版本要和平台建置用的相同
languages/     翻譯的工具、用詞表、鎖，和翻好的 skills。文字的翻譯在各自的資料夾：server/src/core/languages/、web/src/languages/、ui/src/languages/、sdk/src/languages/
docs/          規格、決定、架構。README.md 和 docs/guide/ 以英文為主，其他語言在 README.<語言>.md 和 docs/guide/<語言>/
```

誰可以 import 誰寫在 `server/src/layers.ts`，`layers.test.ts` 強制。違反時改你的程式，不要改規則。

## 新增一個動作

照 `server/src/tree/actions.ts` 抄，那是範例。

1. 在你的資料夾的 `actions.ts` 寫一個 `defineAction` 並匯出。`effect` 是 `read`（拿 `ReadView`）、`write`（拿 `WriteTx`，在交易裡）或 `platform`（拿平台能力）。
2. 在 `server/src/registry.ts` 的名單加一行。漏加時 `registry.test.ts` 會失敗。
3. 介面文字加在 `server/src/core/text.ts`，範例裡的字加在它的 `examples`。再補 en 和 ja，見下面的「改到介面文字」。
4. 寫行為測試，用 `server/src/testing/world.ts` 的 `createWorld()`。`registry.test.ts` 的契約測試會自動跑到你的動作：範例通過 schema、HTTP 和 MCP 各跑一次、沒權限和不存在的回應相同；寫入動作沒有 `basis` 會被 schema 退回、`basis` 比時鐘新會回 `invalid`；Agent 用指向隱藏節點的 id 呼叫，任何回應（含錯誤）都不能出現隱藏節點的標題；需要的角色超過身分上限的動作不出現在工具表。

寫入的 `run` 必須是同步的，裡面不能 `await`。寫入動作的輸入一律有 `basis: BasisSchema`，少了會編譯不過。測試裡要把節點設成不給 Agent 看，用 `w.hide(owner, projectId, nodeId)`。

測試裡呼叫動作：`w.ok(session, '動作名', input)` 要求成功，`w.invoke(...)` 拿完整結果，`w.http(...)`、`w.mcp(session)` 走真的轉接器。Agent 的寫入要附 `reason`。

## 新增一種內容（kind）

照 `docs/architecture/foundation/kinds-contract.md`：

1. `server/src/kinds/<name>/`：`tables.ts`（`defineTable`）、`actions.ts`、`migrations/0001_<name>.sql`。
2. 在樹上的 kind 把名字加進 `server/src/core/kinds.ts`。表加進 `server/src/registry.ts` 的 `trackedTables`，動作加進同一個檔的 `actions`。
3. `bun run --cwd server migrations:lock` 發布 migration，`bun run --cwd server schema:doc` 更新 schema.sql。還沒發布前要改自己的 migration：先刪掉 `server/migrations.lock.json` 裡那一行再重跑。
4. 用位置或文字定位的寫入，一定要用 `tx.depend` 登記依賴，並附「結構改變後舊位置被退回」的測試。
5. 資料一定要成立的規則（格子的列欄編號在配置裡、父節點存在）寫成表的 `rules`，不要只寫在動作裡。撤銷和之後任何寫入路徑都不會經過你的動作，只會經過 committer。照 `server/src/core/nodes.ts` 抄。
6. 刪除就用 `tx.del`。committer 會留下刪除時的版本，用刪除前讀到的 `basis` 寫回同一個主鍵會被退回，你不用自己記。

committer 替你擋的事：可見範圍（寫到或依賴的列屬於看不到的節點就回 `not_found`，在衝突檢查之前）、版本衝突（含已刪除的列和比時鐘新的 `basis`）、表的 `rules`、蓋 `_rev`、紀錄、搜尋索引。

## 改到介面文字

原文是台灣繁體中文，寫在各自的 `text.ts`。鍵用英文識別字，說出這句話做什麼用，不要用中文，也不要把句子寫成鍵。

1. 改原文，再改同一個鍵的英文和日文（`languages/<語言>.ts`）。少了鍵，型別檢查會失敗。用詞看 `languages/terms/`，不要逐字翻。
2. 跑 `bun run languages`。它產生簡體中文，不要手改 `zh-CN` 的檔案；用詞不對時改 `languages/zh-cn.ts` 的表。
3. 要把幾個字接在一起時用 `text.joins`，不要在程式裡寫「、」「：」或「」。
4. 伺服器的 `text` 讀到的是那個請求的語言。不要在檔案載入時把字存成常數；非得如此時，送出去前用 `translated`。要寫進資料庫的句子用 `core/saying.ts` 的 `say`，讀的時候才翻。

說明文件相反：`README.md` 和 `docs/guide/` 的原文是英文。改了英文就改 `zh-TW` 和 `ja`，再跑 `bun run languages`。標題前的 `<a id="…">` 是舊網址的錨點，不要刪。

## 新增一個伺服器設定

1. 在 `server/src/core/settings.ts` 加一列：哪一頁、型別和範圍、預設、環境變數、誰用、什麼時候算數。只能在啟動前決定的加在 `startupSettings`，要寫理由。
2. 名稱和說明加在 `core/text.ts` 的 `settings`。畫面、驗證和 `settings` 指令不用另外寫。
3. 在 aina 用 `settings.value('<項目>')` 讀，每次要用時才讀，不要存起來。瀏覽器和終端機從 `programSettings` 讀。
4. 跑 `bun run --cwd server settings:doc`。直接讀清單以外的環境變數，`settings-env.test.ts` 會失敗。

## 改到 AI 夥伴會用的東西

AI 夥伴讀的是 `skills/`、`server/src/apps/agents-guide.md`（repo 的 `AGENTS.md`）、`sdk/src/types.ts` 和 `ui/src/types.ts` 的註解。改了 MCP 工具、SDK、`aina.json` 或 APP 的限制，同一個 commit 就要改它們。

- 規則和語法寫在 `agents-guide.md` 或型別的註解，步驟、怎麼選和怎麼除錯寫在 skill。同一件事只寫一處。
- 這些都有四種語言，AI 夥伴讀到的是它主人的語言。改了任何一份，同一個 commit 就要改 `languages/en/` 和 `languages/ja/` 裡的同一份，再跑 `bun run languages`。一份裡不能混兩種語言，範例的資料也要是那個語言。
- 只寫已經能用的，而且讀了會改變做法的事。一般的 React 和 CSS 知識不寫。
- 程式碼區塊的第一行要寫語言。JSON 後面接工具名稱，`skills.test.ts` 會用那個工具的 schema 檢查，`build-app` 的還會照順序真的執行。
- 改了 `build-app` 或它的範例，跑 `bun web/scripts/verify-skills.ts`。

## 發佈新版本

推 `v*` 標籤後，CI 建好那一版的映像，再發佈 GitHub Release（決定 39）。更新日誌要先寫好，缺檔案時什麼都不發佈。

1. 讀完上一個正式版之後的每個 commit，包括內文：`git log --format='--- %h %s%n%b' <上一版>..HEAD`。
2. 寫兩份，檔名都是版本，不加 `v`，例如 `0.2.0.md`：英文放 `docs/releases/`，台灣繁體中文放 `docs/releases/zh-TW/`。兩份寫一樣的事，缺一份就不發佈。Release 上先看到英文，繁體中文可以展開。英文從 `## Highlights` 開始，中文從 `## 更新重點` 開始，只寫使用者會注意到的：新功能、修正、變快和拿掉的東西。升級後要動手處理的，或會失去資料的，另外放在最前面的 `## Before you upgrade` 和 `## 升級前請注意`。CI、文件、測試和重構不寫。怎麼升級和完整改動的連結會自動接在後面，不用寫。
3. 把根目錄 `package.json` 的 `version` 改成這一版（不加 `v`）並 commit。Aina 的「關於」頁顯示的就是它，`release-notes.sh` 看到它和標籤不一樣會擋下來，而且它看的是 commit 裡的檔案。
4. 跑整套檢查，全部要過：`bun run typecheck`、`bun run lint`、`bun run test --release`、`bun run --cwd web verify`、`bun run --cwd server test:terminal` 和 `bun run --cwd server test:confined`。平常沒有人跑整套，所以要留時間修。修好後重跑同一個指令，`bun run test --release` 只跑受影響的測試檔。
5. 用 `deploy/release-notes.sh v<版本> HEAD` 預覽，給使用者看過，同意後才 commit，標籤打在那個 commit 上。
6. 使用者要求時才推，而且一次只推一個標籤：`git push origin v<版本>`。不要用 `git push --tags`：本機有很多不是版本的標籤，而且一次推超過三個標籤，GitHub 不會啟動任何 workflow。

## 不能做的事

- 不要在 `store/sqlite.ts` 以外 import `bun:sqlite`，也不要在動作裡寫 SQL。讀用 `ReadView`，寫用 `tx.put` 和 `tx.del`。
- 不要自己蓋 `_rev`、寫紀錄或更新搜尋索引。committer 負責。
- 不要改已發布的 migration（`migrations.lock.json` 裡有的）。要改結構就新增一個。
- 不要繞過 `Gate.open` 拿專案連線，不要在 `auth/` 以外造 `Session`。
- 沒有權限一律回 `not_found`，不要另外說明原因。
- 不要用 `any`、`as unknown as` 或特例分支硬接型別。設計不夠用時，在 `docs/architecture/foundation/rationale.md` 的 Implementation reconciliation 記一筆再擴充。
- 介面文字集中在 `core/text.ts`，不要散在程式裡。原文是台灣繁體中文，四種語言都要有（見「改到介面文字」）。瀏覽器和終端機程式會載入的檔案用 `core/text-programs.ts`，不能引用 `core/text.ts`：不然每次改字，更新時那兩個容器都會重開（`program-files.test.ts` 會擋）。
- 不要在伺服器上執行 `pnpm` 或套件的腳本。npm 套件一律經過 `apps/packages/`（決定 32）。
- 不要讓平台執行或 checkout 專案 repo 裡的東西，也不要直接呼叫 `git`。一律經過 `apps/git.ts`。
- `/app/` 底下的回應一律從 `adapters/apps.ts` 的 `handle` 送出。標頭只在 `adapters/app-policy.ts` 產生（決定 26）。
- 動作要給 APP 用時標 `app: true`（要宣告檔案的標 `'files'`），沒標的 APP 呼叫不到。標之前先想：APP 是 AI 夥伴寫的，會用打開的人的權限執行。
- 子程序（`*child.ts`）裡不要用 `node:fs`、`import()` 或 `require()`，鎖上後都會失敗。檔案用 `run(..., { read, write })` 指名，在裡面用 `isolate/files.ts` 讀寫。`folders` 只能是平台自己的程式，不能是有資料的資料夾。
- 不要對 `data.db` 跑 `VACUUM`。它會重排所有頁，下一個還原點幾乎沒有塊能和之前共用（決定 15-8）。`VACUUM INTO` 只讀來源，可以用。`snapshots/no-vacuum.test.ts` 會擋。
- 不要直接讀寫 `snapshots/points.db`。還原點一律經過 `snapshots/engine.ts`。
- 不要做規格「不做」清單和 `docs/decisions/` 取消的東西（解析器、OCR、備份指令等）。
- 不要把使用者的私事、所在地、真實專案或對話裡說的話寫進 repo，包括文件、測試資料、範例、截圖和 commit 訊息。repo 是公開的。怎麼改寫和 commit 前要看什麼，照 [AGENTS.md](AGENTS.md)。
- 不要 push。commit 用 Conventional Commits。
