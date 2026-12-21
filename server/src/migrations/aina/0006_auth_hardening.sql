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

-- 重設連結由誰產生：管理員的帳號編號，伺服器指令產生的是 NULL。撤銷的連結有 revoked_at。
-- 產生者不再是啟用中的管理員時，他產生、還沒用掉的重設連結和邀請一律撤銷。
ALTER TABLE login_links ADD COLUMN created_by TEXT REFERENCES users(id);
ALTER TABLE login_links ADD COLUMN revoked_at TEXT;

-- 帳號自己的安全紀錄，本人在帳號設定頁看得到。只會新增，沒有任何動作能修改或刪除，管理員也不能。
-- by_kind：self（本人，或拿著重設連結的人）、admin（by_user 是那位管理員）、server（伺服器指令）。
-- reset_completed 的 by_* 是產生那條重設連結的人；seen_at 是本人看過提示的時間。
CREATE TABLE security_events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind    TEXT NOT NULL CHECK (kind IN (
            'reset_link_created', 'reset_link_revoked', 'reset_completed',
            'password_set', 'password_removed', 'passkey_added', 'passkey_removed',
            'disabled', 'enabled', 'admin_granted', 'admin_revoked')),
  by_kind TEXT NOT NULL CHECK (by_kind IN ('self', 'admin', 'server')),
  by_user TEXT,
  by_name TEXT,                                  -- 當時的顯示名稱
  device  TEXT,                                  -- 做這件事的瀏覽器，由 User-Agent 簡化
  ip      TEXT,
  label   TEXT,                                  -- passkey 的名稱
  at      TEXT NOT NULL,
  seen_at TEXT
);
CREATE INDEX security_events_user ON security_events(user_id, id);

-- 邀請回答過幾次「這個帳號名稱已經有人用了」。只在兌換時回答，回答滿 invitePolicy.takenAnswers 次邀請就作廢，
-- 所以拿著一張邀請只能確認少數幾個名稱是否存在。
ALTER TABLE invites ADD COLUMN taken_answers INTEGER NOT NULL DEFAULT 0;
