-- 一條連線底下的多個 AI 夥伴（決定 44）。名字是它自己報的，只決定顯示誰，不是權限。
CREATE TABLE personas (
  id           TEXT PRIMARY KEY,
  agent_id     TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  UNIQUE (agent_id, name)
);

-- avatars 多一種主人。SQLite 改不了 CHECK，所以重建這張表再把圖搬過去。
CREATE TABLE avatars_new (
  user_id    TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  agent_id   TEXT UNIQUE REFERENCES agents(id) ON DELETE CASCADE,
  persona_id TEXT UNIQUE REFERENCES personas(id) ON DELETE CASCADE,
  hash       TEXT NOT NULL,                      -- webp 的 SHA-256，也是網址的最後一段
  webp       BLOB NOT NULL,
  at         TEXT NOT NULL,
  CHECK ((user_id IS NOT NULL) + (agent_id IS NOT NULL) + (persona_id IS NOT NULL) = 1)
);
INSERT INTO avatars_new (user_id, agent_id, hash, webp, at) SELECT user_id, agent_id, hash, webp, at FROM avatars;
DROP TABLE avatars;
ALTER TABLE avatars_new RENAME TO avatars;
