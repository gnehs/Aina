CREATE TABLE users (
  id               TEXT PRIMARY KEY,             -- usr_<ulid>
  name             TEXT NOT NULL,
  is_admin         INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),  -- decide() 從不讀這欄
  notes_project_id TEXT NOT NULL UNIQUE,         -- 每個帳號建立時就有一個筆記區
  disabled_at      TEXT,
  created_at       TEXT NOT NULL
);

CREATE TABLE agents (
  id                  TEXT PRIMARY KEY,          -- agt_<ulid>
  owner_id            TEXT NOT NULL REFERENCES users(id),
  name                TEXT NOT NULL,
  can_create_projects INTEGER NOT NULL DEFAULT 0 CHECK (can_create_projects IN (0, 1)),
  revoked_at          TEXT,
  created_at          TEXT NOT NULL
);

CREATE TABLE tokens (
  id         TEXT PRIMARY KEY,                   -- tok_<ulid>
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  hash       TEXT NOT NULL UNIQUE,               -- sha256(token)，原文不存
  name       TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE token_projects (                    -- 沒有列 = 不限定專案
  token_id   TEXT NOT NULL REFERENCES tokens(id),
  project_id TEXT NOT NULL,
  PRIMARY KEY (token_id, project_id)
);

CREATE TABLE projects (
  id               TEXT PRIMARY KEY,             -- prj_<ulid>；資料夾 data/projects/<id>
  name             TEXT NOT NULL,
  owner_id         TEXT NOT NULL REFERENCES users(id),
  flavor           TEXT NOT NULL CHECK (flavor IN ('normal', 'notes')),
  lifecycle        TEXT NOT NULL CHECK (lifecycle IN ('draft', 'active', 'retired')),
  created_by_agent TEXT REFERENCES agents(id),
  retired_at       TEXT,
  created_at       TEXT NOT NULL,
  CHECK (flavor = 'normal' OR lifecycle = 'active')
);
CREATE INDEX projects_owner ON projects(owner_id);

CREATE TABLE grants (                            -- 擁有者不需要列，由 projects.owner_id 推出
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('user', 'agent')),
  subject_id   TEXT NOT NULL,
  project_id   TEXT NOT NULL REFERENCES projects(id),
  role         TEXT NOT NULL CHECK (role IN ('view', 'use', 'develop')),
  granted_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (subject_kind, subject_id, project_id)
);
CREATE INDEX grants_project ON grants(project_id);

-- 改 aina.db 的平台動作（建立、退休、復職）在同一個交易寫這裡，再搬到該專案的 log.db。
CREATE TABLE event_outbox (
  id         TEXT PRIMARY KEY,                   -- chg_<ulid>，也是 log.db changes 的主鍵
  project_id TEXT NOT NULL,
  body       TEXT NOT NULL                       -- JSON LogEvent
);
