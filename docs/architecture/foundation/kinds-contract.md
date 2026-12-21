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

接上底座要改三個共用檔，各加一行：

1. `server/src/core/kinds.ts` 的 `nodeKinds`：在樹上的 kind 加名字。doc、sheet、database 已經在裡面。檔案庫不在樹上，不加。
2. `server/src/registry.ts` 的 `trackedTables`：每張表加 `eraseTable(table)`。撤銷靠它找表，`tables.test.ts` 靠它比對 migration 建出來的欄位。
3. `server/src/registry.ts` 的 `actions`：每個動作加一行。`registry.test.ts` 會掃 `kinds/**/actions.ts`，漏加會失敗。加進去之後，每個動作自動跑契約測試：範例要通過 schema、HTTP 和 MCP 各跑一次、沒權限和不存在的回應位元組相同。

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
- `node(row)` 回傳這一列屬於哪個節點，可見範圍和撤銷都靠它。屬於整個專案、不在樹上的列（檔案庫）回傳 `null`。
- 用位置或文字定位時，定位函式要呼叫 `tx.depend(table, key)` 登記依賴。每種有位置定位的 kind 必須附一個「結構改變後用舊位置寫入被退回」的測試。
- 不能 import 別的 kind。
- 介面文字放 `server/src/core/text.ts`。
- 資料一定要成立的條件寫在 `defineTable` 的 `rules`，不要只在動作裡檢查。撤銷把舊值寫回去時不經過你的動作，只經過 committer，所以只寫在動作裡的規則會被撤銷繞過（樹的「不能有環」就是這樣出過事）。規則宣告在「哪張表的改變會破壞它」那張表上，寫法見 `usage.md` 的「表的規則」和 `server/src/core/nodes.ts`。
- 刪除就用 `tx.del`。committer 留下刪除時的版本，用刪除前的 `basis` 寫回同一個主鍵會被退回；倒回時清空，因為 `floor` 已經涵蓋。
- 寫入動作的輸入 schema 一定要有 `basis: BasisSchema`，沒有會編譯不過，契約測試也會擋。

每個動作自動跑的契約測試（`registry.test.ts`，不用自己列）：範例通過 schema；HTTP 和 MCP 各跑一次不回 500；沒權限和不存在的回應逐位元組相同；寫入動作少了 `basis` 被 schema 退回、`basis` 比時鐘新回 `invalid`；Agent 把範例裡的節點 id 換成隱藏節點和公開節點、`changeId` 換成動過隱藏節點的修改、`groupId` 換成它的組、`pointId` 換成隱藏前的還原點、`query` 換成隱藏節點的標題，HTTP 和 MCP 的任何回應都不能出現那個標題；角色超過 Agent 上限的動作不在它的工具表。範例裡的節點 id 要用 `nd_` 開頭，探測才找得到它。

## 文件 `doc`

依 `docs/decisions/15-1-blocknote-markdown.md`：以 BlockNote JSON 為準，Markdown 是衍生的，每個頂層區塊一列。

```sql
CREATE TABLE _aina_doc_blocks (
  node_id  TEXT NOT NULL,
  block_id TEXT NOT NULL,       -- BlockNote 的 block id，存檔之間不變
  pos      TEXT NOT NULL,       -- 分數索引（core/positions.ts），插入不搬動其他區塊
  content  TEXT NOT NULL,       -- 這個頂層區塊的 BlockNote JSON（含子區塊）
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, block_id)
);
```

```ts
defineTable({ name: '_aina_doc_blocks', key: ['node_id', 'block_id'], node: r => r.node_id,
              columns: …, search: r => plainTextOf(r.content) })
```

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `doc.read` | `read_doc` | view | 回傳 Markdown、`basis`、每個頂層區塊在 Markdown 裡的起訖位置 |
| `doc.replace_span` | `edit_doc` | use | `{ nodeId, find, replace, basis }`。`find` 必須剛好出現一次。`findSpan` 對命中的區塊呼叫 `tx.depend`，只重新解析碰到的區塊，內容沒變的區塊沿用原 id |
| `doc.put_blocks` | 不給 MCP | use | 網頁編輯器逐段自動儲存：`{ nodeId, blocks: [{ blockId, pos, content }], deleted: [blockId], basis }` |

必須有的測試：Agent 用舊版本改人剛改過的段落被退回；同樣的舊版本改另一段通過；在一段前面插入新段落，原本那段的 id 不變。

## 試算表 `sheet`

格子綁穩定的列欄編號，位置由列欄配置算出。和 Univer、xlsx 的位置轉換以及公式改寫等 `15-6`。

```sql
CREATE TABLE _aina_sheet_tabs (
  node_id TEXT NOT NULL, tab_id TEXT NOT NULL,
  name    TEXT NOT NULL, pos TEXT NOT NULL,
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id)
);
CREATE TABLE _aina_sheet_layout (        -- 每個分頁一列：列欄的順序
  node_id TEXT NOT NULL, tab_id TEXT NOT NULL,
  rows    TEXT NOT NULL,                 -- JSON：列編號陣列，依顯示順序
  cols    TEXT NOT NULL,                 -- JSON：欄編號陣列
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id)
);
CREATE TABLE _aina_sheet_cells (
  node_id TEXT NOT NULL, tab_id TEXT NOT NULL,
  row_id  TEXT NOT NULL, col_id TEXT NOT NULL,
  value   TEXT NOT NULL,                 -- JSON CellValue
  format  TEXT,                          -- JSON CellFormat
  note    TEXT,
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, row_id, col_id)
);
CREATE TABLE _aina_sheet_merges (
  node_id TEXT NOT NULL, tab_id TEXT NOT NULL, merge_id TEXT NOT NULL,
  top_row TEXT NOT NULL, left_col TEXT NOT NULL, bottom_row TEXT NOT NULL, right_col TEXT NOT NULL,
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, merge_id)
);
```

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `sheet.read` | `read_sheet` | view | `{ nodeId, tab, range }`，回傳值、格式、合併和 `basis` |
| `sheet.edit_range` | `edit_sheet` | use | `{ nodeId, tab, range: 'B3:D4', values, basis }`。`addressRange` 把 A1 轉成穩定編號，並對該分頁的 layout 列呼叫 `tx.depend` |
| `sheet.insert_rows` / `sheet.delete_rows`（欄同理） | `edit_sheet_structure` | use | 改 layout 列，刪除時一併 `tx.del` 該列的格子 |

`15-9` 的 `undoGuard`（撤銷插入後，消失的列欄編號上還有別人寫的格子）寫成配置表的規則：配置列改變時，用 `read.list(cellsTable, { node_id, tab_id })` 找出不在新配置裡的編號上的格子，有就回傳訊息。撤銷會把它變成 `undo_conflict` 的一項，不需要在撤銷裡另外處理。

必須有的測試：兩人改同一張表的不同格不會互相退回；人插入一列後，Agent 用舊位置寫入被退回；插入一列後別人在新列寫字，撤銷插入被列為衝突；刪除一列後用刪除前的 `basis` 寫那一列的格子被退回。

## 資料庫 `database`

列存成受追蹤的資料列，欄位定義也各是一列。建議值存成 JSON，查詢用 `json_extract`，這樣所有列都走同一張靜態的表、同一套 committer。若改成每個資料庫一張實體表（`t_<nodeId>`），要先擴充 `TableResolver` 支援動態的表名，這是對底座的變更，要在 `rationale.md` 記一筆。

```sql
CREATE TABLE _aina_db_columns (
  node_id   TEXT NOT NULL, column_id TEXT NOT NULL,
  name      TEXT NOT NULL,
  type      TEXT NOT NULL,             -- text | number | date | bool | select | multi | url | file | relation
  config    TEXT,                      -- JSON
  pos       TEXT NOT NULL,
  _rev      INTEGER NOT NULL,
  PRIMARY KEY (node_id, column_id)
);
CREATE TABLE _aina_db_rows (
  node_id TEXT NOT NULL, row_id TEXT NOT NULL,
  pos     TEXT NOT NULL,
  cells   TEXT NOT NULL,               -- JSON：{ column_id: value }
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, row_id)
);
```

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `database.query` | `query_table` | view | 依欄位名稱篩選和排序，回傳列、欄位定義和 `basis` |
| `database.write_rows` | `write_rows` | use | `{ nodeId, rows: [{ rowId?, cells: { 欄位名稱: 值 } }], basis }`。欄位名稱轉成 column_id 時對欄位定義列呼叫 `tx.depend` |
| `database.change_schema` | `change_schema` | develop | 新增、改名、刪除欄位。刪除欄位前建還原點 |

必須有的測試：兩人改不同列互不退回；欄位被改名或刪除後，用舊名稱寫入被退回。

## 檔案庫 `files`

不在樹上，不加進 `nodeKinds`。表的 `node()` 回傳 `null`。檔案本體依內容雜湊存在 `data/projects/<id>/blobs/<sha256>`，寫入後不改。清單是受追蹤的列，還原點只認清單加 blobs。`data/workspaces/<id>/files/` 是 M3 攤開給 runner 的副本，這一輪不做。

```sql
CREATE TABLE _aina_files (
  file_id    TEXT NOT NULL PRIMARY KEY,
  path       TEXT NOT NULL,            -- 邏輯資料夾
  name       TEXT NOT NULL,
  version    INTEGER NOT NULL,         -- 同名上傳成為新版本
  prev_id    TEXT,
  blob       TEXT NOT NULL,            -- sha256
  size       INTEGER NOT NULL,
  mime       TEXT NOT NULL,            -- 依內容判斷，不依副檔名
  tags       TEXT,                     -- JSON 陣列
  deleted_at TEXT,
  _rev       INTEGER NOT NULL
);
```

```ts
defineTable({ name: '_aina_files', key: ['file_id'], node: () => null, columns: …,
              search: r => `${r.name} ${tagsOf(r)}` })   // 依 03：只搜名稱和標籤
```

| 動作 | MCP 工具 | 角色 | 說明 |
|---|---|---|---|
| `files.list` | `list_files` | view | |
| `files.download_url` | `get_download_url` | view | 有期限的下載網址，Agent 自己解析內容 |
| `files.upload` | `create_upload_url` | use | 分段上傳，寫 blob 在交易外（`prepare` 階段），清單列在交易內 |

blob 的寫入在交易外，這一輪的 `defineAction` 沒有 `prepare`。檔案庫的子代理要加它，形狀照候選 1 的 `prepare(handle, input) → Promise<P>`，結果交給同步的 `run`。這是對 `actions/define.ts` 的擴充，要在 `rationale.md` 記一筆。

## 不做

依 `03-design-corrections.md`：不做解析器、OCR、`read_document`、`get_page_image`、`reparse_file`，不搜尋檔案內容和圖片文字。
