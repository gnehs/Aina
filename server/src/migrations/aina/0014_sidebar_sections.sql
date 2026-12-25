-- 側邊欄的區段（決定 69）：每個人把專案分類用的，只影響自己看到的。刪掉區段前要先把 section_id 清成 NULL。
CREATE TABLE sidebar_sections (
  id      TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name    TEXT NOT NULL,
  place   INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX sidebar_sections_user ON sidebar_sections (user_id);
-- 和順序放在同一列，搬位置和換區段是同一次寫入。NULL：沒放進區段。
ALTER TABLE project_places ADD COLUMN section_id TEXT REFERENCES sidebar_sections(id);
