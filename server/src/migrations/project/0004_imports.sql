-- 從檔案匯入的節點記得自己的來源，介面才能連回原檔，也才能再看一次當時沒帶過來的東西。
CREATE TABLE _aina_imports (
  node_id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,                         -- 檔案庫裡的原檔。之後被刪除時這裡不變
  version INTEGER NOT NULL,                      -- 匯入的是哪一版
  name    TEXT NOT NULL,                         -- 當時的檔名
  at      TEXT NOT NULL,
  lost    TEXT NOT NULL,                         -- 沒帶過來的東西，JSON 陣列
  _rev    INTEGER NOT NULL
);
