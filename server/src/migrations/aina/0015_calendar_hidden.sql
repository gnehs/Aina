-- 行事曆上被關掉的專案和資料庫（決定 68）：每個人自己的，只影響自己看到的。只記關掉的，以後新增的會自己出現。
-- overall 是 1 時屬於總行事曆，0 時屬於 project_id 那個專案自己的行事曆。node_id 空字串是整個專案。
CREATE TABLE calendar_hidden (
  user_id    TEXT NOT NULL REFERENCES users(id),
  overall    INTEGER NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL,
  PRIMARY KEY (user_id, overall, project_id, node_id)
) WITHOUT ROWID;
