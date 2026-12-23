-- 人貼給 APP 連接用的金鑰（決定 28）。內容用主金鑰加密。不在專案裡，所以撤銷和倒回都碰不到。
CREATE TABLE app_keys (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 貼上時畫面上寫的網址、標頭和前綴，任何一項不同就不能用
  header     TEXT NOT NULL,
  prefix     TEXT NOT NULL,
  write      INTEGER NOT NULL CHECK (write IN (0, 1)),  -- 貼的時候畫面上寫能不能修改
  sealed     TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_keys_project ON app_keys(project_id);
