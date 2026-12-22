-- 資料庫：欄位、資料列、檢視各一張靜態的表，所有資料庫共用。值以 JSON 存在列上，版本單位是列（決定 03）。
CREATE TABLE _aina_db_columns (
  node_id   TEXT NOT NULL,
  column_id TEXT NOT NULL,
  name      TEXT NOT NULL,                       -- 同一個資料庫裡不能重複，Agent 用名稱指定
  type      TEXT NOT NULL,                       -- kinds/database/model.ts 的 columnTypes
  config    TEXT NOT NULL,                       -- JSON：單選和多選的 { options: [{ id, name, color }] }，其他型態是 {}
  pos       TEXT NOT NULL,                       -- 分數索引，欄的順序
  _rev      INTEGER NOT NULL,
  PRIMARY KEY (node_id, column_id)
);

CREATE TABLE _aina_db_rows (
  node_id TEXT NOT NULL,
  row_id  TEXT NOT NULL,
  pos     TEXT NOT NULL,                         -- 分數索引，沒有排序時的順序
  cells   TEXT NOT NULL,                         -- JSON：{ column_id: 值 }，空白的格子不出現
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, row_id)
);

CREATE TABLE _aina_db_views (
  node_id TEXT NOT NULL,
  view_id TEXT NOT NULL,
  name    TEXT NOT NULL,
  type    TEXT NOT NULL,                         -- 目前只有 'table'
  config  TEXT NOT NULL,                         -- JSON：篩選、排序、欄寬、隱藏欄、底部小計
  pos     TEXT NOT NULL,
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, view_id)
);
