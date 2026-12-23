-- 擁有者同意一個 APP 可以連到哪裡（決定 46）。不在專案裡，所以撤銷和倒回都碰不到。
CREATE TABLE app_consents (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind       TEXT NOT NULL CHECK (kind IN ('site', 'connect')),
  target     TEXT NOT NULL,  -- site：主機名稱。connect：連接名稱
  detail     TEXT NOT NULL,  -- site：空字串。connect：固定順序的 JSON，任何一項變了就不算同意
  agreed_by  TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, kind, target)
);
CREATE INDEX app_consents_project ON app_consents(project_id);
