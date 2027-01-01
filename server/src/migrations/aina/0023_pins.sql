-- 首頁的釘選（決定 90）：每個人釘的頁面和順序，只影響自己。看不到的節點讀的時候略過，列留著，
-- 節點還原或權限回來就再出現。
CREATE TABLE pins (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL,
  place      INTEGER NOT NULL,
  PRIMARY KEY (user_id, project_id, node_id)
) WITHOUT ROWID;
