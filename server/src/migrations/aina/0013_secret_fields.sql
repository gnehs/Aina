-- 密碼管理器改成通用的（決定 65）：四種類型、自己加的欄位、不限網站的項目、AI 夥伴能不能用。
-- sealed 的內容不能在這裡改，因為 migration 沒有主金鑰：舊的格式留著，讀的時候才認（actions/secrets.ts）。
--
-- CHECK 只能靠重建表來改。secret_uses 和 app_logins 用 ON DELETE CASCADE 指著 secrets，直接刪掉舊表會連它們的
-- 列一起刪。所以三張都先抄好，先丟子表再丟母表，最後改名；改名時 SQLite 會一起改指向它的外鍵。
CREATE TABLE secrets_new (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  kind       TEXT NOT NULL CHECK (kind IN ('login', 'identity', 'custom', 'key')),
  name       TEXT NOT NULL,
  sites      TEXT,                               -- JSON：能用的網站。NULL：不限
  agents     INTEGER NOT NULL CHECK (agents IN (0, 1)),  -- AI 夥伴能不能用。0：對他們等於不存在
  header     TEXT NOT NULL,                      -- 只有 key 用：放在哪個標頭
  prefix     TEXT NOT NULL,                      -- 只有 key 用：前面加的字，例如 'Bearer '
  sealed     TEXT NOT NULL,                      -- store/vault.ts：欄位的名稱、種類和內容
  filled_by  TEXT NOT NULL REFERENCES users(id), -- 誰填了隱藏的內容。不限網站時，只有他能同意新的網站
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK ((user_id IS NULL) <> (project_id IS NULL)),
  CHECK (kind <> 'key' OR sites IS NOT NULL)
) WITHOUT ROWID;
-- 舊的帳號密碼是只給 APP 用的，所以升級後 AI 夥伴還是看不到。
INSERT INTO secrets_new
  SELECT id, user_id, project_id, kind, name, sites, kind = 'key', header, prefix, sealed, updated_by, updated_by, updated_at
  FROM secrets;

CREATE TABLE secret_uses_new (
  id        INTEGER PRIMARY KEY,
  secret_id TEXT NOT NULL REFERENCES secrets_new(id) ON DELETE CASCADE,
  at        TEXT NOT NULL,
  by        TEXT NOT NULL,                       -- JSON：哪個 Agent、哪個自動化或哪個 APP
  host      TEXT NOT NULL,                       -- 讀文字欄位時是空字串
  method    TEXT NOT NULL,                       -- HTTP 的方法，或 fill（填進網頁）、read（讀文字欄位）
  result    TEXT NOT NULL,                       -- 狀態碼、ok，或失敗的代號
  fields    TEXT NOT NULL                        -- JSON：用了哪些欄位的名稱
);
INSERT INTO secret_uses_new SELECT id, secret_id, at, by, host, method, result, '[]' FROM secret_uses;

CREATE TABLE app_logins_new (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 選的時候畫面上寫的網址，不同就不能用
  fields     TEXT NOT NULL,  -- JSON：選的時候 APP 要的欄位，不同就不能用
  secret_id  TEXT NOT NULL REFERENCES secrets_new(id) ON DELETE CASCADE,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
INSERT INTO app_logins_new
  SELECT node_id, project_id, connection, holder, url, '["username","password"]', secret_id, updated_by, updated_at
  FROM app_logins;

DROP TABLE secret_uses;
DROP TABLE app_logins;
DROP TABLE secrets;
ALTER TABLE secrets_new RENAME TO secrets;
ALTER TABLE secret_uses_new RENAME TO secret_uses;
ALTER TABLE app_logins_new RENAME TO app_logins;
CREATE UNIQUE INDEX secrets_of_user ON secrets (user_id, name) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX secrets_of_project ON secrets (project_id, name) WHERE project_id IS NOT NULL;
CREATE INDEX secret_uses_of ON secret_uses (secret_id, id);
CREATE INDEX app_logins_project ON app_logins(project_id);
CREATE INDEX app_logins_secret ON app_logins(secret_id);

-- 不限網站的項目，人同意過 AI 夥伴填隱藏欄位的網站。
CREATE TABLE secret_hosts (
  secret_id TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  origin    TEXT NOT NULL,                       -- 含協定和埠，例如 https://www.example.com
  agreed_by TEXT NOT NULL REFERENCES users(id),
  at        TEXT NOT NULL,
  PRIMARY KEY (secret_id, origin)
) WITHOUT ROWID;
