-- 行事曆訂閱（決定 88）：每個人每個行事曆最多一條。project_id 是 NULL 的那條是總行事曆。關閉就刪掉那一列。
CREATE TABLE calendar_feeds (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  secret     TEXT NOT NULL UNIQUE,  -- 原文，本人才能再複製同一個網址（決定 34）
  language   TEXT NOT NULL,         -- 建立時畫面的語言，帳號沒有選語言時用它
  made_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX calendar_feeds_one ON calendar_feeds(user_id, ifnull(project_id, ''));

-- 除了名稱和時間，還要附上的欄位。只記選了的，新增的欄位不會自己出現。
CREATE TABLE calendar_feed_columns (
  feed_id    TEXT NOT NULL REFERENCES calendar_feeds(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id),
  table_id   TEXT NOT NULL,
  column_id  TEXT NOT NULL,
  PRIMARY KEY (feed_id, table_id, column_id)
) WITHOUT ROWID;
