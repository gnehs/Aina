-- 側邊欄裡專案的順序，每個人排自己的。沒有列就是還沒排過，排在排過的後面。
CREATE TABLE project_places (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  place      INTEGER NOT NULL,
  PRIMARY KEY (user_id, project_id)
) WITHOUT ROWID;
