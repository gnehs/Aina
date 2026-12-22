-- 沒有筆記區了（決定 19）。原本的筆記區變成擁有者的一般專案，名稱、內容和授權都不動。
--
-- notes_project_id 有 UNIQUE，flavor 出現在表的 CHECK 裡，兩個都不能 DROP COLUMN，所以重建 users 和 projects。
-- migration 在交易裡跑，foreign_keys 在交易裡關不掉，DROP TABLE 會先刪掉每一列並檢查外鍵。因此：
--   * defer_foreign_keys 把檢查延到 COMMIT。還有任何一列指不到就整個退回。它在交易結束時自己關掉。
--   * 用原本的名字重建再填回。先建好新表再改名不行：改名不會抵銷 DROP TABLE 記下的違反，COMMIT 會失敗。
--   * 刪列時會觸發 ON DELETE 動作。參照這兩張表的外鍵都沒有 ON DELETE，所以別的表不會少列。
PRAGMA defer_foreign_keys = ON;

CREATE TABLE users_0014 AS SELECT * FROM users;
DROP TABLE users;
CREATE TABLE users (
  id            TEXT PRIMARY KEY,                -- usr_<ulid>
  username      TEXT,                            -- 登入用的代號（小寫）。0001 建立的列沒有
  name          TEXT NOT NULL,                   -- 顯示名稱
  is_admin      INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),  -- decide() 從不讀這欄
  timezone      TEXT NOT NULL DEFAULT 'UTC',
  password_hash TEXT,                            -- argon2id 的 PHC 字串，沒有設定密碼是 NULL
  disabled_at   TEXT,
  disabled_by   TEXT CHECK (disabled_by IN ('admin', 'idp')),  -- 身分服務只能重新啟用它自己停用的。NULL 當作管理員
  created_at    TEXT NOT NULL
);
INSERT INTO users (id, username, name, is_admin, timezone, password_hash, disabled_at, disabled_by, created_at)
  SELECT id, username, name, is_admin, timezone, password_hash, disabled_at, disabled_by, created_at
  FROM users_0014;
DROP TABLE users_0014;
CREATE UNIQUE INDEX users_username ON users(username);

CREATE TABLE projects_0014 AS SELECT * FROM projects;
DROP TABLE projects;
CREATE TABLE projects (
  id               TEXT PRIMARY KEY,             -- prj_<ulid>；資料夾 data/projects/<id>
  name             TEXT NOT NULL,
  icon             TEXT,                         -- 圖示的名稱，NULL 用預設圖示
  owner_id         TEXT NOT NULL REFERENCES users(id),
  lifecycle        TEXT NOT NULL CHECK (lifecycle IN ('draft', 'active', 'retired')),
  member_agents    INTEGER NOT NULL DEFAULT 0 CHECK (member_agents IN (0, 1)),  -- 成員可以帶自己的 Agent 進來
  created_by_agent TEXT REFERENCES agents(id),
  created_reason   TEXT,                         -- Agent 建立草稿時附的 reason，人建立的是 NULL
  retired_at       TEXT,
  created_at       TEXT NOT NULL
);
INSERT INTO projects (id, name, icon, owner_id, lifecycle, member_agents, created_by_agent, created_reason, retired_at, created_at)
  SELECT id, name, icon, owner_id, lifecycle, member_agents, created_by_agent, created_reason, retired_at, created_at
  FROM projects_0014;
DROP TABLE projects_0014;
CREATE INDEX projects_owner ON projects(owner_id);
