-- AI 夥伴自己上線 APP（決定 54）。
-- 從什麼時候起推上去的版本會自動上線。空的：每次都要擁有者自己按。現有的專案從升級的這一刻開始。
ALTER TABLE projects ADD COLUMN apps_live_from TEXT;
UPDATE projects SET apps_live_from = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- 一個 APP 連不連得到一個位址，外部網站和後端的服務共用。沒有列就是連不到。
CREATE TABLE app_reach (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  address    TEXT NOT NULL,  -- http(s)://主機[:埠]
  open       INTEGER NOT NULL CHECK (open IN (0, 1)),
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, address)
);
CREATE INDEX app_reach_project ON app_reach(project_id);
-- 只有現在的擁有者同意過的才算數，和升級前一樣。
INSERT OR IGNORE INTO app_reach (node_id, project_id, address, open, at)
  SELECT c.node_id, c.project_id,
    CASE c.kind WHEN 'site' THEN 'https://' || c.target ELSE json_extract(c.detail, '$[0]') END, 1, c.at
  FROM app_consents c JOIN projects p ON p.id = c.project_id AND p.owner_id = c.agreed_by;
DROP TABLE app_consents;

-- 擁有者還沒看過的上線通知，一個 APP 最多一則。
CREATE TABLE app_notices (
  node_id    TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  build_id   TEXT NOT NULL,
  number     INTEGER NOT NULL,
  before     TEXT,           -- 換掉的那個建置。第一次上線是 NULL
  message    TEXT NOT NULL,
  by         TEXT NOT NULL,  -- JSON：上線的 AI 夥伴
  opened     TEXT NOT NULL,  -- JSON：還沒看過的新增位址
  at         TEXT NOT NULL
);
CREATE INDEX app_notices_project ON app_notices(project_id);

-- 貼金鑰時 aina.json 宣告能不能寫。write 是貼的人選的。
ALTER TABLE app_keys ADD COLUMN declared_write INTEGER NOT NULL DEFAULT 0 CHECK (declared_write IN (0, 1));
UPDATE app_keys SET declared_write = write;
