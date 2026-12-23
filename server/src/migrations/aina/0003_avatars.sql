-- 頭貼：每個人、每個 AI 夥伴最多一張（決定 42）。webp 是 Aina 自己重新做的 256×256，不是送來的檔案。
-- 帳號或 AI 夥伴的列不在時，圖也不在。移除 AI 夥伴（agents.revoked_at）時由程式一起刪。
CREATE TABLE avatars (
  user_id  TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  agent_id TEXT UNIQUE REFERENCES agents(id) ON DELETE CASCADE,
  hash     TEXT NOT NULL,                        -- webp 的 SHA-256，也是網址的最後一段
  webp     BLOB NOT NULL,
  at       TEXT NOT NULL,
  CHECK ((user_id IS NULL) <> (agent_id IS NULL))
);
