-- 密碼管理器（決定 65）。帳號密碼和金鑰放在同一張表：帳號和密碼一起加密在 sealed，header 和 prefix 是空字串。
ALTER TABLE secrets ADD COLUMN kind TEXT NOT NULL DEFAULT 'key' CHECK (kind IN ('key', 'login'));

-- APP 的哪個連接用哪一組帳號密碼登入。只記選了誰，沒有內容；那一組刪掉時一起刪。
CREATE TABLE app_logins (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 選的時候畫面上寫的網址，不同就不能用
  secret_id  TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_logins_project ON app_logins(project_id);
CREATE INDEX app_logins_secret ON app_logins(secret_id);
