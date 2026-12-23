-- AI 夥伴預設可以寫入所有專案（決定 41）。不再逐一授權，改成每個人對每個專案設一個狀態。
-- 沒有列就是可以寫入。每個人的列管他自己的 AI 夥伴，專案擁有者的列管這個專案裡所有的 AI 夥伴。
CREATE TABLE agent_access (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  access     TEXT NOT NULL CHECK (access IN ('read', 'private')),
  at         TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id)
) WITHOUT ROWID;

-- 人對一個 AI 夥伴在一個專案按過的暫停和接手。存起來，伺服器重開後它不會自己動起來。沒有列就是都沒按過。
CREATE TABLE agent_controls (
  agent_id        TEXT NOT NULL REFERENCES agents(id),
  project_id      TEXT NOT NULL REFERENCES projects(id),
  browser         TEXT NOT NULL DEFAULT 'on' CHECK (browser IN ('on', 'paused', 'human')),
  terminal_paused INTEGER NOT NULL DEFAULT 0 CHECK (terminal_paused IN (0, 1)),
  PRIMARY KEY (agent_id, project_id)
) WITHOUT ROWID;
INSERT INTO agent_controls (agent_id, project_id, browser, terminal_paused)
SELECT subject_id, project_id, ifnull(browser, 'on'), terminal_paused FROM grants
WHERE subject_kind = 'agent' AND (browser IN ('paused', 'human') OR terminal_paused = 1);

-- 用瀏覽器和建立專案改成每個 AI 夥伴一個開關，預設都開。
ALTER TABLE agents ADD COLUMN can_browse INTEGER NOT NULL DEFAULT 1 CHECK (can_browse IN (0, 1));
UPDATE agents SET can_create_projects = 1;

-- 只剩成員的角色。擁有者不需要列，由 projects.owner_id 推出。
CREATE TABLE members (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  role       TEXT NOT NULL CHECK (role IN ('view', 'use', 'develop')),
  granted_by TEXT NOT NULL,
  seen_at    TEXT,                               -- 被加進來的人看過「誰把你加進哪個專案」的時間，NULL 是還沒看到
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id)
);
INSERT INTO members (user_id, project_id, role, granted_by, seen_at, created_at)
SELECT subject_id, project_id, role, granted_by, seen_at, created_at FROM grants
WHERE subject_kind = 'user' ORDER BY rowid;
DROP TABLE grants;
CREATE INDEX members_project ON members(project_id);

DROP TABLE agent_blocks;
