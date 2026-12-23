-- 資料庫：資料表、欄位、資料列、檢視各一張靜態的表，所有資料庫共用。值以 JSON 存在列上，版本單位是列（決定 03）。
CREATE TABLE _aina_db_tables (                   -- 一個資料庫有一張或很多張（決定 24）
  table_id   TEXT PRIMARY KEY,                   -- tbl_…，整個伺服器不重複，關聯只存這個編號
  node_id    TEXT NOT NULL,
  name       TEXT NOT NULL,                      -- 同一個資料庫裡，還在的表不能同名
  pos        TEXT NOT NULL,                      -- 分數索引，分頁的順序
  deleted_at TEXT,                               -- 軟刪除；欄位、列和檢視留著，復原時一起回來
  _rev       INTEGER NOT NULL
);
CREATE INDEX _aina_db_tables_node ON _aina_db_tables(node_id);

CREATE TABLE _aina_db_columns (
  node_id   TEXT NOT NULL,
  column_id TEXT NOT NULL,
  table_id  TEXT NOT NULL DEFAULT '',
  name      TEXT NOT NULL,                       -- 同一張表裡不能重複，Agent 用名稱指定
  type      TEXT NOT NULL,                       -- kinds/database/model.ts 的 columnTypes
  config    TEXT NOT NULL,                       -- JSON：選項、關聯連到哪張表等，看型態；沒有就是 {}
  pos       TEXT NOT NULL,                       -- 分數索引，欄的順序
  _rev      INTEGER NOT NULL,
  PRIMARY KEY (node_id, column_id)
);
CREATE INDEX _aina_db_columns_table ON _aina_db_columns(node_id, table_id, column_id);

CREATE TABLE _aina_db_rows (
  node_id  TEXT NOT NULL,
  row_id   TEXT NOT NULL,
  table_id TEXT NOT NULL DEFAULT '',
  pos      TEXT NOT NULL,                        -- 分數索引，沒有排序時的順序
  cells    TEXT NOT NULL,                        -- JSON：{ column_id: 值 }，空白的格子不出現
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, row_id)
);
-- 一次只讀一張表的列。結尾的 row_id 讓順序直接從索引來。
CREATE INDEX _aina_db_rows_table ON _aina_db_rows(node_id, table_id, row_id);

CREATE TABLE _aina_db_views (
  node_id  TEXT NOT NULL,
  view_id  TEXT NOT NULL,
  table_id TEXT NOT NULL DEFAULT '',
  name     TEXT NOT NULL,
  type     TEXT NOT NULL,                        -- kinds/database/model.ts 的檢視型態
  config   TEXT NOT NULL,                        -- JSON：篩選、排序、欄寬、隱藏欄、底部小計
  pos      TEXT NOT NULL,
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, view_id)
);
