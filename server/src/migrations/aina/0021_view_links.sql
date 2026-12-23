-- 檢視連結：沒有帳號的人用它看一個專案，或樹上的一個節點和它底下的。關閉就是刪掉那一列。
CREATE TABLE view_links (
  id         TEXT PRIMARY KEY,                   -- vln_<ulid>
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id    TEXT,                               -- NULL：整個專案
  library    INTEGER NOT NULL CHECK (library IN (0, 1)), -- 也顯示檔案庫，只有整個專案的才能
  secret     TEXT NOT NULL UNIQUE,               -- 原文，擁有者才能再複製同一條（決定 34）
  made_by    TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  CHECK (node_id IS NULL OR library = 0)
);
-- 一個範圍只有一條。
CREATE UNIQUE INDEX view_links_scope ON view_links(project_id, ifnull(node_id, ''));
