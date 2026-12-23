-- Aina 底座的資料表。由 `bun run --cwd server schema:doc` 從 server/src/migrations/ 產生，不要手改。
-- 每個 .db 檔另有 _aina_migrations（migrate.ts 建立），記錄每套 migration 套到哪裡和檔案雜湊。
-- 文件、試算表、資料庫、檔案庫的表見 kinds-contract.md。

-- ===================================================================
-- aina.db：帳號、Agent、token、專案清單、授權。只有 aina 程序打開。
-- ===================================================================

-- migrations/aina/0001_init.sql
CREATE TABLE users (
  id               TEXT PRIMARY KEY,             -- usr_<ulid>
  name             TEXT NOT NULL,
  is_admin         INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),  -- decide() 從不讀這欄
  notes_project_id TEXT NOT NULL UNIQUE,         -- 每個帳號建立時就有一個筆記區
  disabled_at      TEXT,
  created_at       TEXT NOT NULL
);

CREATE TABLE agents (
  id                  TEXT PRIMARY KEY,          -- agt_<ulid>
  owner_id            TEXT NOT NULL REFERENCES users(id),
  name                TEXT NOT NULL,
  can_create_projects INTEGER NOT NULL DEFAULT 0 CHECK (can_create_projects IN (0, 1)),
  revoked_at          TEXT,
  created_at          TEXT NOT NULL
);

CREATE TABLE tokens (
  id         TEXT PRIMARY KEY,                   -- tok_<ulid>
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  hash       TEXT NOT NULL UNIQUE,               -- sha256(token)，原文不存
  name       TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE token_projects (                    -- 沒有列 = 不限定專案
  token_id   TEXT NOT NULL REFERENCES tokens(id),
  project_id TEXT NOT NULL,
  PRIMARY KEY (token_id, project_id)
);

CREATE TABLE projects (
  id               TEXT PRIMARY KEY,             -- prj_<ulid>；資料夾 data/projects/<id>
  name             TEXT NOT NULL,
  owner_id         TEXT NOT NULL REFERENCES users(id),
  flavor           TEXT NOT NULL CHECK (flavor IN ('normal', 'notes')),
  lifecycle        TEXT NOT NULL CHECK (lifecycle IN ('draft', 'active', 'retired')),
  created_by_agent TEXT REFERENCES agents(id),
  retired_at       TEXT,
  created_at       TEXT NOT NULL,
  CHECK (flavor = 'normal' OR lifecycle = 'active')
);
CREATE INDEX projects_owner ON projects(owner_id);

CREATE TABLE grants (                            -- 擁有者不需要列，由 projects.owner_id 推出
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('user', 'agent')),
  subject_id   TEXT NOT NULL,
  project_id   TEXT NOT NULL REFERENCES projects(id),
  role         TEXT NOT NULL CHECK (role IN ('view', 'use', 'develop')),
  granted_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (subject_kind, subject_id, project_id)
);
CREATE INDEX grants_project ON grants(project_id);

-- 改 aina.db 的平台動作（建立、退休、復職）在同一個交易寫這裡，再搬到該專案的 log.db。
CREATE TABLE event_outbox (
  id         TEXT PRIMARY KEY,                   -- chg_<ulid>，也是 log.db changes 的主鍵
  project_id TEXT NOT NULL,
  body       TEXT NOT NULL                       -- JSON LogEvent
);

-- migrations/aina/0002_logins.sql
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

-- migrations/aina/0003_token_scope.sql
-- token 的專案限制要和「不限專案」分得開：listed 而且 token_projects 沒有列，就是一個專案都不能用。
-- 0001 只靠「token_projects 沒有列 = 不限」，所以傳入空清單會變成不限專案。
ALTER TABLE tokens ADD COLUMN project_scope TEXT NOT NULL DEFAULT 'all' CHECK (project_scope IN ('all', 'listed'));
UPDATE tokens SET project_scope = 'listed' WHERE id IN (SELECT token_id FROM token_projects);

-- migrations/aina/0004_credentials.sql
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

-- migrations/aina/0005_members_agents.sql
-- 專案的圖示：emoji 或短文字，NULL 用預設圖示。
ALTER TABLE projects ADD COLUMN icon TEXT;
-- Agent 建立草稿時附的 reason，草稿區顯示「為什麼建」。人建立的專案是 NULL。
ALTER TABLE projects ADD COLUMN created_reason TEXT;

-- token 最後一次被用的時間和來源（「MCP · 203.0.113.5 · node」這樣的一行）。從沒用過是 NULL。
ALTER TABLE tokens ADD COLUMN last_used_at TEXT;
ALTER TABLE tokens ADD COLUMN last_used_from TEXT;

CREATE INDEX agents_owner ON agents(owner_id);
CREATE INDEX tokens_agent ON tokens(agent_id);
CREATE INDEX grants_subject ON grants(subject_kind, subject_id);

-- migrations/aina/0006_auth_hardening.sql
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

-- migrations/aina/0007_sharing_controls.sql
-- 被加進專案的人第一次看到「誰把你加進哪個專案」並按下知道了的時間。NULL = 還沒看到。
-- 升級前就在的成員不再提醒。
ALTER TABLE grants ADD COLUMN seen_at TEXT;
UPDATE grants SET seen_at = created_at WHERE subject_kind = 'user';

-- 成員可以帶自己的 Agent 進來：擁有者的設定，預設關。關著時只有擁有者自己的 Agent 進得來。
ALTER TABLE projects ADD COLUMN member_agents INTEGER NOT NULL DEFAULT 0 CHECK (member_agents IN (0, 1));
-- 升級前成員已經帶進來的 Agent 留著：那些專案的設定打開，分享視窗標出是哪個成員帶進來的。
UPDATE projects SET member_agents = 1 WHERE EXISTS (
  SELECT 1 FROM grants JOIN agents ON agents.id = grants.subject_id
  WHERE grants.subject_kind = 'agent' AND grants.project_id = projects.id
    AND agents.owner_id != projects.owner_id AND agents.revoked_at IS NULL
);

-- 擁有者移出的成員 Agent。在這裡的 Agent，它的主人不能自己再加回來，要擁有者解除。
CREATE TABLE agent_blocks (
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  blocked_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, project_id)
);

-- migrations/aina/0008_sso.sql
-- 身分服務（OIDC）裡的一個人和 Aina 帳號的連結。認人只看 issuer 加 subject，email 不存也不比對。
-- 本人解除連結不刪列，只填 unlinked_at：身分服務之後移除這個人時，他連結過的帳號仍然要停用。
-- 用重設連結重設帳號會刪掉這個帳號的所有列，因為原本連結的可能是別人的身分。
CREATE TABLE sso_identities (
  id           TEXT PRIMARY KEY,                 -- sso_<ulid>
  issuer       TEXT NOT NULL,                    -- AINA_OIDC_ISSUER，去掉結尾的斜線
  subject      TEXT NOT NULL,                    -- ID token 的 sub
  user_id      TEXT NOT NULL REFERENCES users(id),
  label        TEXT,                             -- 在身分服務的帳號名稱，只給人看
  -- 帳號靠哪個條件自動建立：允許的群組、管理員群組、SCIM 名冊。之後每次登入都要再符合同一個條件。
  -- NULL：有人明確允許（邀請、重設連結，或本人在帳號設定連結），不受群組限制。
  joined_by    TEXT CHECK (joined_by IN ('group', 'admin_group', 'directory')),
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  unlinked_at  TEXT,
  -- 名冊停用或移除這個人的時間，他回到名冊時清空。帳號只要還有一個這樣的身分，身分服務就不能恢復它。
  off_at       TEXT
);
CREATE UNIQUE INDEX sso_identities_subject ON sso_identities(issuer, subject) WHERE unlinked_at IS NULL;
CREATE UNIQUE INDEX sso_identities_user ON sso_identities(user_id, issuer) WHERE unlinked_at IS NULL;
CREATE INDEX sso_identities_known ON sso_identities(issuer, subject);

-- 身分服務用 SCIM 送來的名冊。一列是名冊上的一個人，不是 Aina 帳號：帳號在第一次 SSO 登入時才建立。
-- external_id 就是 OIDC 的 sub，兩邊靠它對起來，所以這裡不另外存帳號編號。
CREATE TABLE scim_users (
  id          TEXT PRIMARY KEY,                  -- scu_<ulid>
  issuer      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  user_name   TEXT NOT NULL,                     -- 原樣。不要求唯一：改名對調時會短暫重複，也不拿來認人
  active      INTEGER NOT NULL CHECK (active IN (0, 1)),
  attributes  TEXT NOT NULL,                     -- JSON：name、displayName、emails。原樣回給身分服務
  refused_at  TEXT,                              -- 身分服務要停用他，但他是最後一位啟用中的管理員，所以沒有照做
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (issuer, external_id)
);

CREATE TABLE scim_groups (
  id           TEXT PRIMARY KEY,                 -- scg_<ulid>
  issuer       TEXT NOT NULL,
  external_id  TEXT,
  display_name TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (issuer, external_id)
);

CREATE TABLE scim_group_members (
  group_id     TEXT NOT NULL REFERENCES scim_groups(id) ON DELETE CASCADE,
  scim_user_id TEXT NOT NULL REFERENCES scim_users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, scim_user_id)
);

-- 身分服務呼叫 /scim/v2 用的 token。和 Agent 的 tokens 分開，所以兩種 token 互相不能用。同時只有一把。
CREATE TABLE scim_tokens (
  hash         TEXT PRIMARY KEY,                 -- sha256(token)，原文不存
  issuer       TEXT NOT NULL,                    -- 產生時的身分服務。換了 AINA_OIDC_ISSUER 就不能用
  created_by   TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);

-- 誰停用了這個帳號。身分服務只能重新啟用它自己停用的；管理員停用的要由管理員啟用。
-- 這次之前停用的列是 NULL，當作管理員停用的。
ALTER TABLE users ADD COLUMN disabled_by TEXT CHECK (disabled_by IN ('admin', 'idp'));

-- SQLite 不能改 CHECK，所以重建 logins 和 security_events。沒有別的表參照它們。
CREATE TABLE logins_0008 (
  id           TEXT PRIMARY KEY,                 -- lgn_<ulid>
  user_id      TEXT NOT NULL REFERENCES users(id),
  hash         TEXT NOT NULL UNIQUE,             -- sha256(cookie 代碼)
  device       TEXT NOT NULL,                    -- 由 User-Agent 簡化，例如 "Safari · iOS"
  ip           TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL,                    -- 閒置到期由它算
  expires_at   TEXT NOT NULL,                    -- 絕對到期
  method       TEXT CHECK (method IN ('password', 'passkey', 'link', 'sso')),
  passkey_id   TEXT
);
INSERT INTO logins_0008 (id, user_id, hash, device, ip, created_at, last_used_at, expires_at, method, passkey_id)
  SELECT id, user_id, hash, device, ip, created_at, last_used_at, expires_at, method, passkey_id FROM logins;
DROP TABLE logins;
ALTER TABLE logins_0008 RENAME TO logins;
CREATE INDEX logins_user ON logins(user_id);

CREATE TABLE security_events_0008 (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind    TEXT NOT NULL CHECK (kind IN (
            'reset_link_created', 'reset_link_revoked', 'reset_completed',
            'password_set', 'password_removed', 'passkey_added', 'passkey_removed',
            'sso_linked', 'sso_unlinked',
            'disabled', 'enabled', 'admin_granted', 'admin_revoked')),
  by_kind TEXT NOT NULL CHECK (by_kind IN ('self', 'admin', 'server', 'idp')),
  by_user TEXT,
  by_name TEXT,                                  -- 當時的顯示名稱；idp 是身分服務的名稱
  device  TEXT,                                  -- 做這件事的瀏覽器，由 User-Agent 簡化
  ip      TEXT,
  label   TEXT,                                  -- passkey 的名稱，或在身分服務的帳號名稱
  at      TEXT NOT NULL,
  seen_at TEXT
);
INSERT INTO security_events_0008 (id, user_id, kind, by_kind, by_user, by_name, device, ip, label, at, seen_at)
  SELECT id, user_id, kind, by_kind, by_user, by_name, device, ip, label, at, seen_at FROM security_events;
DROP TABLE security_events;
ALTER TABLE security_events_0008 RENAME TO security_events;
CREATE INDEX security_events_user ON security_events(user_id, id);

-- migrations/aina/0009_apps.sql
-- 網頁的網址：<label> 是子網域的那一段。收到請求時還不知道是哪個專案，所以放在這裡。
CREATE TABLE app_hosts (
  label      TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL UNIQUE
);

-- 登入的人開一個網頁：先是一次性的代碼，換成只在那個網址有效的 session。登入結束就一起消失。
CREATE TABLE app_sessions (
  hash       TEXT PRIMARY KEY,                   -- sha256(代碼或 cookie)
  stage      TEXT NOT NULL CHECK (stage IN ('code', 'session')),
  state_hash TEXT,                               -- 代碼：開始登入的那個瀏覽器的 state
  login_id   TEXT NOT NULL REFERENCES logins(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  label      TEXT NOT NULL REFERENCES app_hosts(label),
  build_id   TEXT,                               -- 預覽的那一次建置；NULL 是上線的版本
  expires_at TEXT NOT NULL
);
CREATE INDEX app_sessions_login ON app_sessions(login_id);
CREATE INDEX app_sessions_expires ON app_sessions(expires_at);

-- migrations/aina/0010_browser.sql
-- 哪些 Agent 能在這個專案用主人的瀏覽器，和現在由誰操作。寫在授權列上：Agent 離開專案，允許就跟著消失。
-- NULL：不允許（預設）。'paused'、'human' 存起來，伺服器重開後 Agent 不會自己動起來。
ALTER TABLE grants ADD COLUMN browser TEXT CHECK (browser IN ('on', 'paused', 'human'));

-- 瀏覽器的動作紀錄，只有本人看得到。只記網站的主機名稱、按鈕和欄位的名字，不記網址的其他部分，也不記填了什麼。
-- 每個人在每個專案保留最近 500 筆。
CREATE TABLE browser_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id   TEXT,                               -- NULL：本人自己的分頁
  kind       TEXT NOT NULL,
  label      TEXT,
  host       TEXT,
  reason     TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX browser_log_person ON browser_log(user_id, project_id, id);

-- migrations/aina/0011_open_addresses.sql
-- 管理員開放的內網位址，瀏覽器和終端機共用。預設一筆都沒有，所以什麼內網都連不到。
-- 內容建立後不改，只能改給誰用或刪掉：專案擁有者允許的是這一筆，不能在他不知道時換成別的位址。
CREATE TABLE open_addresses (
  id       TEXT PRIMARY KEY,                     -- adr_<ulid>
  host     TEXT NOT NULL,                        -- 主機名稱、IP 或網段（192.168.1.0/24）
  ports    TEXT NOT NULL,                        -- JSON 陣列，由小到大；[] 是全部
  browser  INTEGER NOT NULL CHECK (browser IN (0, 1)),
  terminal INTEGER NOT NULL CHECK (terminal IN (0, 1)),
  added_by TEXT NOT NULL REFERENCES users(id),
  at       TEXT NOT NULL,
  UNIQUE (host, ports)
);

-- migrations/aina/0012_terminal.sql
-- 終端機每個專案的對外清單。指令預設什麼都連不到，只有專案擁有者能改。
CREATE TABLE terminal_sites (
  project_id TEXT NOT NULL REFERENCES projects(id),
  site       TEXT NOT NULL,                      -- github.com、*.pypi.org 或 example.com:8443
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project_id, site)
) WITHOUT ROWID;

-- 管理員開放給終端機的內網位址之中，這個專案要用的。管理員收回時這裡跟著消失。
CREATE TABLE terminal_addresses (
  project_id TEXT NOT NULL REFERENCES projects(id),
  address_id TEXT NOT NULL REFERENCES open_addresses(id) ON DELETE CASCADE,
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project_id, address_id)
) WITHOUT ROWID;

-- 暫停一個 Agent 用終端機。寫在授權列上：伺服器重開後還是暫停，Agent 離開專案就跟著消失。
ALTER TABLE grants ADD COLUMN terminal_paused INTEGER NOT NULL DEFAULT 0 CHECK (terminal_paused IN (0, 1));

-- migrations/aina/0013_agent_system.sql
-- Agent 自己回報的系統，也就是它在哪個工具或平台上執行（「絲揪 on Rakazo」的 Rakazo）。
-- 手動建立的 Agent 沒有回報過，是 NULL。只給人看，不參與任何權限判斷。
ALTER TABLE agents ADD COLUMN system TEXT;

-- migrations/aina/0014_no_notes_area.sql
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

-- migrations/aina/0015_app_path.sql
-- APP 改在 Aina 自己的網址底下打開，憑證只在記憶體（docs/decisions/26-app-path.md）。
DROP TABLE app_sessions;

-- migrations/aina/0016_delete_project.sql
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

-- migrations/aina/0017_app_access.sql
-- 每個 APP 給誰看（docs/decisions/26-app-path.md「給誰看」）。沒有列就是只有擁有者和能開發的人。
-- 放在這裡，不放在專案的 data.db：倒回和撤銷都碰不到它，關掉的 APP 不會因此又打開。
CREATE TABLE app_access (
  node_id    TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  level      TEXT NOT NULL CHECK (level IN ('members', 'link')),
  link       TEXT,                               -- 連結裡猜不到的那一段。要再給擁有者看，所以存原文
  agreed     TEXT,                               -- 擁有者在清單上看過、同意給訪客看的東西（JSON，core/apps.ts 的 Agreed）
  closes_to  TEXT CHECK (closes_to IN ('private', 'members')), -- 關閉連結後回到哪一個：開連結之前的那個
  CHECK ((level = 'link') = (link IS NOT NULL)),
  CHECK ((level = 'link') = (agreed IS NOT NULL)),
  CHECK ((level = 'link') = (closes_to IS NOT NULL))
);
CREATE INDEX app_access_project ON app_access(project_id);

-- migrations/aina/0018_server_secrets.sql
-- 屬於這台伺服器、要保密的設定，例如 SSO 的 client secret。sealed 是用主金鑰加密的內容（store/vault.ts）。
CREATE TABLE server_secrets (
  name       TEXT PRIMARY KEY,                   -- 用途，例如 sso.client_secret
  sealed     TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

-- migrations/aina/0019_automation.sql
-- 自動化和密鑰（決定 21）。全部在 aina.db：排程要有一個地方可以問「現在該跑什麼」，
-- 而且同意、核准和密鑰不能跟著專案倒回。

-- 用主金鑰加密的密鑰。個人的或專案的，剛好一種。內容只在 sealed 裡，其他欄位都可以給人看。
CREATE TABLE secrets (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  name       TEXT NOT NULL,
  sites      TEXT NOT NULL,                      -- JSON：能送往的網域
  header     TEXT NOT NULL,                      -- 放在哪個標頭
  prefix     TEXT NOT NULL,                      -- 前面加的字，例如 'Bearer '
  sealed     TEXT NOT NULL,                      -- store/vault.ts
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK ((user_id IS NULL) <> (project_id IS NULL))
) WITHOUT ROWID;
CREATE UNIQUE INDEX secrets_of_user ON secrets (user_id, name) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX secrets_of_project ON secrets (project_id, name) WHERE project_id IS NOT NULL;

-- 每個密鑰最近用過的紀錄。沒有內容，也沒有網址的路徑。
CREATE TABLE secret_uses (
  id        INTEGER PRIMARY KEY,
  secret_id TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  at        TEXT NOT NULL,
  by        TEXT NOT NULL,                       -- JSON：哪個 Agent 或哪個自動化
  host      TEXT NOT NULL,
  method    TEXT NOT NULL,
  result    TEXT NOT NULL                        -- 狀態碼，或失敗的代號
);
CREATE INDEX secret_uses_of ON secret_uses (secret_id, id);

-- 主人替 Agent 設定的叫醒網址。
CREATE TABLE agent_wakes (
  agent_id   TEXT PRIMARY KEY REFERENCES agents(id),
  url        TEXT NOT NULL,
  sealed     TEXT,                               -- 附在 Authorization 的 token
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

-- 整個專案的自動化暫停了。有這一列就是暫停。
CREATE TABLE automation_pauses (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  by         TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL
) WITHOUT ROWID;

-- 專案擁有者核准自動化能送到的網站。
CREATE TABLE automation_sites (
  project_id TEXT NOT NULL REFERENCES projects(id),
  site       TEXT NOT NULL,
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project_id, site)
) WITHOUT ROWID;

CREATE TABLE triggers (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id),
  name         TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('cron', 'webhook')),
  cron         TEXT,
  timezone     TEXT,
  action       TEXT NOT NULL,                    -- JSON：叫醒誰，或呼叫哪裡（store/automation.ts）
  wakes        TEXT REFERENCES agents(id),       -- 叫醒的 Agent，給「誰能叫醒我的 Agent」查
  hook_hash    TEXT,                             -- webhook 網址密鑰的雜湊，收到時比對
  hook_sealed  TEXT,                             -- 同一個密鑰，加密後留著再顯示網址
  sign_header  TEXT,                             -- 有值就要驗簽章
  sign_sealed  TEXT,
  consent      TEXT CHECK (consent IN ('granted', 'refused')),
  paused       TEXT CHECK (paused IN ('person', 'agent', 'archived', 'rewound')),
  next_at      TEXT,                             -- 排程的下一次；暫停時是 NULL
  principal    TEXT NOT NULL REFERENCES users(id), -- 負責人：停用或失去權限就不跑
  saved_by     TEXT NOT NULL,                    -- JSON：最後改它的人或 Agent
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  CHECK ((source = 'cron') = (cron IS NOT NULL AND timezone IS NOT NULL)),
  CHECK ((source = 'webhook') = (hook_hash IS NOT NULL AND hook_sealed IS NOT NULL)),
  CHECK ((sign_header IS NULL) = (sign_sealed IS NULL)),
  CHECK (next_at IS NULL OR (source = 'cron' AND paused IS NULL))
) WITHOUT ROWID;
CREATE INDEX triggers_of ON triggers (project_id);
CREATE INDEX triggers_due ON triggers (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX triggers_waking ON triggers (wakes) WHERE wakes IS NOT NULL;

-- 一次執行。waiting 也包括等著重試的。
CREATE TABLE runs (
  id            TEXT PRIMARY KEY,
  trigger_id    TEXT NOT NULL REFERENCES triggers(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('cron', 'webhook', 'manual', 'replay')),
  by            TEXT,                            -- JSON：手動和重播是誰按的
  scheduled_for TEXT,                            -- 排程原定的時間
  late          INTEGER NOT NULL DEFAULT 0,      -- 關機錯過後補跑的
  event_id      TEXT,
  content       BLOB,                            -- webhook 收到的內容
  content_type  TEXT,
  state         TEXT NOT NULL CHECK (state IN ('waiting', 'sending', 'done', 'failed', 'skipped', 'cancelled')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  next_at       TEXT,                            -- waiting 時什麼時候送
  times         INTEGER NOT NULL DEFAULT 1,      -- 連續同一個原因的跳過合成一筆
  problem       TEXT,                            -- 沒成功的代號
  status        INTEGER,                         -- 對方回的狀態碼
  response      TEXT,                            -- 對方回的內容，遮過密鑰，只留開頭
  created_at    TEXT NOT NULL,
  ended_at      TEXT,
  CHECK ((state = 'waiting') = (next_at IS NOT NULL)),
  CHECK ((state IN ('waiting', 'sending')) = (ended_at IS NULL))
) WITHOUT ROWID;
CREATE INDEX runs_of_trigger ON runs (trigger_id, id);
CREATE INDEX runs_open ON runs (next_at) WHERE ended_at IS NULL;
CREATE INDEX runs_with_content ON runs (project_id, id) WHERE content IS NOT NULL;

-- 收過的事件編號。比執行紀錄留得久，同一個事件才不會因為紀錄清掉而再跑一次。
CREATE TABLE hook_events (
  trigger_id TEXT NOT NULL REFERENCES triggers(id) ON DELETE CASCADE,
  event_id   TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (trigger_id, event_id)
) WITHOUT ROWID;
CREATE INDEX hook_events_old ON hook_events (at);

-- 開放的內網位址多一個用途。
ALTER TABLE open_addresses ADD COLUMN automation INTEGER NOT NULL DEFAULT 0 CHECK (automation IN (0, 1));

-- migrations/aina/0020_starter_projects.sql
-- The sample projects an account is given the first time it opens Aina (docs/decisions/40). Kept on the
-- account: the projects themselves are like any other. Accounts from before this get nothing added.
ALTER TABLE users ADD COLUMN starter_given INTEGER NOT NULL DEFAULT 0;
UPDATE users SET starter_given = 1;
-- JSON array of the projects being filled right now. One still there later was left half made.
ALTER TABLE users ADD COLUMN starter_building TEXT NOT NULL DEFAULT '[]';

-- migrations/aina/0021_view_links.sql
-- 檢視連結：沒有帳號的人用它看一個專案，或樹上的一個節點和它底下的。關閉就是刪掉那一列。
CREATE TABLE view_links (
  id         TEXT PRIMARY KEY,                   -- vln_<ulid>
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id    TEXT,                               -- NULL：整個專案
  library    INTEGER NOT NULL CHECK (library IN (0, 1)), -- 也顯示檔案庫，只有整個專案的才能
  secret     TEXT NOT NULL UNIQUE,               -- 原文，擁有者才能再複製同一條（決定 34）
  made_by    TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  CHECK (node_id IS NULL OR library = 0)
);
-- 一個範圍只有一條。
CREATE UNIQUE INDEX view_links_scope ON view_links(project_id, ifnull(node_id, ''));

-- migrations/aina/0022_setting_changes.sql
-- 伺服器設定的修改紀錄。只新增。目前的值在 settings，沒改過的項目在那裡沒有列。
-- 存的值不能用時，退回這裡找到的上一個能用的值。
CREATE TABLE setting_changes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  key     TEXT NOT NULL,                         -- core/settings.ts 的編號，或 text.settings.others 的
  -- set：改成 after。reset：改回環境變數或預設，after 是空的。
  -- 密鑰兩邊都是空的，只看得出更換（replaced）或清除（cleared）。
  change  TEXT NOT NULL CHECK (change IN ('set', 'reset', 'replaced', 'cleared')),
  before  TEXT,
  after   TEXT,
  by_user TEXT REFERENCES users(id),             -- 空的是伺服器指令
  by_name TEXT,                                  -- 當時的名稱
  at      TEXT NOT NULL,
  CHECK (change IN ('set', 'reset') OR (before IS NULL AND after IS NULL))
);
CREATE INDEX setting_changes_key ON setting_changes (key, id);

-- ===================================================================
-- projects/<id>/data.db：內容。跟著倒回。平台的表以 _aina_ 開頭。
-- ===================================================================

-- migrations/project/0001_init.sql
CREATE TABLE _aina_meta (                        -- 單列
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  project_id TEXT NOT NULL,
  clock      INTEGER NOT NULL,                   -- 專案時鐘，只往前
  floor      INTEGER NOT NULL DEFAULT 0          -- 倒回時設定；有效版本 = max(_rev, floor)
);

-- 受追蹤的表：每一列有 _rev，只有 committer 寫。
CREATE TABLE _aina_nodes (
  id           TEXT PRIMARY KEY,                 -- nd_<ulid>
  parent_id    TEXT,                             -- NULL = 專案最頂層
  kind         TEXT NOT NULL,                    -- 值域由 kinds/registry.ts 決定，SQL 不放 CHECK
  title        TEXT NOT NULL,
  icon         TEXT,
  pos          TEXT NOT NULL,                    -- 分數索引，同一層依字串排序
  agent_hidden INTEGER NOT NULL DEFAULT 0 CHECK (agent_hidden IN (0, 1)),
  deleted_at   TEXT,                             -- 軟刪除；子孫跟著看不到，復原時一起回來
  _rev         INTEGER NOT NULL
);
CREATE INDEX _aina_nodes_parent ON _aina_nodes(parent_id, pos);

-- 暫存紀錄表：和內容同一個交易寫入，提交後搬到 log.db 再刪除。
CREATE TABLE _aina_outbox (
  change_id TEXT PRIMARY KEY,
  rev       INTEGER NOT NULL,
  body      TEXT NOT NULL                        -- JSON Change
);

-- 全文索引：每個有 search 的受追蹤列一筆，內容先在 JS 切成雙字。
CREATE VIRTUAL TABLE _aina_fts USING fts5(
  body,
  tbl UNINDEXED,
  row_key UNINDEXED,
  node_id UNINDEXED,
  tokenize = 'unicode61'
);

-- migrations/project/0002_tombstones.sql
-- 被刪除的受追蹤列留下刪除時的版本。之後有人用刪除前讀到的 basis 寫回同一個主鍵時，
-- committer 拿這個版本比對，所以會被退回，而不是當成全新的一列接受。
-- 列重新出現時這筆刪掉（列自己的 _rev 接手）；倒回時整張清空，因為 floor 已經大於所有舊版本。
CREATE TABLE _aina_tombstones (
  tbl     TEXT NOT NULL,
  row_key TEXT NOT NULL,                         -- 主鍵的 JSON，和修改紀錄的 row_key 相同
  rev     INTEGER NOT NULL,                      -- 刪除那次寫入的時鐘值
  PRIMARY KEY (tbl, row_key)
);

-- migrations/project/0003_node_revs.sql
-- 每個節點最後一次被寫到的時鐘值，committer 在同一個交易裡更新。不是版本單位，不參與衝突檢查；
-- 編輯器輪詢它，知道別人或 Agent 改過這個節點。倒回時跟著 data.db 回去，讀取時再取 max(rev, floor)。
CREATE TABLE _aina_node_revs (
  node_id TEXT PRIMARY KEY,
  rev     INTEGER NOT NULL
);

-- migrations/project/0004_imports.sql
-- 從檔案匯入的節點記得自己的來源，介面才能連回原檔，也才能再看一次當時沒帶過來的東西。
CREATE TABLE _aina_imports (
  node_id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,                         -- 檔案庫裡的原檔。之後被刪除時這裡不變
  version INTEGER NOT NULL,                      -- 匯入的是哪一版
  name    TEXT NOT NULL,                         -- 當時的檔名
  at      TEXT NOT NULL,
  lost    TEXT NOT NULL,                         -- 沒帶過來的東西，JSON 陣列
  _rev    INTEGER NOT NULL
);

-- ===================================================================
-- projects/<id>/log.db：修改紀錄和還原點清單。不跟著倒回，只新增。
-- ===================================================================

-- migrations/log/0001_init.sql
CREATE TABLE changes (
  id              TEXT PRIMARY KEY,              -- 修改編號，搬移時的冪等鍵
  kind            TEXT NOT NULL CHECK (kind IN ('content', 'event')),
  rev             INTEGER NOT NULL,              -- 內容修改的時鐘值；事件取發生時的時鐘
  at              TEXT NOT NULL,
  actor           TEXT NOT NULL,                 -- JSON ActorSnapshot：名字當下凍結
  actor_key       TEXT NOT NULL,                 -- 'user:usr_…' / 'agent:agt_…'，篩選用
  via             TEXT NOT NULL,                 -- JSON Via，例如 {"kind":"app","appId":"…"}
  action          TEXT NOT NULL,                 -- 'tree.rename_node'
  reason          TEXT,
  reason_is_claim INTEGER NOT NULL CHECK (reason_is_claim IN (0, 1)),  -- Agent 自己說的
  model           TEXT,                          -- Agent 自稱的模型
  task_id         TEXT,
  group_id        TEXT NOT NULL,                 -- task_id，或同一個身分 10 分鐘內的連續動作
  undoes          TEXT,                          -- JSON 修改編號陣列
  detail          TEXT                           -- 事件的內容，JSON
);
CREATE INDEX changes_rev ON changes(rev);
CREATE INDEX changes_group ON changes(group_id);
CREATE INDEX changes_actor ON changes(actor_key, at);

CREATE TABLE change_rows (                       -- 每一列的前後內容（不含 _rev）
  change_id TEXT NOT NULL REFERENCES changes(id),
  seq       INTEGER NOT NULL,
  tbl       TEXT NOT NULL,
  row_key   TEXT NOT NULL,                       -- 主鍵值的 JSON 陣列
  node_id   TEXT,
  rev       INTEGER NOT NULL,
  before    TEXT,                                -- NULL = 新增
  after     TEXT,                                -- NULL = 刪除
  PRIMARY KEY (change_id, seq)
);
CREATE INDEX change_rows_key ON change_rows(tbl, row_key, rev);
CREATE INDEX change_rows_node ON change_rows(node_id, rev);

CREATE TABLE restore_points (                    -- 時間軸，存在 data.db 之外
  id         TEXT PRIMARY KEY,                   -- rp_<ulid>
  at         TEXT NOT NULL,
  clock      INTEGER NOT NULL,                   -- 建立時 data.db 的時鐘
  kind       TEXT NOT NULL CHECK (kind IN ('manual', 'auto')),
  cause      TEXT NOT NULL,                      -- manual / hourly / before_rewind / before_retire / …
  name       TEXT,
  by         TEXT NOT NULL,                      -- JSON ActorSnapshot
  sha256     TEXT NOT NULL,                      -- 快照檔的雜湊
  deleted_at TEXT
);

CREATE TABLE restore_journal (                   -- 換檔的 journal，啟動時用雜湊對帳
  op_id           TEXT PRIMARY KEY,
  target_point    TEXT NOT NULL,
  before_point    TEXT NOT NULL,                 -- 倒回前自動建立的還原點，反悔就倒回它
  expected_sha256 TEXT NOT NULL,                 -- 準備好的新 data.db 的雜湊
  new_clock       INTEGER NOT NULL,
  event           TEXT NOT NULL,                 -- JSON：完成時寫進 changes 的倒回事件
  state           TEXT NOT NULL CHECK (state IN ('prepared', 'done', 'aborted')),
  at              TEXT NOT NULL
);

-- migrations/log/0002_doc_embed_titles.sql
-- 和 kinds/doc/migrations/0002_embed_titles.sql 同一件事，對象是修改紀錄裡文件區塊的前後內容：
-- `|| ''` 讓 content 維持字串，不變成巢狀的 JSON。
-- Agent 也讀得到紀錄，撤銷也會把紀錄裡的舊值寫回去，所以兩邊的形狀要一樣。
UPDATE change_rows
SET before = json_set(before,
  '$.content', json_remove(before ->> '$.content', '$.props.title') || '',
  '$.md', '![](aina://' || (before ->> '$.content' ->> '$.props.kind') || '/' || (before ->> '$.content' ->> '$.props.target')
    || CASE before ->> '$.content' ->> '$.props.view' WHEN '' THEN '' ELSE '?view=' || (before ->> '$.content' ->> '$.props.view') END
    || ')')
WHERE tbl = '_aina_doc_blocks' AND before ->> '$.content' ->> '$.type' = 'embed';

UPDATE change_rows
SET after = json_set(after,
  '$.content', json_remove(after ->> '$.content', '$.props.title') || '',
  '$.md', '![](aina://' || (after ->> '$.content' ->> '$.props.kind') || '/' || (after ->> '$.content' ->> '$.props.target')
    || CASE after ->> '$.content' ->> '$.props.view' WHEN '' THEN '' ELSE '?view=' || (after ->> '$.content' ->> '$.props.view') END
    || ')')
WHERE tbl = '_aina_doc_blocks' AND after ->> '$.content' ->> '$.type' = 'embed';

-- migrations/log/0003_apps.sql
-- 網頁的建置。不跟著專案倒回，所以舊版永遠換得回來。寫入後只補上線和要求上線的時間。
CREATE TABLE app_builds (
  id             TEXT PRIMARY KEY,               -- bld_<ulid>；檔案在 app-builds/<id>/
  node_id        TEXT NOT NULL,
  number         INTEGER,                        -- 第幾版，只有成功的才有
  input          TEXT NOT NULL,                  -- 原始碼和建置設定的雜湊，一樣就不重建
  commit_sha     TEXT NOT NULL,
  message        TEXT NOT NULL,                  -- commit 說明的第一行
  by             TEXT NOT NULL,                  -- JSON ActorSnapshot
  at             TEXT NOT NULL,
  issues         TEXT NOT NULL,                  -- JSON：失敗的原因；成功時是空陣列
  manifest       TEXT,                           -- JSON：aina.json，失敗時 NULL
  files          TEXT,                           -- JSON：建出來的檔案，失敗時 NULL
  kept_at        TEXT,                           -- 第一次上線的時間；有值就不清掉
  requested_at   TEXT,                           -- Agent 請人上線的時間
  requested_note TEXT,
  requested_by   TEXT                            -- JSON ActorSnapshot
);
CREATE INDEX app_builds_node ON app_builds(node_id, at);

-- 網頁在瀏覽器裡出的錯，同一個錯誤只記一列。
CREATE TABLE app_errors (
  node_id  TEXT NOT NULL,
  hash     TEXT NOT NULL,                        -- 版本、訊息和堆疊的雜湊
  build_id TEXT NOT NULL,
  message  TEXT NOT NULL,
  stack    TEXT NOT NULL,                        -- 已換算回原始碼的位置
  path     TEXT NOT NULL,                        -- 出錯時網頁的路徑，不含查詢字串
  count    INTEGER NOT NULL,
  first_at TEXT NOT NULL,
  last_at  TEXT NOT NULL,
  PRIMARY KEY (node_id, hash)
);

-- migrations/log/0004_database_tables.sql
-- 和 kinds/database/migrations/0003_tables.sql 同一件事，對象是修改紀錄裡欄位、列和檢視的前後內容。
-- 撤銷拿紀錄和現在的內容比對，也會把舊值寫回去，所以兩邊的形狀要一樣。
UPDATE change_rows
SET before = json_set(before, '$.table_id', 'tbl_' || substr(before ->> '$.node_id', 4)),
    after = json_set(after, '$.table_id', 'tbl_' || substr(after ->> '$.node_id', 4))
WHERE tbl IN ('_aina_db_columns', '_aina_db_rows', '_aina_db_views');

-- `|| ''` 讓 config 維持字串，不變成巢狀的 JSON。
UPDATE change_rows
SET before = json_set(before, '$.config',
  json_set(before ->> '$.config', '$.target', 'tbl_' || substr(before ->> '$.config' ->> '$.target', 4)) || '')
WHERE tbl = '_aina_db_columns' AND before ->> '$.type' = 'relation';

UPDATE change_rows
SET after = json_set(after, '$.config',
  json_set(after ->> '$.config', '$.target', 'tbl_' || substr(after ->> '$.config' ->> '$.target', 4)) || '')
WHERE tbl = '_aina_db_columns' AND after ->> '$.type' = 'relation';

-- migrations/log/0005_app_format.sql
-- 建好的檔案要怎麼提供。1 是每個 APP 一個網址的時候，2 起在 /app/<名稱>/ 底下（docs/decisions/26-app-path.md）。
ALTER TABLE app_builds ADD COLUMN format INTEGER NOT NULL DEFAULT 1;

-- migrations/log/0006_app_packages.sql
-- 每一版用到的 npm 套件，上線時給人看這一版多了和少了什麼。以前的版本只有平台自己的套件，所以是空的。
ALTER TABLE app_builds ADD COLUMN packages TEXT NOT NULL DEFAULT '[]';  -- JSON：名稱、版本和在 APP 裡佔的大小
