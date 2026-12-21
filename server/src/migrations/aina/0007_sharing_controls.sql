-- 被加進專案的人第一次看到「誰把你加進哪個專案」並按下知道了的時間。NULL = 還沒看到。
-- 升級前就在的成員不再提醒。
ALTER TABLE grants ADD COLUMN seen_at TEXT;
UPDATE grants SET seen_at = created_at WHERE subject_kind = 'user';

-- 成員可以帶自己的 Agent 進來：擁有者的設定，預設關。關著時只有擁有者自己的 Agent 進得來。
ALTER TABLE projects ADD COLUMN member_agents INTEGER NOT NULL DEFAULT 0 CHECK (member_agents IN (0, 1));
-- 升級前成員已經帶進來的 Agent 留著：那些專案的設定打開，分享視窗標出是哪個成員帶進來的。
UPDATE projects SET member_agents = 1 WHERE EXISTS (
  SELECT 1 FROM grants JOIN agents ON agents.id = grants.subject_id
  WHERE grants.subject_kind = 'agent' AND grants.project_id = projects.id
    AND agents.owner_id != projects.owner_id AND agents.revoked_at IS NULL
);

-- 擁有者移出的成員 Agent。在這裡的 Agent，它的主人不能自己再加回來，要擁有者解除。
CREATE TABLE agent_blocks (
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  blocked_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, project_id)
);
