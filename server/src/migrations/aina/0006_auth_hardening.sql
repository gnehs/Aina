-- 登入狀態是用什麼開啟的。移除一種登入方式時，用它開啟的登入狀態跟著結束。
-- method：'password'、'passkey'（passkey_id 是那一把）、'link'（一次性連結、建立第一個管理員）。
-- 這次之前建立的列是 NULL：不知道用什麼開啟，移除任何一種方式時都結束。
ALTER TABLE logins ADD COLUMN method TEXT CHECK (method IN ('password', 'passkey', 'link'));
ALTER TABLE logins ADD COLUMN passkey_id TEXT;

-- 這個瀏覽器登入過這個帳號的證明（device cookie）。cookie 裡是隨機代碼，這裡只存雜湊。
-- 帶著它的密碼嘗試和陌生瀏覽器的分開計數，陌生人用完一個帳號的額度也擋不到本人（auth/limits.ts）。
CREATE TABLE known_devices (
  hash         TEXT PRIMARY KEY,                 -- sha256(裝置代碼)
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX known_devices_user ON known_devices(user_id);

-- 伺服器自己產生、存起來的金鑰。passkey-login 用來簽登入的 challenge，所以發 challenge 不必寫資料庫。
CREATE TABLE server_keys (
  name  TEXT PRIMARY KEY,
  value TEXT NOT NULL                            -- base64url
);

-- 用過的登入 challenge，到期前不能再用。只在驗證時寫入。
CREATE TABLE spent_challenges (
  hash       TEXT PRIMARY KEY,                   -- sha256(challenge)
  expires_at TEXT NOT NULL
);
