-- 推播通知（決定 72）。

-- 一列是一個開了通知的瀏覽器。綁在開啟它的那次登入上：登入刪掉，它就跟著刪掉。
CREATE TABLE push_devices (
  id         TEXT PRIMARY KEY,                   -- psh_<ulid>
  user_id    TEXT NOT NULL REFERENCES users(id),
  login_id   TEXT NOT NULL UNIQUE REFERENCES logins(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,               -- 瀏覽器給的推播網址
  p256dh     TEXT NOT NULL,                      -- 加密用的兩把鑰匙，base64url
  auth       TEXT NOT NULL,
  language   TEXT NOT NULL,                      -- 開啟時的語言。人沒有選語言時用它
  created_at TEXT NOT NULL,
  sent_at    TEXT,                               -- 最後一次送到
  problem    TEXT CHECK (problem IN ('unreachable', 'refused'))  -- 最近一次沒送到的原因
);
CREATE INDEX push_devices_user ON push_devices (user_id);

-- 關掉的種類。沒有列就是開著。
CREATE TABLE push_muted (
  user_id TEXT NOT NULL REFERENCES users(id),
  kind    TEXT NOT NULL CHECK (kind IN ('approval', 'help', 'app_live', 'automation')),
  PRIMARY KEY (user_id, kind)
) WITHOUT ROWID;

-- 這個自動化最近一次失敗了：untold 是還沒有人收到通知，told 是通知送到了，再失敗也不用再說。
-- 成功一次，或人改過、重新打開，就清掉。
ALTER TABLE triggers ADD COLUMN failing TEXT CHECK (failing IN ('untold', 'told'));
