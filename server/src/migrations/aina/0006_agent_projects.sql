-- 每個 AI 夥伴自己能用哪些專案（決定 45）。'all'：全部專案，下面的列是例外，沒有列就是可以寫入。
-- 'listed'：只有清單上的，其他都是私人，之後新增的專案也看不到。
ALTER TABLE agents ADD COLUMN project_scope TEXT NOT NULL DEFAULT 'all' CHECK (project_scope IN ('all', 'listed'));
-- 有沒有過清單。第一次改成 'listed' 時才從它進得去的專案開始，之後都用留著的那一份。
ALTER TABLE agents ADD COLUMN has_project_list INTEGER NOT NULL DEFAULT 0 CHECK (has_project_list IN (0, 1));

-- 人替一個 AI 夥伴在一個專案選的。只會比「可以寫入／只讀／私人」那兩層更嚴，三者取最嚴的。
CREATE TABLE agent_projects (
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  access     TEXT NOT NULL CHECK (access IN ('write', 'read', 'private')),
  -- 在不在清單上。只有 'listed' 時才會變，所以改成 'all' 再改回來，清單還是原來那些專案。
  listed     INTEGER NOT NULL CHECK (listed IN (0, 1)),
  at         TEXT NOT NULL,
  PRIMARY KEY (agent_id, project_id)
) WITHOUT ROWID;
