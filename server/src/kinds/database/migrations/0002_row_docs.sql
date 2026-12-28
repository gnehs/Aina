-- 資料列的內文：哪一列的內文是哪一個文件節點（決定 81）。
CREATE TABLE _aina_row_docs (
  node_id TEXT NOT NULL,                         -- 資料庫
  row_id  TEXT NOT NULL,
  doc_id  TEXT NOT NULL UNIQUE,                  -- 內文是一般的文件節點，在資料庫節點底下
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, row_id)
);
