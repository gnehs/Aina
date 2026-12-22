-- 檔案庫。清單是這兩張表，檔案本體在專案資料夾的 blobs/<sha256>，寫入後不改。
CREATE TABLE _aina_files (
  file_id    TEXT PRIMARY KEY,
  folder     TEXT NOT NULL,                      -- 邏輯資料夾，'' 是最上層，子資料夾用 / 分隔。磁碟上沒有這個路徑
  name       TEXT NOT NULL,
  version    INTEGER NOT NULL,                   -- 目前的版本，一定有對應的 _aina_file_versions
  tags       TEXT NOT NULL,                      -- 標籤的 JSON 陣列
  deleted_at TEXT,
  _rev       INTEGER NOT NULL
);
CREATE INDEX _aina_files_place ON _aina_files (folder, name);

-- 每次上傳或取回舊版加一列，加了就不改。
CREATE TABLE _aina_file_versions (
  file_id    TEXT NOT NULL,
  version    INTEGER NOT NULL,
  sha256     TEXT NOT NULL,                      -- blobs/ 裡的檔名
  size       INTEGER NOT NULL,
  mime       TEXT NOT NULL,                      -- 由內容判斷（core/filetype.ts），不是用戶端說的
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,                      -- 上傳的人或 Agent 當時的名字，JSON
  _rev       INTEGER NOT NULL,
  PRIMARY KEY (file_id, version)
);
