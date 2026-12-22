-- 網頁的網址：<label> 是子網域的那一段。收到請求時還不知道是哪個專案，所以放在這裡。
CREATE TABLE app_hosts (
  label      TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL UNIQUE
);

-- 登入的人開一個網頁：先是一次性的代碼，換成只在那個網址有效的 session。登入結束就一起消失。
CREATE TABLE app_sessions (
  hash       TEXT PRIMARY KEY,                   -- sha256(代碼或 cookie)
  stage      TEXT NOT NULL CHECK (stage IN ('code', 'session')),
  state_hash TEXT,                               -- 代碼：開始登入的那個瀏覽器的 state
  login_id   TEXT NOT NULL REFERENCES logins(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  label      TEXT NOT NULL REFERENCES app_hosts(label),
  build_id   TEXT,                               -- 預覽的那一次建置；NULL 是上線的版本
  expires_at TEXT NOT NULL
);
CREATE INDEX app_sessions_login ON app_sessions(login_id);
CREATE INDEX app_sessions_expires ON app_sessions(expires_at);
