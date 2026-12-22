-- 刪掉的專案（docs/decisions/36-delete-project.md）。這一列和刪除在同一個交易寫下，之後照它清檔案，
-- 中途停掉也會接著清。留著不刪：啟動時和每幾分鐘再對一次，編號底下還有東西就再清。
CREATE TABLE project_deletions (
  project_id TEXT PRIMARY KEY,
  at         TEXT NOT NULL
) WITHOUT ROWID;

-- 帳號的安全紀錄多一種：刪除了專案，label 是專案當時的名稱。SQLite 不能改 CHECK，所以重建。沒有別的表參照它。
CREATE TABLE security_events_0016 (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind    TEXT NOT NULL CHECK (kind IN (
            'reset_link_created', 'reset_link_revoked', 'reset_completed',
            'password_set', 'password_removed', 'passkey_added', 'passkey_removed',
            'sso_linked', 'sso_unlinked',
            'disabled', 'enabled', 'admin_granted', 'admin_revoked',
            'project_deleted')),
  by_kind TEXT NOT NULL CHECK (by_kind IN ('self', 'admin', 'server', 'idp')),
  by_user TEXT,
  by_name TEXT,                                  -- 當時的顯示名稱；idp 是身分服務的名稱
  device  TEXT,                                  -- 做這件事的瀏覽器，由 User-Agent 簡化
  ip      TEXT,
  label   TEXT,                                  -- passkey 的名稱、在身分服務的帳號名稱，或刪掉的專案名稱
  at      TEXT NOT NULL,
  seen_at TEXT
);
INSERT INTO security_events_0016 (id, user_id, kind, by_kind, by_user, by_name, device, ip, label, at, seen_at)
  SELECT id, user_id, kind, by_kind, by_user, by_name, device, ip, label, at, seen_at FROM security_events;
DROP TABLE security_events;
ALTER TABLE security_events_0016 RENAME TO security_events;
CREATE INDEX security_events_user ON security_events(user_id, id);
