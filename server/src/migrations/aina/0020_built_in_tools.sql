-- Whether AI agents may use a project's terminal and browser (docs/decisions/84). Its owner sets them. Here and
-- not in data.db: going back to a restore point must not change who may do what. NULL: a project from before,
-- not decided yet, which counts as off until its former nodes have been read (store/built-in-tools.ts).
ALTER TABLE projects ADD COLUMN agent_terminal INTEGER CHECK (agent_terminal IN (0, 1));
ALTER TABLE projects ADD COLUMN agent_browser INTEGER CHECK (agent_browser IN (0, 1));
