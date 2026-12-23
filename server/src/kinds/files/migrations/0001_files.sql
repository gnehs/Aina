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

-- 每個 APP 在檔案庫裡自己的資料夾。檔案的資料夾只是一段文字，這裡記著它現在在哪裡，搬走或改名時一起更新。
CREATE TABLE _aina_app_folders (
  folder_id TEXT PRIMARY KEY,                    -- 自己的編號，不用節點編號：寫入的回應會列出主鍵
  node_id   TEXT NOT NULL,                       -- APP 的節點
  folder    TEXT NOT NULL,                       -- 和 _aina_files.folder 同樣的寫法，不會是最上層
  _rev      INTEGER NOT NULL
);
-- 一個 APP 只有一個，由表的規則檢查：撤銷把舊的寫回來時才說得出為什麼不行。
CREATE INDEX _aina_app_folders_node ON _aina_app_folders (node_id);
