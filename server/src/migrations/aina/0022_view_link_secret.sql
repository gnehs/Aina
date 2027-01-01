-- View-link secrets were kept in the clear (決定 34：擁有者要能再複製同一條連結的網址，所以值必須能還原）。
-- 改成用祕密的雜湊來查（跟其他所有憑證一樣），另存一份封存的複本（store/vault.ts）來重建網址。
-- migration 沒有主金鑰，封不了，所以舊的原文先放進 legacy_secret，伺服器啟動時才逐列封存並清掉
-- （actions/view-links.ts）；之後的版本再把 legacy_secret 拿掉。
-- secret 原本是 NOT NULL UNIQUE，要改成可還原的兩欄只能重建表。沒有別的表指向 view_links。
CREATE TABLE view_links_new (
  id            TEXT PRIMARY KEY,                   -- vln_<ulid>
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id       TEXT,                               -- NULL：整個專案
  library       INTEGER NOT NULL CHECK (library IN (0, 1)), -- 也顯示檔案庫，只有整個專案的才能
  secret_hash   TEXT UNIQUE,                        -- sha256(原文)，查詢用。補轉前為 NULL（SQLite 允許多個 NULL）
  secret_sealed TEXT,                               -- store/vault.ts 封存的原文，重建網址用
  legacy_secret TEXT,                               -- 升級前的原文，補轉後清成 NULL
  made_by       TEXT NOT NULL REFERENCES users(id),
  at            TEXT NOT NULL,
  CHECK (node_id IS NULL OR library = 0)
);
INSERT INTO view_links_new (id, project_id, node_id, library, legacy_secret, made_by, at)
  SELECT id, project_id, node_id, library, secret, made_by, at FROM view_links;
DROP TABLE view_links;
ALTER TABLE view_links_new RENAME TO view_links;
-- 一個範圍只有一條。
CREATE UNIQUE INDEX view_links_scope ON view_links(project_id, ifnull(node_id, ''));
