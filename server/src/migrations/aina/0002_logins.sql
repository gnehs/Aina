-- 帳號名稱是登入用的代號（小寫），users.name 是顯示名稱。0001 建立的列沒有帳號名稱。
ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';
CREATE UNIQUE INDEX users_username ON users(username);

-- 一列是一個瀏覽器的登入狀態。cookie 裡的代碼只存雜湊值。登出就刪掉這列。
CREATE TABLE logins (
  id           TEXT PRIMARY KEY,                 -- lgn_<ulid>
  user_id      TEXT NOT NULL REFERENCES users(id),
  hash         TEXT NOT NULL UNIQUE,             -- sha256(cookie 代碼)
  device       TEXT NOT NULL,                    -- 由 User-Agent 簡化，例如 "Safari · iOS"
  ip           TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL,                    -- 閒置到期由它算
  expires_at   TEXT NOT NULL                     -- 絕對到期
);
CREATE INDEX logins_user ON logins(user_id);

-- 一次性連結。purpose 是 'login'（伺服器指令產生，帶 user_id）或 'setup'（建立第一個管理員，沒有 user_id）。
-- 之後的重設連結加新的 purpose，所以不用 CHECK 限定值。
CREATE TABLE login_links (
  id         TEXT PRIMARY KEY,                   -- lnk_<ulid>
  purpose    TEXT NOT NULL,
  user_id    TEXT REFERENCES users(id),
  hash       TEXT NOT NULL UNIQUE,               -- sha256(連結代碼)
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL
);
