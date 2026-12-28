-- 全文索引只留詞，不再另存一份內文，也不再記每一筆屬於哪一列：那些欄位在 FTS5 裡沒有索引，
-- 每次寫入都要讀過整個專案的索引，才找得到要拿掉的那一筆。
CREATE TABLE _aina_fts_rows (
  id      INTEGER PRIMARY KEY,                   -- _aina_fts 的 rowid
  tbl     TEXT NOT NULL,
  row_key TEXT NOT NULL,                         -- 主鍵的 JSON，和修改紀錄的 row_key 相同
  node_id TEXT,                                  -- NULL = 不屬於任何節點的列，例如檔案
  UNIQUE (tbl, row_key)
);
INSERT INTO _aina_fts_rows (id, tbl, row_key, node_id) SELECT rowid, tbl, row_key, node_id FROM _aina_fts;

CREATE VIRTUAL TABLE _aina_fts_words USING fts5(
  body,
  content = '',
  contentless_delete = 1,
  tokenize = 'unicode61'
);
-- 舊索引存的就是切好的詞，不用再切一次。
INSERT INTO _aina_fts_words (rowid, body) SELECT rowid, body FROM _aina_fts;
DROP TABLE _aina_fts;
ALTER TABLE _aina_fts_words RENAME TO _aina_fts;
