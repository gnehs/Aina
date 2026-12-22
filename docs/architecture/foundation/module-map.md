# 模組地圖

```
server/src/
├─ core/         純型別與純函式，沒有 I/O
│  ├─ ids.ts       有品牌的編號、Rev、newId
│  ├─ actor.ts     Actor、Via、Session，和只給 auth/ 用的 mintSession（執行期登記）
│  ├─ access.ts    Role、decide()、Visibility
│  ├─ lifecycle.ts 專案三種狀態的轉換表
│  ├─ errors.ts    ActionError、Outcome、Abort
│  ├─ schema.ts    zod 再匯出、編號和 basis 的 schema、錯誤說明
│  ├─ table.ts     defineTable、TableDef、列的鍵和比較
│  ├─ nodes.ts     樹的節點表（平台表，所有人都要用）
│  ├─ positions.ts 拖拉排序用的分數索引
│  └─ text.ts      介面文字（台灣繁體中文），全部集中在這裡
├─ store/        檔案與連線
│  ├─ sqlite.ts    唯一 import bun:sqlite 的檔案
│  ├─ paths.ts     磁碟的兩個根目錄
│  ├─ aina-db.ts   aina.db 的型別化存取
│  ├─ identities.ts SSO 連結、SCIM 名冊和 SCIM token 的表
│  ├─ account-state.ts 停用、啟用、改管理員的唯一做法，管理頁、SCIM 和 SSO 共用
│  ├─ blobs.ts     檔案本體：依雜湊存一份，寫入後不改
│  ├─ uploads.ts   進行中的上傳：收到多少、續傳、逾期清掉
│  ├─ project-store.ts 專案連線池、單一寫入者、換檔、啟動時對帳
│  └─ failpoint.ts 測試用的強制終止點
├─ migrations/   aina/、project/、log/ 三套 .sql，migrate.ts，lock.ts
├─ auth/         Session 的唯一鑄造處：Bearer token 查雜湊；登入狀態（cookie）和一次性連結（logins.ts）；OIDC 協定（oidc.ts）、SSO 對帳號的規則（sso.ts）、SCIM 名冊（directory.ts）；存起來的登入或 token 變回現在的 Session（grantee.ts）；Agent 的連接申請（connect.ts）
├─ gate/         Gate.open → ReadHandle / WriteHandle；ReadView 套用可見範圍
├─ fts/          中文雙字切分、FTS 表的寫入、跨專案搜尋
├─ changes/      committer（WriteTx）、暫存紀錄搬移、撤銷、讀紀錄
├─ snapshots/    還原點：建立、列出、取出唯讀資料、倒回、刪除；切塊儲存、保留規則和排程
├─ apps/         Agent 寫的網頁：git.ts（唯一呼叫 git 的地方）、receive.ts（檢查推送）、bundle.ts 和 build-child.ts（子程序裡打包）、packages/（npm 套件：讀 lockfile、下載、在子程序的記憶體裡解開和找檔案、給終端機的通道）、icons.ts（`AinaIcon` 的圖案）、builds.ts（版本和產物）、service.ts（把它們串起來）
├─ browser/      瀏覽器程式：啟動 Chromium、當它唯一的出口（proxy.ts、address.ts）、讀頁面和執行操作（chrome.ts、reading.ts、acting.ts）。另一個程序，只 import core；link.ts 是 aina 這端的連線
├─ actions/      defineAction、invoke（唯一的執行流程）、平台能力的注入
├─ tree/         樹的動作（範例動作，之後的人照這裡抄）
├─ projects/     專案的建立、列出、取得、封存、取消封存
├─ history/      列出修改、撤銷
├─ timemachine/  還原點和倒回的動作
├─ search/       搜尋動作
├─ account/      我是誰、登出、登入裝置
├─ kinds/        內容種類，一種一個資料夾；registry.ts 是唯一的清單
├─ registry.ts   動作名單
├─ adapters/     http.ts（唯一 import hono 的檔案，含登入連結的端點）、mcp.ts（唯一 import MCP SDK 的檔案）、scim.ts（SCIM 的線路格式）、files.ts（檔案本體的路由和回應標頭）、git.ts（git 的 HTTP 線路格式）、apps.ts（網頁自己的網址上的所有回應）、body.ts（上傳以外的請求大小上限）、live.ts（瀏覽器畫面的 WebSocket）、pages.ts（建立管理員的表單）
├─ app.ts        組裝：aina.db → 連線池 → Gate → invoke → 轉接器
├─ main.ts       啟動伺服器（@hono/bun），全新資料夾時印出建立管理員的連結
├─ cli.ts        伺服器指令的入口和指令表（login-link）
├─ layers.ts     分層規則，資料，由 layers.test.ts 強制
└─ testing/      createWorld、強制終止的子程序、紀錄不變式
```

## 每個模組擁有的知識

| 模組 | 擁有 | 不知道 |
|---|---|---|
| `core/` | 權限政策（`decide`）、狀態轉換、錯誤的形狀、受追蹤表的宣告方式、介面文字 | 資料庫、HTTP、MCP |
| `store/` | 檔案路徑、連線、WAL、原子換檔、migration 執行時機 | 誰在呼叫、權限 |
| `migrations/` | 三套只能新增的 migration、雜湊鎖、升級前複製 | 業務規則 |
| `auth/` | 憑證怎麼變成 Session | 專案內容 |
| `gate/` | 「拿到 handle 就是授權過」、可見範圍怎麼套用 | 動作、寫入 |
| `fts/` | 切詞、索引列、跨專案搜尋只查可讀的專案 | 每種內容的表 |
| `changes/` | 交易怎麼開、版本怎麼蓋、衝突怎麼判、紀錄怎麼進 log.db、怎麼撤銷 | 每種內容的意義 |
| `snapshots/` | 還原點怎麼存、倒回的換檔和對帳、保留規則 | 每種內容的細節 |
| `apps/` | 專案的 repo 怎麼收、怎麼建、哪一版在哪個網址 | HTTP、cookie、誰登入 |
| `actions/` | 動作的宣告格式和唯一的執行流程 | Hono、MCP SDK |
| 動作資料夾 | 這一組動作的輸入、權限需求和本體 | 交易、紀錄、傳輸 |
| `kinds/<k>/` | 這種內容的表、動作、定位函式 | 傳輸、權限、別的 kind |
| `adapters/` | 線路格式：路由、標頭、狀態碼、MCP 內容 | 任何業務規則 |

## 誰可以 import 誰

規則是資料，寫在 `server/src/layers.ts`，`server/src/layers.test.ts` 掃每個檔案的 import 並在違反時失敗。只有 `import type` 的引用也算，不開例外。

| 層 | 資料夾 | 可以 import |
|---|---|---|
| core | `core/` | 只有 `zod` |
| store | `store/` | core |
| migrations | `migrations/` | core、store |
| auth | `auth/` | core、store |
| gate | `gate/` | core、store |
| fts | `fts/` | core、store、gate |
| changes | `changes/` | core、store、gate、fts |
| snapshots | `snapshots/` | core、store、gate、changes、migrations |
| apps | `apps/` | core、store、gate、changes、isolate |
| actions | `actions/` | core、store、gate、fts、changes、snapshots、apps |
| 動作資料夾 | `account/`、`tree/`、`projects/`、`history/`、`timemachine/`、`search/`、`kinds/` | core、actions |
| registry | `registry.ts` | core、actions、動作資料夾 |
| adapters | `adapters/` | core、actions、auth、registry、apps |
| app | `app.ts`、`main.ts`、`cli.ts` | 全部 |
| testing | `testing/`、`*.test.ts` | 全部 |

另外幾條：

- `bun:sqlite` 只能出現在 `store/sqlite.ts`。
- `hono` 只能出現在 `adapters/http.ts`，`@hono/bun` 只能出現在 `main.ts`。
- `@modelcontextprotocol/sdk` 只能出現在 `adapters/mcp.ts` 和 `testing/`。
- `gate/` 的 `storeOf` 只有 `changes/`、`snapshots/`、`fts/` 能用。
- `kinds/<a>/` 不能 import `kinds/<b>/`。
- 動作資料夾不能 import `gate/`、`store/`、`changes/`。它們只透過 `run` 收到的 `ReadView`、`WriteTx` 或平台能力碰資料。

撤銷需要「表名 → TableDef」的對照，但 `changes/` 不能 import `kinds/`。對照是 `registry.ts` 的 `resolveTable`，由 `app.ts` 注入，見 `rationale.md` Implementation reconciliation 第 35 條。

## 呼叫鏈

HTTP 改一個節點：`adapters/http.ts` → `actions/invoke.ts` → `tree/actions.ts`（`run`）→ `changes/committer.ts`（`put`、提交）→ `changes/outbox.ts`（搬到 log.db）。invoke 和 committer 對所有動作都一樣，看過一次就不用再看。新動作的作者只需要讀自己資料夾的 `actions.ts`。

## 前端

`web/` 是另一個 Vite 專案，不在執行期 import 伺服器程式碼。之後由前端的人從 `registry.ts` 產生型別化的 client。
