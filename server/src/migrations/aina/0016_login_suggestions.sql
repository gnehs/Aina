-- AI 夥伴推薦 APP 的某個連接用密碼管理器的哪一項（決定 65）。只是推薦，什麼都不給：要人按了才記進 app_logins。
CREATE TABLE app_login_suggestions (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- 和 app_logins 相同。each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 推薦時宣告的網址和欄位，不同就不顯示
  fields     TEXT NOT NULL,
  secret_id  TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  note       TEXT NOT NULL,  -- AI 夥伴給人看的一句話
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_login_suggestions_project ON app_login_suggestions(project_id);
CREATE INDEX app_login_suggestions_secret ON app_login_suggestions(secret_id);
