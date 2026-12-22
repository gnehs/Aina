-- 每個 APP 在檔案庫裡自己的資料夾。檔案的資料夾只是一段文字，這裡記著它現在在哪裡，搬走或改名時一起更新。
CREATE TABLE _aina_app_folders (
  folder_id TEXT PRIMARY KEY,                    -- 自己的編號，不用節點編號：寫入的回應會列出主鍵
  node_id   TEXT NOT NULL,                       -- APP 的節點
  folder    TEXT NOT NULL,                       -- 和 _aina_files.folder 同樣的寫法，不會是最上層
  _rev      INTEGER NOT NULL
);
-- 一個 APP 只有一個，由表的規則檢查：撤銷把舊的寫回來時才說得出為什麼不行。
CREATE INDEX _aina_app_folders_node ON _aina_app_folders (node_id);
