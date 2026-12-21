-- 密碼是 argon2id 的 PHC 字串（Bun.password），沒有設定密碼是 NULL。
ALTER TABLE users ADD COLUMN password_hash TEXT;

-- 一列是一把 passkey。公開金鑰不是秘密，原樣存。
CREATE TABLE passkeys (
  id            TEXT PRIMARY KEY,                -- pk_<ulid>
  user_id       TEXT NOT NULL REFERENCES users(id),
  credential_id TEXT NOT NULL UNIQUE,            -- base64url，瀏覽器給的 credential ID
  public_key    TEXT NOT NULL,                   -- COSE 公開金鑰，base64url
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT NOT NULL DEFAULT '[]',      -- JSON 陣列
  device_type   TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up     INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT
);
CREATE INDEX passkeys_user ON passkeys(user_id);

-- passkey 儀式的 challenge。只存雜湊，用一次就刪。
-- purpose：login（登入）、register（已登入的人新增）、invite（接受邀請建立帳號）、reset（重設連結）。
CREATE TABLE passkey_challenges (
  hash       TEXT PRIMARY KEY,                   -- sha256(challenge)
  purpose    TEXT NOT NULL CHECK (purpose IN ('login', 'register', 'invite', 'reset')),
  user_id    TEXT,                               -- register、reset：要加 passkey 的帳號；invite：預先配好的新帳號編號
  payload    TEXT,                               -- JSON，invite 帶要建立的帳號資料，reset 帶連結編號
  expires_at TEXT NOT NULL
);

-- 管理員產生的邀請連結。只存雜湊，用一次。
CREATE TABLE invites (
  id         TEXT PRIMARY KEY,                   -- inv_<ulid>
  hash       TEXT NOT NULL UNIQUE,               -- sha256(邀請代碼)
  username   TEXT,                               -- 預先指定的帳號名稱，NULL 由受邀者自己填
  is_admin   INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_by    TEXT REFERENCES users(id),
  used_at    TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

-- 全站設定。目前只有 password_login（'on' 或 'off'，沒有列是 'on'）。
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
