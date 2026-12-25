# 內容種類的契約：文件、試算表、資料庫、檔案庫

這一輪只有樹（`server/src/tree/`）是完整實作。這份是之後四個子代理的起點：資料表怎麼宣告、動作的對外簽名、一定要有的測試。底座的介面以 `server/src/` 的程式為準，這裡寫的簽名和程式不同時，先看 `rationale.md` 的 Implementation reconciliation。

## 每種 kind 都一樣的部分

一種 kind 是 `server/src/kinds/<name>/` 一個資料夾：

```
kinds/<name>/
├─ tables.ts       defineTable(...)，每張受追蹤的表一個
├─ actions.ts      defineAction(...)，每個動作一個
├─ migrations/     0001_<name>.sql …，這套 migration 的名稱是 project.<name>
└─ <name>.test.ts  行為測試，用 testing/world.ts 的 createWorld()
```

接上底座要改這些地方：

1. `server/src/core/kinds.ts` 的 `nodeKinds`：在樹上的 kind 加名字。doc、sheet、database 已經在裡面。檔案庫不在樹上，不加。
2. `server/src/registry.ts` 的 `trackedTables`：每張表加 `eraseTable(table)`。撤銷靠它找表，`tables.test.ts` 靠它比對 migration 建出來的欄位。
3. `server/src/registry.ts` 的 `actions`：每個動作加一行。`registry.test.ts` 會掃 `kinds/**/actions.ts`，漏加會失敗。加進去之後，每個動作自動跑契約測試：範例要通過 schema、HTTP 和 MCP 各跑一次、沒權限和不存在的回應位元組相同。
4. `server/src/registry.ts` 的 `registerKindHistories`：這種內容怎麼從還原點看和還原（決定 35）。能還原的把名字加進 `core/kinds.ts` 的 `restorableKinds`，在這裡列出內容所在的每張受追蹤表（`nodeTable(...)`，表要有 `node_id`）和畫面讀取用的 `read` 動作；不能的寫 `null`。沒寫會編譯不過，少列一張表 `restore-node.test.ts` 會失敗。畫面讀內容一律經過 `web/src/state/past.ts` 的 `readScreen`，還原點的預覽才讀得到。

新增 migration 後跑 `bun run --cwd server migrations:lock` 登記雜湊，再跑 `bun run --cwd server schema:doc` 更新 `schema.sql`。沒發布前要改自己的 migration，先刪掉 `server/migrations.lock.json` 裡那一行再重跑。

`defineKind` 還沒有。需要「建立節點時順便建初始資料」之類的掛勾時，由第一個需要它的子代理加，並在 `rationale.md` 記一筆。

動作的寫法照 `server/src/tree/actions.ts`：

- `effect: 'read'` 的 `run(view, input, ctx)` 只讀。
- `effect: 'write'` 的 `run(tx, input)` 是同步函式，在專案唯一的寫入交易裡跑。輸入一定要有 `basis: BasisSchema`。
- id 用 `core/schema.ts` 的共用 schema，範例 id 用 `${idPrefix.node}01JEXAMPLE0000000000000000` 這種形式。
- 規則不成立時呼叫 `fail.notFound()`、`fail.notAllowed(text.rules.…)`、`fail.invalid([...])`。

規則：

- 寫入只能用 `tx.put(table, row)` 和 `tx.del(table, key)`。不要自己算 `_rev`，不要自己寫紀錄，不要自己更新 FTS。
- 讀取只能用 `view.get`、`view.list`、`view.node`。拿不到 raw SQL。需要的查詢形狀不夠時，在 `rationale.md` 記一筆再擴充 `ReadView`，不要繞過。
- 受追蹤的表的欄位只能是 `string`、`number`、`null`。布林存 0 和 1，JSON 存成字串。每張表一定有 `_rev INTEGER NOT NULL`，主鍵和 `defineTable` 的 `key` 一致。`tables.test.ts` 會比對宣告和 migration 建出來的欄位。
- `node(row)` 回傳這一列屬於哪個節點，可見範圍和撤銷都靠它。屬於整個專案、不在樹上的表（檔案庫）寫 `node: null`。
- 列的內容會寫著別的節點、別的列或檔案的編號時，在 `defineTable` 寫 `shown`，拿掉讀者看不到的。不會的寫 `shown: 'asStored'`，並加進 `tables.test.ts` 的名單。兩個都沒寫會編譯不過。衝突和修改紀錄會回整列（`usage.md` 的「表的規則」、rationale 248）。
- 用位置、名稱或文字定位時，定位函式要呼叫 `depend(table, key)` 登記依賴。它在 `ReadView` 上，所以 `prepare` 裡也能用，讀取時不做事。每種有位置定位的 kind 必須附一個「結構改變後用舊位置寫入被退回」的測試。
- 不能 import 別的 kind。
- 介面文字放 `server/src/core/text.ts`。
- 資料一定要成立的條件寫在 `defineTable` 的 `rules`，不要只在動作裡檢查。撤銷把舊值寫回去時不經過你的動作，只經過 committer，所以只寫在動作裡的規則會被撤銷繞過（樹的「不能有環」就是這樣出過事）。規則宣告在「哪張表的改變會破壞它」那張表上，寫法見 `usage.md` 的「表的規則」和 `server/src/core/nodes.ts`。
- 一列的意思要靠別的列才成立時（公式靠它引用的列的順序），撤銷可能放回一個過期的值。規則從 `undoes` 知道這次撤銷退回到哪個版本，用 `read.listSince` 問那之後還有誰改過相關的列。照 `kinds/sheet/tables.ts` 的 `undoneFormulaStillPoints` 抄。
- 刪除就用 `tx.del`。committer 留下刪除時的版本，用刪除前的 `basis` 寫回同一個主鍵會被退回；倒回時清空，因為 `floor` 已經涵蓋。
- 寫入動作的輸入 schema 一定要有 `basis: BasisSchema`，沒有會編譯不過，契約測試也會擋。

每個動作自動跑的契約測試（`registry.test.ts`，不用自己列）：範例通過 schema；HTTP 和 MCP 各跑一次不回 500；沒權限和不存在的回應逐位元組相同；寫入動作少了 `basis` 被 schema 退回、`basis` 比時鐘新回 `invalid`；Agent 把範例裡的節點 id 換成隱藏節點和公開節點、`changeId` 換成動過隱藏節點的修改、`groupId` 換成它的組、`pointId` 換成隱藏前的還原點、`query` 換成隱藏節點的標題，HTTP 和 MCP 的任何回應都不能出現那個標題；角色超過 Agent 上限的動作不在它的工具表。範例裡的節點 id 要用 `nd_` 開頭，探測才找得到它。

## 文件 `doc`

依 `docs/decisions/15-1-blocknote-markdown.md`：以 BlockNote JSON 為準，Markdown 是衍生的，每個頂層區塊一列。已實作在 `server/src/kinds/doc/`。

```sql
CREATE TABLE _aina_doc_blocks (
  node_id  TEXT NOT NULL,
  block_id TEXT NOT NULL,       -- BlockNote 的 block id，存檔之間不變
  pos      TEXT NOT NULL,       -- 分數索引，插入只寫新的那一列
  content  TEXT NOT NULL,       -- 這個頂層區塊的 JSON（含子區塊），已依 blocks.ts 的形狀檢查過
  md       TEXT NOT NULL,       -- 這一塊自己的 Markdown，給 read_doc 拼整份和修改紀錄顯示前後；嵌入不含標題
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, block_id)
);
```

表的 `rules` 檢查 `content` 是 Aina 接受的形狀、id 和 `block_id` 相同、區塊編號（含子區塊）在整份文件裡不重複；撤銷和倒回寫回的列也要過。`search` 是區塊的純文字。

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `doc.read` | `read_doc` | view | 整份 Markdown、`basis`、每個頂層區塊在 Markdown 裡的起訖位置和 id |
| `doc.replace_span` | `edit_doc` | use | `{ find, replace }`。`find` 必須剛好出現一次。碰到的區塊都 `tx.depend`；文字沒變的區塊沿用原 id、不寫入，所以原樣寫回不留紀錄 |
| `doc.insert_blocks` | `insert_doc` | use | 接在 `afterBlockId`（null 是最前面）後面插入 Markdown；依賴那一塊，它被刪掉就退回 |
| `doc.replace_block` | `replace_doc_block` | use | 用 Markdown 換掉一塊，空字串是刪除（本來就是空段落時不變） |
| `doc.delete_blocks` | `delete_doc_blocks` | use | 刪除幾塊。已經不在的算完成，列在 `missing` |
| `doc.blocks` | 不給 MCP | view | 編輯器讀取：整份的 id 和版本，加上 `since` 之後改過的區塊 JSON；時鐘沒動時只回 `unchanged` |
| `doc.put_blocks` | 不給 MCP | use | 編輯器存檔：`puts: [{ blockId, content?, after? }]`、`deletes`。只送新的、改過的、搬過的區塊；接連的新區塊一起排位置 |

收 Markdown 的動作在 `prepare` 用子程序解析，上限在 `limits.ts`（`rationale.md` 第 131 條）。嵌入的標題在讀取時依讀的人填（第 130 條）。

測試在 `kinds/doc/doc.test.ts`（行為）、`agent-edit.test.ts`（原樣寫回）、`embeds.test.ts`、`markdown-worker.test.ts`和 `kinds/doc/markdown.test.ts`（15-1 實驗搬過來的往返案例）。前端的同步規則在 `web/src/ui/kinds/doc/sync.test.ts` 和 `session.test.ts`。瀏覽器情境是 `web/scripts/verify-doc.ts`。

## 試算表 `sheet`

格子綁穩定的列欄編號，位置由列欄配置算出。和 Univer、xlsx 的位置轉換以及公式改寫等 `15-6`。實作在 `server/src/kinds/sheet/`，表的定義見 `migrations/0001_sheet.sql`：

| 表 | 主鍵 | 內容 |
|---|---|---|
| `_aina_sheet_tabs` | node, tab | 名稱、`pos`、分頁設定（凍結、分頁顏色、格線、預設列高欄寬……，捲動和縮放不存） |
| `_aina_sheet_layout` | node, tab, axis | 列或欄的穩定編號，依顯示順序，以 `[[起點, 個數], …]` 的區段存；`next` 是下一個新編號 |
| `_aina_sheet_cells` | node, tab, row_id, col_id | Univer 的 `ICellData`，樣式內嵌，公式格不含算出的值 |
| `_aina_sheet_merges` | node, tab, 左上的 row_id, col_id | 右下的 row_id、col_id |
| `_aina_sheet_dims` | node, tab, axis, id | 列高、欄寬、隱藏 |
| `_aina_sheet_notes` | node, tab, row_id, col_id | 備註 |
| `_aina_sheet_validations` | node, tab, rule_id | 資料驗證規則，範圍存成編號區段 |
| `_aina_sheet_calc`、`_aina_sheet_calc_state` | | 衍生表：公式算出的值和它對應的版本（rationale 第 94、100 條） |

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `sheet.load` | 無 | view | 網頁載入整張表（Univer 的 `IWorkbookData`），回傳 `basis` 和 `version` |
| `sheet.version` | 無 | view | 這個節點最後被改的版本，網頁每兩秒輪詢 |
| `sheet.apply` | 無 | use | 網頁送一批 Univer mutation 和它們的回讀（rationale 第 99 條）。一批是一個交易、一筆修改。`own` 和 `screen` 讓畫面的下一筆不被自己退回、重送不會寫兩次（第 122 條） |
| `sheet.read` | `read_sheet` | view | 不給 `range` 列出分頁；給 A1 範圍回傳值、公式、合併、備註、底色、驗證、列欄標題和 `basis`；公式算不出來時多一個 `calculation`（rationale 第 117 條） |
| `sheet.edit_range` | `edit_sheet` | use | `{ range: 'B3:D4', values, basis }`，`=` 開頭是公式；寫入後伺服器重算公式 |
| `sheet.edit_structure` | `edit_sheet_structure` | use | `{ op: 'insert' \| 'delete', at: '5' 或 'C', count }` |

位置一律經過 layout 列換成編號，並對 layout 列 `tx.depend`，所以別人插入或刪除列欄後，照舊位置寫入會衝突。刪除列欄時，Univer 不會送出格子的刪除，`apply.ts` 自己 `tx.del` 那些編號上的格子、備註和列欄設定。

`15-9` 的 `undoGuard`（撤銷插入後，消失的列欄編號上還有別人寫的格子）寫成配置表的規則 `noStrandedContent`：配置列改變時，找出不在新配置裡的編號上的格子、備註和合併，有就回傳訊息。撤銷會把它變成 `undo_conflict` 的一項，不需要在撤銷裡另外處理。

必須有的測試：兩人改同一張表的不同格不會互相退回；人插入一列後，Agent 用舊位置寫入被退回；插入一列後別人在新列寫字，撤銷插入被列為衝突；刪除一列後用刪除前的 `basis` 寫那一列的格子被退回。

## 資料庫 `database`

一個資料庫有一張或很多張資料表，每張有自己的欄位、列和檢視（決定 24）。資料表、欄位、資料列、檢視各是一張受追蹤的靜態表，所有資料庫共用。讀寫都先用 `load.ts` 的 `tableIn`、`tableFor` 或 `loadTables` 拿到還在的 `DbTable`，再讀它的內容；拿不到就是不存在或已刪除。值存成列上的 JSON，版本單位是列（決定 03）。實作在 `server/src/kinds/database/`，表的定義見 `migrations/0001_database.sql`，設計的理由在 rationale 第 150–159 和 240–247 條，第二輪的決定在 `docs/decisions/14-database-relations-views.md`。

| 表 | 主鍵 | 內容 |
|---|---|---|
| `_aina_db_columns` | node, column | 名稱、型態、設定（單選和多選的選項，關聯連到的節點 `target`）、`pos` |
| `_aina_db_rows` | node, row | `cells`：`{ column_id: 值 }`，空白的格子不出現；`pos`（`positions.ts`：往上、往下和同一列後面都用數的，所以一直插在同一個地方也不會越來越長） |
| `_aina_db_views` | node, view | 名稱、型態（`table`、`calendar`、`timeline`、`gallery`）、設定（篩選、排序、欄寬、隱藏的欄位、底部小計，加上 `date`、`end`、`cover` 用哪一欄）、`pos` |

型態有 `text`、`number`、`date`、`bool`、`select`、`multi`、`url`、`relation`、`file`。每種型態的合法值、讀法、文字、比較方式和可用的篩選條件都在 `model.ts` 的 `typeSpecs`，加型態就是在 `columnTypes` 和 `typeSpecs` 各加一項，漏掉會編譯不過。`relation` 和 `file` 存編號的陣列，編號代表什麼由 `links.ts` 依讀的人查出來；反向關聯也在那裡算，不存，欄位帶 `inverseOf`，不能寫。`model.ts` 不 import 任何東西，網頁直接用同一份。

表的 `rules`：值符合欄位型態、選項存在、`cells` 沒有不存在的欄位、欄位名稱不重複、改欄位後不留下放不進去的值、至少留一個檢視。撤銷和倒回也要過。

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `database.query` | `query_table` | view | 依欄位名稱篩選、排序、分頁（一次最多 500 列），小計算符合條件的全部列。回傳欄位定義、`rowId`、值和 `basis`。反向關聯一格最多 20 個名稱，多的給 `totals`。`rowIds` 直接讀搜尋找到的列 |
| `database.tables` | `list_tables` | view | 依資料庫分組，每張表的名稱、編號、欄位、選項、關聯、列數，和它在 SQL 裡的寫法 `sql`。APP 以外的呼叫者另有 `views`（編號、名稱、種類，第一個是預設） |
| `database.sql` | `query_sql` | view | 一句唯讀的 SQL，範圍是專案裡看得到的全部資料庫，可以 JOIN。在子程序的記憶體複本上執行（rationale 172–177） |
| `database.write_rows` | `write_rows` | use | `{ rows: [{ rowId?, after?, cells }], deletes, addOptions }`，整批一起成功或退回，牽涉的文字一次最多 500 萬字。用到的欄位都 `tx.depend`。呼叫者看不到的關聯和檔案編號會留在格子裡 |
| `database.write_tables` | `write_tables` | use | 同一個資料庫裡好幾張表的列，照順序寫，整批一起成功或退回。後面的表可以關聯到前面剛新增的列 |
| `database.change_tables` | `change_tables` | use | 新增（連同欄位和彼此的關聯）、改名、移動、複製欄位和檢視、刪除資料表。一次好幾件，一起成功或退回。刪除記下時間，撤銷就全部回來 |
| `database.table_names` | 不給 MCP | view | 只有編號和名稱，網頁的分頁和選單用。省略 `nodeId` 是專案裡看得到的全部 |
| `database.save_rows` | 不給 MCP，只有人能用 | use | 網頁自動儲存用：關聯和檔案的編號照原樣寫入（rationale 250） |
| `database.change_schema` | `change_schema` | use | 新增、改名、改型態、加選項、換整份選項、搬動、刪除欄位，可以一次做好幾件。會清掉值的操作沒帶 `discard: true` 就退回並說明影響幾格；帶了就先建還原點。`dry_run` 只回傳影響 |
| `database.change_view` | `change_view` | use | 新增、改設定、改名、搬動、刪除檢視。最後一個不能刪。`config` 和 `change` 並列，`add` 和 `set` 才收；只送改變的部分，欄寬和小計一欄一欄合併，欄位可以寫名稱。指到不存在的欄位、或版面要的欄位型態不對會被退回 |
| `database.linkable` | 不給 MCP | view | 關聯可以選的列：用打的字搜尋，或一次查最多 5,000 個名稱 |
| `database.rows` | 不給 MCP | view | 網頁讀取：`since` 之後改過的列、欄位、檢視，加上總列數和摘要，用來發現刪除和倒回；沒動時只回 `unchanged` |

指到一張表的動作都收 `table`：名稱或編號。資料庫只有一張表時可以省略；有好幾張又省略會退回並列出名稱。APP 省略時一律是建立時的第一張，編號由節點編號算出來（`firstTableId`）。

新節點由 `load.ts` 的 `initDatabase` 寫入第一張表、預設的三欄和一個檢視，所以每個資料庫都至少有一欄和一個檢視。

測試在 `kinds/database/` 的 `*.test.ts`（關聯和檔案在 `links.test.ts`，檢視在 `views.test.ts`，資料表在 `tables.test.ts`），瀏覽器情境是 `web/scripts/verify-database.ts`、`verify-database-2.ts` 和 `verify-database-tables.ts`，一萬列的時間用 `server/src/testing/database-bench.ts` 量，裝滿時最慢的請求用 `server/src/testing/database-limits-bench.ts` 量。各種上限和理由在 rationale 第 154 條。

## 檔案庫 `files`

已經實作，程式在 `server/src/kinds/files/`，設計理由在 `rationale.md` 第 160–169 條。

不在樹上，不加進 `nodeKinds`。表的 `node()` 回傳 `null`。檔案本體依內容雜湊存在 `data/projects/<id>/blobs/<sha256>`，寫入後不改，也不刪。清單是受追蹤的列，還原點只認清單加 blobs。`data/workspaces/<id>/files/` 是 M3 攤開給 runner 的副本，還沒做。

| 表 | 主鍵 | 內容 |
|---|---|---|
| `_aina_files` | `file_id` | `folder`（邏輯資料夾，`''` 是最上層）、`name`、`version`（目前版本）、`tags`、`deleted_at` |
| `_aina_file_versions` | `file_id, version` | `sha256`、`size`、`mime`（依內容判斷）、`created_at`、`created_by`。加了就不改 |

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `files.list` | `list_files` | view | 依資料夾、檔名和標籤找；`deleted: true` 列垃圾桶；`since` 沒變就只回 `unchanged` |
| `files.get` | `get_file` | view | 一個檔案和它的所有版本 |
| `files.download_url` | `get_download_url` | view | 15 分鐘的下載網址。`curl: true` 改回一行可以直接執行的 curl 指令（取代網址），不會覆寫目前資料夾裡同名的檔案。Agent 自己解析內容 |
| `files.upload_url` | `create_upload_url` | use | 只能用一次的上傳網址（`curl: true` 改回 curl 指令），15 分鐘內要開始用。只能傳到指定的資料夾和檔名，不能讀 |
| `files.start_upload`、`files.cancel_upload` | 沒有 | use | 網頁的分段上傳 |
| `files.upload` | 沒有 | use | 收齊後由 HTTP 轉接器呼叫：`prepare` 驗內容、放進 `blobs/`，`run` 寫清單列 |
| `files.restore_version` | `restore_file_version` | use | 把舊版的內容加成最新的一版 |
| `files.rename`、`files.move`、`files.move_folder`、`files.tag` | `rename_file`、`move_files`、`move_folder`、`tag_files` | use | |
| `files.delete`、`files.restore` | `delete_files`、`restore_files` | use | 移到垃圾桶和放回來 |

本體走自己的路由（`adapters/files.ts`），不經過動作：

| 路由 | 用途 |
|---|---|
| `GET /api/files/content/:projectId/:fileId/:version` | 登入或 token 讀一個版本。加 `?download` 一定下載 |
| `PUT /api/files/uploads/:projectId/:uploadId?offset=N` | 送一段。送空的一段等於問收到多少 |
| `GET /api/files/get/:token` | 有期限的下載網址 |
| `PUT /api/files/put/:projectId/:uploadId/:secret` | 一次性的上傳網址 |

伺服器裡的程式（例如之後的匯入）用 `ctx.services.files.read(handle, { fileId, version? }, { maxBytes })` 讀一個版本，拿到雜湊、大小、型別、不會變的路徑和 `stream()`。超過 `maxBytes` 就拒絕，不截斷。解析別人上傳的內容要放進 `isolate/` 的子程序。

## 不做

依 `03-design-corrections.md`：不做解析器、OCR、`read_document`、`get_page_image`、`reparse_file`，不搜尋檔案內容和圖片文字。

## 網頁 `app`

在樹上，但程式和建置結果不在節點裡。設計見 `docs/decisions/13-apps-static.md`，理由在 rationale 第 220–235 條。`kinds/app/` 只有動作和表，做事的在 `server/src/apps/`。

| 表 | 主鍵 | 內容 |
|---|---|---|
| `_aina_apps` | `node_id` | `dir`（repo 裡的資料夾名稱，建立後不改）、`live`（上線的建置，沒上線是 null） |
| `_aina_app_repo` | `branch` | `head`：main 指到哪個 commit。git 的 ref 跟著它，不是反過來 |

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `apps.get` | `get_app` | view | repo、資料夾、寫法、最近一次建置、版本、上線版、執行時的錯誤。呼叫者有開發權限時，順便放進範本、補建漏掉的版本 |
| `apps.go_live` | `publish_app` | develop | 把最新一版上線，或用 `number` 換回舊版（決定 54）。上不了線時在最新一版留下說明，請擁有者按。畫面只顯示最新的請求，那一版或更新的版本上線後就不再顯示 |
| `apps.ignore_request` | 沒有，只有人能用 | owner | 忽略這一版和更早版本的上線請求。版本還在，仍然可以上線，AI 夥伴也可以再請一次 |
| `apps.publish` | 沒有，只有人能用 | owner | 上線、換回舊版（`buildId`），或下線（`null`） |
| `apps.set_reach`、`apps.set_auto_publish` | 沒有，只有人能用 | owner | 開或關 APP 能連的一個位址；AI 夥伴的新版要不要自動上線 |
| `apps.notices`、`apps.dismiss_notice` | 沒有，只有人能用 | owner | 還沒看過的上線通知 |
| `apps.versions` | 沒有，網頁用 | view | 節點最後改變的版本。`ifThere` 裡看不到或已刪除的是 `null`，不影響其他節點 |

建置和執行錯誤在 `log.db` 的 `app_builds`、`app_errors`，倒回時不變。

測試在 `apps/build.test.ts`（惡意的建置輸入）、`apps/git.test.ts`（真的 git）、`adapters/apps.test.ts`（標頭、憑證、範圍、上線、倒回）。瀏覽器情境是 `web/scripts/verify-apps.ts`（流程和惡意 APP）、`verify-app-sdk.ts`（SDK 的每一種讀寫）和 `verify-app-frame.ts`（節點的畫面）。
