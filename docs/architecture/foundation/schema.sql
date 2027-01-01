-- Aina 底座的資料表。由 `bun run --cwd server schema:doc` 從 server/src/migrations/ 產生，不要手改。
-- 每個 .db 檔另有 _aina_migrations（migrate.ts 建立），記錄每套 migration 套到哪裡和檔案雜湊。
-- 文件、資料庫、檔案庫的表見 kinds-contract.md。

-- ===================================================================
-- aina.db：帳號、Agent、token、專案清單、授權。只有 aina 程序打開。
-- ===================================================================

-- migrations/aina/0001_init.sql
CREATE TABLE users (
  id               TEXT PRIMARY KEY,             -- usr_<ulid>
  username         TEXT NOT NULL,                -- 登入用的代號（小寫）
  name             TEXT NOT NULL,                -- 顯示名稱
  is_admin         INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),  -- decide() 從不讀這欄
  timezone         TEXT NOT NULL DEFAULT 'UTC',
  password_hash    TEXT,                         -- argon2id 的 PHC 字串（Bun.password），沒有設定密碼是 NULL
  disabled_at      TEXT,
  disabled_by      TEXT CHECK (disabled_by IN ('admin', 'idp')),  -- 身分服務只能重新啟用它自己停用的
  starter_given    INTEGER NOT NULL DEFAULT 0,   -- 第一次打開時的範例專案給過了（決定 40）
  starter_building TEXT NOT NULL DEFAULT '[]',   -- JSON：正在填內容的範例專案。之後還留著的就是做到一半
  created_at       TEXT NOT NULL,
  CHECK ((disabled_at IS NULL) = (disabled_by IS NULL))
);
CREATE UNIQUE INDEX users_username ON users(username);

-- ---- 登入 ----

-- 一列是一個瀏覽器的登入狀態。cookie 裡的代碼只存雜湊值。登出就刪掉這列。
-- method 是用什麼開啟的（link 是一次性連結，包括建立第一個管理員）。移除一種登入方式時，用它開啟的跟著結束。
CREATE TABLE logins (
  id           TEXT PRIMARY KEY,                 -- lgn_<ulid>
  user_id      TEXT NOT NULL REFERENCES users(id),
  hash         TEXT NOT NULL UNIQUE,             -- sha256(cookie 代碼)
  method       TEXT NOT NULL CHECK (method IN ('password', 'passkey', 'link', 'sso')),
  passkey_id   TEXT,                             -- method 是 passkey 時，是哪一把
  device       TEXT NOT NULL,                    -- 由 User-Agent 簡化，例如 "Safari · iOS"
  ip           TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL,                    -- 閒置到期由它算
  expires_at   TEXT NOT NULL                     -- 絕對到期
);
CREATE INDEX logins_user ON logins(user_id);

-- 一次性連結。purpose：login（伺服器指令產生）、setup（建立第一個管理員，沒有 user_id）、reset（重設帳號）。
-- 產生重設連結的人不再是啟用中的管理員時，還沒用掉的一律撤銷，他產生的邀請也是。
CREATE TABLE login_links (
  id         TEXT PRIMARY KEY,                   -- lnk_<ulid>
  purpose    TEXT NOT NULL,
  user_id    TEXT REFERENCES users(id),
  hash       TEXT NOT NULL UNIQUE,               -- sha256(連結代碼)
  created_by TEXT REFERENCES users(id),          -- 產生它的管理員，伺服器指令產生的是 NULL
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

-- 管理員產生的邀請連結。只存雜湊，用一次。
CREATE TABLE invites (
  id            TEXT PRIMARY KEY,                -- inv_<ulid>
  hash          TEXT NOT NULL UNIQUE,            -- sha256(邀請代碼)
  username      TEXT,                            -- 預先指定的帳號名稱，NULL 由受邀者自己填
  is_admin      INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_by    TEXT NOT NULL REFERENCES users(id),
  expires_at    TEXT NOT NULL,
  used_by       TEXT REFERENCES users(id),
  used_at       TEXT,
  revoked_at    TEXT,
  -- 回答過幾次「這個帳號名稱已經有人用了」。只在兌換時回答，滿 invitePolicy.takenAnswers 次邀請就作廢，
  -- 所以拿著一張邀請只能確認少數幾個名稱是否存在。
  taken_answers INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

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

-- 用過的登入 challenge，到期前不能再用。只在驗證時寫入。
CREATE TABLE spent_challenges (
  hash       TEXT PRIMARY KEY,                   -- sha256(challenge)
  expires_at TEXT NOT NULL
);

-- 這個瀏覽器登入過這個帳號的證明（device cookie）。cookie 裡是隨機代碼，這裡只存雜湊。
-- 帶著它的密碼嘗試和陌生瀏覽器的分開計數，陌生人用完一個帳號的額度也擋不到本人（auth/limits.ts）。
CREATE TABLE known_devices (
  hash         TEXT PRIMARY KEY,                 -- sha256(裝置代碼)
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX known_devices_user ON known_devices(user_id);

-- 帳號自己的安全紀錄，本人在帳號設定頁看得到。只會新增，沒有任何動作能修改或刪除，管理員也不能。
-- by_kind：self（本人，或拿著重設連結的人）、admin（by_user 是那位管理員）、server（伺服器指令）、idp（身分服務）。
-- reset_completed 的 by_* 是產生那條重設連結的人；seen_at 是本人看過提示的時間。
CREATE TABLE security_events (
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
CREATE INDEX security_events_user ON security_events(user_id, id);

-- ---- 身分服務（OIDC 和 SCIM）----

-- 身分服務裡的一個人和 Aina 帳號的連結。認人只看 issuer 加 subject，email 不存也不比對。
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

-- ---- Agent ----

CREATE TABLE agents (
  id                  TEXT PRIMARY KEY,          -- agt_<ulid>
  owner_id            TEXT NOT NULL REFERENCES users(id),
  name                TEXT NOT NULL,
  -- Agent 自己回報的系統，也就是它在哪個工具或平台上執行（「絲揪 on Rakazo」的 Rakazo）。
  -- 手動建立的沒有回報過，是 NULL。只給人看，不參與任何權限判斷。
  system              TEXT,
  can_create_projects INTEGER NOT NULL DEFAULT 0 CHECK (can_create_projects IN (0, 1)),
  revoked_at          TEXT,
  created_at          TEXT NOT NULL
);
CREATE INDEX agents_owner ON agents(owner_id);

CREATE TABLE tokens (
  id             TEXT PRIMARY KEY,               -- tok_<ulid>
  agent_id       TEXT NOT NULL REFERENCES agents(id),
  hash           TEXT NOT NULL UNIQUE,           -- sha256(token)，原文不存
  name           TEXT,
  -- listed 而且 token_projects 沒有列，就是一個專案都不能用。
  project_scope  TEXT NOT NULL CHECK (project_scope IN ('all', 'listed')),
  expires_at     TEXT,
  revoked_at     TEXT,
  last_used_at   TEXT,                           -- 從沒用過是 NULL
  last_used_from TEXT,                           -- 例如「MCP · 203.0.113.5 · node」
  created_at     TEXT NOT NULL
);
CREATE INDEX tokens_agent ON tokens(agent_id);

CREATE TABLE token_projects (                    -- project_scope 是 listed 時，能用的專案
  token_id   TEXT NOT NULL REFERENCES tokens(id),
  project_id TEXT NOT NULL,
  PRIMARY KEY (token_id, project_id)
);

-- 主人替 Agent 設定的叫醒網址。
CREATE TABLE agent_wakes (
  agent_id   TEXT PRIMARY KEY REFERENCES agents(id),
  url        TEXT NOT NULL,
  sealed     TEXT,                               -- 附在 Authorization 的 token
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

-- ---- 專案和分享 ----

CREATE TABLE projects (
  id               TEXT PRIMARY KEY,             -- prj_<ulid>；資料夾 data/projects/<id>
  name             TEXT NOT NULL,
  icon             TEXT,                         -- 圖示的名稱，NULL 用預設圖示
  owner_id         TEXT NOT NULL REFERENCES users(id),
  lifecycle        TEXT NOT NULL CHECK (lifecycle IN ('draft', 'active', 'retired')),
  -- 成員可以帶自己的 Agent 進來。關著時只有擁有者自己的 Agent 進得來。
  member_agents    INTEGER NOT NULL DEFAULT 0 CHECK (member_agents IN (0, 1)),
  created_by_agent TEXT REFERENCES agents(id),
  created_reason   TEXT,                         -- Agent 建立草稿時附的 reason，人建立的是 NULL
  retired_at       TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX projects_owner ON projects(owner_id);

-- 擁有者不需要列，由 projects.owner_id 推出。
CREATE TABLE grants (
  subject_kind    TEXT NOT NULL CHECK (subject_kind IN ('user', 'agent')),
  subject_id      TEXT NOT NULL,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  role            TEXT NOT NULL CHECK (role IN ('view', 'use', 'develop')),
  -- 這個 Agent 能不能在這個專案用主人的瀏覽器，和現在由誰操作。寫在授權列上：Agent 離開專案，允許就跟著消失。
  -- NULL：不允許（預設）。'paused'、'human' 存起來，伺服器重開後 Agent 不會自己動起來。
  browser         TEXT CHECK (browser IN ('on', 'paused', 'human')),
  -- 暫停這個 Agent 用終端機。伺服器重開後還是暫停。
  terminal_paused INTEGER NOT NULL DEFAULT 0 CHECK (terminal_paused IN (0, 1)),
  granted_by      TEXT NOT NULL,
  seen_at         TEXT,                          -- 被加進來的人看過「誰把你加進哪個專案」的時間，NULL 是還沒看到
  created_at      TEXT NOT NULL,
  PRIMARY KEY (subject_kind, subject_id, project_id)
);
CREATE INDEX grants_project ON grants(project_id);
CREATE INDEX grants_subject ON grants(subject_kind, subject_id);

-- 擁有者移出的成員 Agent。在這裡的 Agent，它的主人不能自己再加回來，要擁有者解除。
CREATE TABLE agent_blocks (
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  blocked_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, project_id)
);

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

-- 改 aina.db 的平台動作（建立、封存、解除封存）在同一個交易寫這裡，再搬到該專案的 log.db。
CREATE TABLE event_outbox (
  id         TEXT PRIMARY KEY,                   -- chg_<ulid>，也是 log.db changes 的主鍵
  project_id TEXT NOT NULL,
  body       TEXT NOT NULL                       -- JSON LogEvent
);

-- 刪掉的專案（決定 36）。這一列和刪除在同一個交易寫下，之後照它清檔案，中途停掉也會接著清。
-- 留著不刪：啟動時和每幾分鐘再對一次，編號底下還有東西就再清。
CREATE TABLE project_deletions (
  project_id TEXT PRIMARY KEY,
  at         TEXT NOT NULL
) WITHOUT ROWID;

-- ---- APP ----

-- APP 的網址：<label> 是 /app/ 後面的那一段。收到請求時還不知道是哪個專案，所以放在這裡。
CREATE TABLE app_hosts (
  label      TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL UNIQUE
);

-- 每個 APP 給誰看（決定 26「給誰看」）。沒有列就是只有擁有者和能開發的人。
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

-- ---- 瀏覽器、終端機和內網 ----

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

-- 管理員開放的內網位址，瀏覽器、終端機和自動化共用。預設一筆都沒有，所以什麼內網都連不到。
-- 內容建立後不改，只能改給誰用或刪掉：專案擁有者允許的是這一筆，不能在他不知道時換成別的位址。
CREATE TABLE open_addresses (
  id         TEXT PRIMARY KEY,                   -- adr_<ulid>
  host       TEXT NOT NULL,                      -- 主機名稱、IP 或網段（192.168.1.0/24）
  ports      TEXT NOT NULL,                      -- JSON 陣列，由小到大；[] 是全部
  browser    INTEGER NOT NULL CHECK (browser IN (0, 1)),
  terminal   INTEGER NOT NULL CHECK (terminal IN (0, 1)),
  automation INTEGER NOT NULL DEFAULT 0 CHECK (automation IN (0, 1)),
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  UNIQUE (host, ports)
);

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

-- ---- 自動化和密鑰（決定 21）----
-- 全部在 aina.db：排程要有一個地方可以問「現在該跑什麼」，而且同意、核准和密鑰不能跟著專案倒回。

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

-- ---- 伺服器 ----

-- 在畫面或用伺服器指令改過的設定（core/settings.ts，還有密碼登入的開關）。沒改過的沒有列。
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 伺服器設定的修改紀錄。只新增。存的值不能用時，退回這裡找到的上一個能用的值。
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

-- 屬於這台伺服器、要保密的設定，例如 SSO 的 client secret。sealed 是用主金鑰加密的內容（store/vault.ts）。
CREATE TABLE server_secrets (
  name       TEXT PRIMARY KEY,                   -- 用途，例如 sso.client_secret
  sealed     TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;

-- 伺服器自己產生、存起來的金鑰。passkey-login 用來簽登入的 challenge，所以發 challenge 不必寫資料庫。
CREATE TABLE server_keys (
  name  TEXT PRIMARY KEY,
  value TEXT NOT NULL                            -- base64url
);

-- migrations/aina/0002_agent_access.sql
-- AI 夥伴預設可以寫入所有專案（決定 41）。不再逐一授權，改成每個人對每個專案設一個狀態。
-- 沒有列就是可以寫入。每個人的列管他自己的 AI 夥伴，專案擁有者的列管這個專案裡所有的 AI 夥伴。
CREATE TABLE agent_access (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  access     TEXT NOT NULL CHECK (access IN ('read', 'private')),
  at         TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id)
) WITHOUT ROWID;

-- 人對一個 AI 夥伴在一個專案按過的暫停和接手。存起來，伺服器重開後它不會自己動起來。沒有列就是都沒按過。
CREATE TABLE agent_controls (
  agent_id        TEXT NOT NULL REFERENCES agents(id),
  project_id      TEXT NOT NULL REFERENCES projects(id),
  browser         TEXT NOT NULL DEFAULT 'on' CHECK (browser IN ('on', 'paused', 'human')),
  terminal_paused INTEGER NOT NULL DEFAULT 0 CHECK (terminal_paused IN (0, 1)),
  PRIMARY KEY (agent_id, project_id)
) WITHOUT ROWID;
INSERT INTO agent_controls (agent_id, project_id, browser, terminal_paused)
SELECT subject_id, project_id, ifnull(browser, 'on'), terminal_paused FROM grants
WHERE subject_kind = 'agent' AND (browser IN ('paused', 'human') OR terminal_paused = 1);

-- 用瀏覽器和建立專案改成每個 AI 夥伴一個開關，預設都開。
ALTER TABLE agents ADD COLUMN can_browse INTEGER NOT NULL DEFAULT 1 CHECK (can_browse IN (0, 1));
UPDATE agents SET can_create_projects = 1;

-- 只剩成員的角色。擁有者不需要列，由 projects.owner_id 推出。
CREATE TABLE members (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  role       TEXT NOT NULL CHECK (role IN ('view', 'use', 'develop')),
  granted_by TEXT NOT NULL,
  seen_at    TEXT,                               -- 被加進來的人看過「誰把你加進哪個專案」的時間，NULL 是還沒看到
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id)
);
INSERT INTO members (user_id, project_id, role, granted_by, seen_at, created_at)
SELECT subject_id, project_id, role, granted_by, seen_at, created_at FROM grants
WHERE subject_kind = 'user' ORDER BY rowid;
DROP TABLE grants;
CREATE INDEX members_project ON members(project_id);

DROP TABLE agent_blocks;

-- migrations/aina/0003_avatars.sql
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

-- migrations/aina/0004_personas.sql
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

-- migrations/aina/0005_remove_wake.sql
-- 自動化不再叫醒 AI 夥伴（決定 21 的更新）。叫醒用的自動化連同執行紀錄和事件編號一起刪掉。
-- 刪掉的地方要清成零：叫醒的 token 雖然加密過，也不留在資料庫檔裡。
PRAGMA secure_delete = ON;
DELETE FROM triggers WHERE json_extract(action, '$.kind') = 'wake';
DROP TABLE agent_wakes;
DROP INDEX triggers_waking;
ALTER TABLE triggers DROP COLUMN wakes;
ALTER TABLE triggers DROP COLUMN consent;
PRAGMA secure_delete = FAST;

-- migrations/aina/0006_agent_projects.sql
-- 每個 AI 夥伴自己能用哪些專案（決定 45）。'all'：全部專案，下面的列是例外，沒有列就是可以寫入。
-- 'listed'：只有清單上的，其他都是私人，之後新增的專案也看不到。
ALTER TABLE agents ADD COLUMN project_scope TEXT NOT NULL DEFAULT 'all' CHECK (project_scope IN ('all', 'listed'));
-- 有沒有過清單。第一次改成 'listed' 時才從它進得去的專案開始，之後都用留著的那一份。
ALTER TABLE agents ADD COLUMN has_project_list INTEGER NOT NULL DEFAULT 0 CHECK (has_project_list IN (0, 1));

-- 人替一個 AI 夥伴在一個專案選的。只會比「可以寫入／只讀／私人」那兩層更嚴，三者取最嚴的。
CREATE TABLE agent_projects (
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  access     TEXT NOT NULL CHECK (access IN ('write', 'read', 'private')),
  -- 在不在清單上。只有 'listed' 時才會變，所以改成 'all' 再改回來，清單還是原來那些專案。
  listed     INTEGER NOT NULL CHECK (listed IN (0, 1)),
  at         TEXT NOT NULL,
  PRIMARY KEY (agent_id, project_id)
) WITHOUT ROWID;

-- migrations/aina/0007_app_consents.sql
-- 擁有者同意一個 APP 可以連到哪裡（決定 46）。不在專案裡，所以撤銷和倒回都碰不到。
CREATE TABLE app_consents (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind       TEXT NOT NULL CHECK (kind IN ('site', 'connect')),
  target     TEXT NOT NULL,  -- site：主機名稱。connect：連接名稱
  detail     TEXT NOT NULL,  -- site：空字串。connect：固定順序的 JSON，任何一項變了就不算同意
  agreed_by  TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, kind, target)
);
CREATE INDEX app_consents_project ON app_consents(project_id);

-- migrations/aina/0008_app_keys.sql
-- 人貼給 APP 連接用的金鑰（決定 28）。內容用主金鑰加密。不在專案裡，所以撤銷和倒回都碰不到。
CREATE TABLE app_keys (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 貼上時畫面上寫的網址、標頭和前綴，任何一項不同就不能用
  header     TEXT NOT NULL,
  prefix     TEXT NOT NULL,
  write      INTEGER NOT NULL CHECK (write IN (0, 1)),  -- 貼的時候畫面上寫能不能修改
  sealed     TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_keys_project ON app_keys(project_id);

-- migrations/aina/0009_auto_publish.sql
-- AI 夥伴自己上線 APP（決定 54）。
-- 從什麼時候起推上去的版本會自動上線。空的：每次都要擁有者自己按。現有的專案從升級的這一刻開始。
ALTER TABLE projects ADD COLUMN apps_live_from TEXT;
UPDATE projects SET apps_live_from = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- 一個 APP 連不連得到一個位址，外部網站和後端的服務共用。沒有列就是連不到。
CREATE TABLE app_reach (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  address    TEXT NOT NULL,  -- http(s)://主機[:埠]
  open       INTEGER NOT NULL CHECK (open IN (0, 1)),
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, address)
);
CREATE INDEX app_reach_project ON app_reach(project_id);
-- 只有現在的擁有者同意過的才算數，和升級前一樣。
INSERT OR IGNORE INTO app_reach (node_id, project_id, address, open, at)
  SELECT c.node_id, c.project_id,
    CASE c.kind WHEN 'site' THEN 'https://' || c.target ELSE json_extract(c.detail, '$[0]') END, 1, c.at
  FROM app_consents c JOIN projects p ON p.id = c.project_id AND p.owner_id = c.agreed_by;
DROP TABLE app_consents;

-- 擁有者還沒看過的上線通知，一個 APP 最多一則。
CREATE TABLE app_notices (
  node_id    TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  build_id   TEXT NOT NULL,
  number     INTEGER NOT NULL,
  before     TEXT,           -- 換掉的那個建置。第一次上線是 NULL
  message    TEXT NOT NULL,
  by         TEXT NOT NULL,  -- JSON：上線的 AI 夥伴
  opened     TEXT NOT NULL,  -- JSON：還沒看過的新增位址
  at         TEXT NOT NULL
);
CREATE INDEX app_notices_project ON app_notices(project_id);

-- 貼金鑰時 aina.json 宣告能不能寫。write 是貼的人選的。
ALTER TABLE app_keys ADD COLUMN declared_write INTEGER NOT NULL DEFAULT 0 CHECK (declared_write IN (0, 1));
UPDATE app_keys SET declared_write = write;

-- migrations/aina/0010_user_language.sql
-- 介面語言（決定 59）。NULL 是沒有選過：網頁跟著瀏覽器，AI 夥伴讀到的跟著伺服器的預設語言。
ALTER TABLE users ADD COLUMN language TEXT;

-- migrations/aina/0011_project_order.sql
-- 側邊欄裡專案的順序，每個人排自己的。沒有列就是還沒排過，排在排過的後面。
CREATE TABLE project_places (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  place      INTEGER NOT NULL,
  PRIMARY KEY (user_id, project_id)
) WITHOUT ROWID;

-- migrations/aina/0012_passwords.sql
-- 密碼管理器（決定 65）。帳號密碼和金鑰放在同一張表：帳號和密碼一起加密在 sealed，header 和 prefix 是空字串。
ALTER TABLE secrets ADD COLUMN kind TEXT NOT NULL DEFAULT 'key' CHECK (kind IN ('key', 'login'));

-- APP 的哪個連接用哪一組帳號密碼登入。只記選了誰，沒有內容；那一組刪掉時一起刪。
CREATE TABLE app_logins (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 選的時候畫面上寫的網址，不同就不能用
  secret_id  TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_logins_project ON app_logins(project_id);
CREATE INDEX app_logins_secret ON app_logins(secret_id);

-- migrations/aina/0013_secret_fields.sql
-- 密碼管理器改成通用的（決定 65）：四種類型、自己加的欄位、不限網站的項目、AI 夥伴能不能用。
-- sealed 的內容不能在這裡改，因為 migration 沒有主金鑰：舊的格式留著，讀的時候才認（actions/secrets.ts）。
--
-- CHECK 只能靠重建表來改。secret_uses 和 app_logins 用 ON DELETE CASCADE 指著 secrets，直接刪掉舊表會連它們的
-- 列一起刪。所以三張都先抄好，先丟子表再丟母表，最後改名；改名時 SQLite 會一起改指向它的外鍵。
CREATE TABLE secrets_new (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  kind       TEXT NOT NULL CHECK (kind IN ('login', 'identity', 'custom', 'key')),
  name       TEXT NOT NULL,
  sites      TEXT,                               -- JSON：能用的網站。NULL：不限
  agents     INTEGER NOT NULL CHECK (agents IN (0, 1)),  -- AI 夥伴能不能用。0：對他們等於不存在
  header     TEXT NOT NULL,                      -- 只有 key 用：放在哪個標頭
  prefix     TEXT NOT NULL,                      -- 只有 key 用：前面加的字，例如 'Bearer '
  sealed     TEXT NOT NULL,                      -- store/vault.ts：欄位的名稱、種類和內容
  filled_by  TEXT NOT NULL REFERENCES users(id), -- 誰填了隱藏的內容。不限網站時，只有他能同意新的網站
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK ((user_id IS NULL) <> (project_id IS NULL)),
  CHECK (kind <> 'key' OR sites IS NOT NULL)
) WITHOUT ROWID;
-- 舊的帳號密碼是只給 APP 用的，所以升級後 AI 夥伴還是看不到。
INSERT INTO secrets_new
  SELECT id, user_id, project_id, kind, name, sites, kind = 'key', header, prefix, sealed, updated_by, updated_by, updated_at
  FROM secrets;

CREATE TABLE secret_uses_new (
  id        INTEGER PRIMARY KEY,
  secret_id TEXT NOT NULL REFERENCES secrets_new(id) ON DELETE CASCADE,
  at        TEXT NOT NULL,
  by        TEXT NOT NULL,                       -- JSON：哪個 Agent、哪個自動化或哪個 APP
  host      TEXT NOT NULL,                       -- 讀文字欄位時是空字串
  method    TEXT NOT NULL,                       -- HTTP 的方法，或 fill（填進網頁）、read（讀文字欄位）
  result    TEXT NOT NULL,                       -- 狀態碼、ok，或失敗的代號
  fields    TEXT NOT NULL                        -- JSON：用了哪些欄位的名稱
);
INSERT INTO secret_uses_new SELECT id, secret_id, at, by, host, method, result, '[]' FROM secret_uses;

CREATE TABLE app_logins_new (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 選的時候畫面上寫的網址，不同就不能用
  fields     TEXT NOT NULL,  -- JSON：選的時候 APP 要的欄位，不同就不能用
  secret_id  TEXT NOT NULL REFERENCES secrets_new(id) ON DELETE CASCADE,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
INSERT INTO app_logins_new
  SELECT node_id, project_id, connection, holder, url, '["username","password"]', secret_id, updated_by, updated_at
  FROM app_logins;

DROP TABLE secret_uses;
DROP TABLE app_logins;
DROP TABLE secrets;
ALTER TABLE secrets_new RENAME TO secrets;
ALTER TABLE secret_uses_new RENAME TO secret_uses;
ALTER TABLE app_logins_new RENAME TO app_logins;
CREATE UNIQUE INDEX secrets_of_user ON secrets (user_id, name) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX secrets_of_project ON secrets (project_id, name) WHERE project_id IS NOT NULL;
CREATE INDEX secret_uses_of ON secret_uses (secret_id, id);
CREATE INDEX app_logins_project ON app_logins(project_id);
CREATE INDEX app_logins_secret ON app_logins(secret_id);

-- 不限網站的項目，人同意過 AI 夥伴填隱藏欄位的網站。
CREATE TABLE secret_hosts (
  secret_id TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  origin    TEXT NOT NULL,                       -- 含協定和埠，例如 https://www.example.com
  agreed_by TEXT NOT NULL REFERENCES users(id),
  at        TEXT NOT NULL,
  PRIMARY KEY (secret_id, origin)
) WITHOUT ROWID;

-- migrations/aina/0014_sidebar_sections.sql
-- 側邊欄的區段（決定 69）：每個人把專案分類用的，只影響自己看到的。刪掉區段前要先把 section_id 清成 NULL。
CREATE TABLE sidebar_sections (
  id      TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name    TEXT NOT NULL,
  place   INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX sidebar_sections_user ON sidebar_sections (user_id);
-- 和順序放在同一列，搬位置和換區段是同一次寫入。NULL：沒放進區段。
ALTER TABLE project_places ADD COLUMN section_id TEXT REFERENCES sidebar_sections(id);

-- migrations/aina/0015_calendar_hidden.sql
-- 行事曆上被關掉的專案和資料庫（決定 68）：每個人自己的，只影響自己看到的。只記關掉的，以後新增的會自己出現。
-- overall 是 1 時屬於總行事曆，0 時屬於 project_id 那個專案自己的行事曆。node_id 空字串是整個專案。
CREATE TABLE calendar_hidden (
  user_id    TEXT NOT NULL REFERENCES users(id),
  overall    INTEGER NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL,
  PRIMARY KEY (user_id, overall, project_id, node_id)
) WITHOUT ROWID;

-- migrations/aina/0016_login_suggestions.sql
-- AI 夥伴推薦 APP 的某個連接用密碼管理器的哪一項（決定 65）。只是推薦，什麼都不給：要人按了才記進 app_logins。
CREATE TABLE app_login_suggestions (
  node_id    TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection TEXT NOT NULL,
  holder     TEXT NOT NULL,  -- 和 app_logins 相同。each：那個人的 id。project：空字串
  url        TEXT NOT NULL,  -- 推薦時宣告的網址和欄位，不同就不顯示
  fields     TEXT NOT NULL,
  secret_id  TEXT NOT NULL REFERENCES secrets(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  note       TEXT NOT NULL,  -- AI 夥伴給人看的一句話
  at         TEXT NOT NULL,
  PRIMARY KEY (node_id, connection, holder)
);
CREATE INDEX app_login_suggestions_project ON app_login_suggestions(project_id);
CREATE INDEX app_login_suggestions_secret ON app_login_suggestions(secret_id);

-- migrations/aina/0017_push.sql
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

-- migrations/aina/0018_notices.sql
-- 通知頁（決定 76）。通知本身每次從現有資料算出來，這裡只存每個人說過看到了什麼。

-- 按過「知道了」的錯誤。item 說的是哪一件事，at 是按的時候看到的最後一次發生時間：之後又發生才再列出來。
CREATE TABLE notice_dismissed (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  item       TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id, item)
) WITHOUT ROWID;

-- 修改紀錄看到哪裡：看過的最新一條的時間。
CREATE TABLE notice_seen (
  user_id    TEXT PRIMARY KEY REFERENCES users(id),
  changes_at TEXT NOT NULL
) WITHOUT ROWID;

-- migrations/aina/0019_maps.sql
-- 離線地圖的快取（決定 79）。檔案在資料夾的 cache/maps/，這裡一列一個檔案。
CREATE TABLE map_cache (
  key      TEXT PRIMARY KEY,                  -- 範圍和縮放級數的雜湊
  size     INTEGER NOT NULL,
  sha256   TEXT NOT NULL,                     -- 內容的雜湊，也在檔名裡
  made_at  TEXT NOT NULL,
  used_at  TEXT NOT NULL,
  retry_at TEXT                               -- 重做失敗之後，這之前不再試
);

-- migrations/aina/0020_built_in_tools.sql
-- Whether AI agents may use a project's terminal and browser (docs/decisions/84). Its owner sets them. Here and
-- not in data.db: going back to a restore point must not change who may do what. NULL: a project from before,
-- not decided yet, which counts as off until its former nodes have been read (store/built-in-tools.ts).
ALTER TABLE projects ADD COLUMN agent_terminal INTEGER CHECK (agent_terminal IN (0, 1));
ALTER TABLE projects ADD COLUMN agent_browser INTEGER CHECK (agent_browser IN (0, 1));

-- migrations/aina/0021_calendar_feeds.sql
-- 行事曆訂閱（決定 88）：每個人每個行事曆最多一條。project_id 是 NULL 的那條是總行事曆。關閉就刪掉那一列。
CREATE TABLE calendar_feeds (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  secret     TEXT NOT NULL UNIQUE,  -- 原文，本人才能再複製同一個網址（決定 34）
  language   TEXT NOT NULL,         -- 建立時畫面的語言，帳號沒有選語言時用它
  made_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX calendar_feeds_one ON calendar_feeds(user_id, ifnull(project_id, ''));

-- 除了名稱和時間，還要附上的欄位。只記選了的，新增的欄位不會自己出現。
CREATE TABLE calendar_feed_columns (
  feed_id    TEXT NOT NULL REFERENCES calendar_feeds(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id),
  table_id   TEXT NOT NULL,
  column_id  TEXT NOT NULL,
  PRIMARY KEY (feed_id, table_id, column_id)
) WITHOUT ROWID;

-- migrations/aina/0022_view_link_secret.sql
-- View-link secrets were kept in the clear (決定 34：擁有者要能再複製同一條連結的網址，所以值必須能還原）。
-- 改成用祕密的雜湊來查（跟其他所有憑證一樣），另存一份封存的複本（store/vault.ts）來重建網址。
-- migration 沒有主金鑰，封不了，所以舊的原文先放進 legacy_secret，伺服器啟動時才逐列封存並清掉
-- （actions/view-links.ts）；之後的版本再把 legacy_secret 拿掉。
-- secret 原本是 NOT NULL UNIQUE，要改成可還原的兩欄只能重建表。沒有別的表指向 view_links。
CREATE TABLE view_links_new (
  id            TEXT PRIMARY KEY,                   -- vln_<ulid>
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id       TEXT,                               -- NULL：整個專案
  library       INTEGER NOT NULL CHECK (library IN (0, 1)), -- 也顯示檔案庫，只有整個專案的才能
  secret_hash   TEXT UNIQUE,                        -- sha256(原文)，查詢用。補轉前為 NULL（SQLite 允許多個 NULL）
  secret_sealed TEXT,                               -- store/vault.ts 封存的原文，重建網址用
  legacy_secret TEXT,                               -- 升級前的原文，補轉後清成 NULL
  made_by       TEXT NOT NULL REFERENCES users(id),
  at            TEXT NOT NULL,
  CHECK (node_id IS NULL OR library = 0)
);
INSERT INTO view_links_new (id, project_id, node_id, library, legacy_secret, made_by, at)
  SELECT id, project_id, node_id, library, secret, made_by, at FROM view_links;
DROP TABLE view_links;
ALTER TABLE view_links_new RENAME TO view_links;
-- 一個範圍只有一條。
CREATE UNIQUE INDEX view_links_scope ON view_links(project_id, ifnull(node_id, ''));

-- migrations/aina/0023_pins.sql
-- 首頁的釘選（決定 90）：每個人釘的頁面和順序，只影響自己。看不到的節點讀的時候略過，列留著，
-- 節點還原或權限回來就再出現。
CREATE TABLE pins (
  user_id    TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  node_id    TEXT NOT NULL,
  place      INTEGER NOT NULL,
  PRIMARY KEY (user_id, project_id, node_id)
) WITHOUT ROWID;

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

-- 被刪除的受追蹤列留下刪除時的版本。之後有人用刪除前讀到的 basis 寫回同一個主鍵時，
-- committer 拿這個版本比對，所以會被退回，而不是當成全新的一列接受。
-- 列重新出現時這筆刪掉（列自己的 _rev 接手）；倒回時整張清空，因為 floor 已經大於所有舊版本。
CREATE TABLE _aina_tombstones (
  tbl     TEXT NOT NULL,
  row_key TEXT NOT NULL,                         -- 主鍵的 JSON，和修改紀錄的 row_key 相同
  rev     INTEGER NOT NULL,                      -- 刪除那次寫入的時鐘值
  PRIMARY KEY (tbl, row_key)
);

-- 每個節點最後一次被寫到的時鐘值，committer 在同一個交易裡更新。不是版本單位，不參與衝突檢查；
-- 編輯器輪詢它，知道別人或 Agent 改過這個節點。倒回時跟著 data.db 回去，讀取時再取 max(rev, floor)。
CREATE TABLE _aina_node_revs (
  node_id TEXT PRIMARY KEY,
  rev     INTEGER NOT NULL
);

-- 從檔案匯入的節點記得自己的來源，介面才能連回原檔，也才能再看一次當時沒帶過來的東西。受追蹤。
CREATE TABLE _aina_imports (
  node_id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,                         -- 檔案庫裡的原檔。之後被刪除時這裡不變
  version INTEGER NOT NULL,                      -- 匯入的是哪一版
  name    TEXT NOT NULL,                         -- 當時的檔名
  at      TEXT NOT NULL,
  lost    TEXT NOT NULL,                         -- 沒帶過來的東西，JSON 陣列
  _rev    INTEGER NOT NULL
);

-- migrations/project/0002_search_keys.sql
-- 全文索引只留詞，不再另存一份內文，也不再記每一筆屬於哪一列：那些欄位在 FTS5 裡沒有索引，
-- 每次寫入都要讀過整個專案的索引，才找得到要拿掉的那一筆。
CREATE TABLE _aina_fts_rows (
  id      INTEGER PRIMARY KEY,                   -- _aina_fts 的 rowid
  tbl     TEXT NOT NULL,
  row_key TEXT NOT NULL,                         -- 主鍵的 JSON，和修改紀錄的 row_key 相同
  node_id TEXT,                                  -- NULL = 不屬於任何節點的列，例如檔案
  UNIQUE (tbl, row_key)
);
INSERT INTO _aina_fts_rows (id, tbl, row_key, node_id) SELECT rowid, tbl, row_key, node_id FROM _aina_fts;

CREATE VIRTUAL TABLE _aina_fts_words USING fts5(
  body,
  content = '',
  contentless_delete = 1,
  tokenize = 'unicode61'
);
-- 舊索引存的就是切好的詞，不用再切一次。
INSERT INTO _aina_fts_words (rowid, body) SELECT rowid, body FROM _aina_fts;
DROP TABLE _aina_fts;
ALTER TABLE _aina_fts_words RENAME TO _aina_fts;

-- migrations/project/0003_built_in_tools.sql
-- The terminal and the browser are no longer nodes of the tree (docs/decisions/84).

-- What the tree held of them: for their old addresses, and for deciding once whether AI agents may use them.
-- agents_saw: neither the node nor anything above it was kept from agents. live: neither was in the trash.
CREATE TABLE _aina_former_tools (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  agents_saw INTEGER NOT NULL CHECK (agents_saw IN (0, 1)),
  live       INTEGER NOT NULL CHECK (live IN (0, 1))
);
WITH RECURSIVE down (id, kind, hidden, trashed) AS (
  SELECT id, kind, agent_hidden, deleted_at IS NOT NULL FROM _aina_nodes WHERE parent_id IS NULL
  UNION ALL
  SELECT n.id, n.kind, max(d.hidden, n.agent_hidden), max(d.trashed, n.deleted_at IS NOT NULL)
  FROM down d JOIN _aina_nodes n ON n.parent_id = d.id
)
INSERT INTO _aina_former_tools (id, kind, agents_saw, live)
SELECT id, kind, 1 - hidden, 1 - trashed FROM down WHERE kind IN ('terminal', 'browser');

-- The pages under them go to the nearest ordinary node above, through any run of these two kinds. `top` is
-- the outermost of the run: the pages take its place among its siblings, in the order they were read in.
-- A page that could not be seen because one of the run was kept from agents, or was in the trash, is marked
-- so itself. What hid it from higher up still does.
CREATE TEMP TABLE _aina_moving AS
WITH RECURSIVE under (id, kind, home, top_pos, top_id, path, hidden, deleted_at) AS (
  SELECT c.id, c.kind, t.parent_id, t.pos, t.id, c.pos || ' ' || c.id, t.agent_hidden, t.deleted_at
  FROM _aina_nodes t JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE t.kind IN ('terminal', 'browser')
    AND NOT EXISTS (SELECT 1 FROM _aina_nodes p WHERE p.id = t.parent_id AND p.kind IN ('terminal', 'browser'))
  UNION ALL
  SELECT c.id, c.kind, u.home, u.top_pos, u.top_id, u.path || ' ' || c.pos || ' ' || c.id,
         max(u.hidden, t.agent_hidden), coalesce(u.deleted_at, t.deleted_at)
  FROM under u JOIN _aina_nodes t ON t.id = u.id JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE u.kind IN ('terminal', 'browser')
)
SELECT id, home, hidden, deleted_at,
       -- After the place of `top`, and before the next sibling even where that one's position begins with it.
       top_pos || '000000000000'
         || printf('%06d', row_number() OVER (PARTITION BY home ORDER BY top_pos, top_id, path)) || '1' AS pos
FROM under WHERE kind NOT IN ('terminal', 'browser');

UPDATE _aina_nodes SET
  parent_id = m.home,
  pos = m.pos,
  agent_hidden = max(_aina_nodes.agent_hidden, m.hidden),
  deleted_at = coalesce(_aina_nodes.deleted_at, m.deleted_at)
FROM temp._aina_moving AS m WHERE _aina_nodes.id = m.id;
DROP TABLE temp._aina_moving;

DELETE FROM _aina_fts WHERE rowid IN
  (SELECT id FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM _aina_former_tools));
DELETE FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM _aina_former_tools);
DELETE FROM _aina_node_revs WHERE node_id IN (SELECT id FROM _aina_former_tools);
DELETE FROM _aina_nodes WHERE id IN (SELECT id FROM _aina_former_tools);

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
  sha256     TEXT NOT NULL,                      -- 頁面影像的雜湊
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

-- APP 的建置。不跟著專案倒回，所以舊版永遠換得回來。寫入後只補上線和要求上線的時間。
CREATE TABLE app_builds (
  id             TEXT PRIMARY KEY,               -- bld_<ulid>；檔案在 app-builds/<id>/
  node_id        TEXT NOT NULL,
  number         INTEGER,                        -- 第幾版，只有成功的才有
  input          TEXT NOT NULL,                  -- 原始碼和建置設定的雜湊，一樣就不重建
  commit_sha     TEXT NOT NULL,
  message        TEXT NOT NULL,                  -- commit 說明的第一行
  by             TEXT NOT NULL,                  -- JSON ActorSnapshot
  at             TEXT NOT NULL,
  issues         TEXT NOT NULL,                  -- JSON：失敗的原因；成功時是執行起來會有問題的地方
  manifest       TEXT,                           -- JSON：aina.json，失敗時 NULL
  files          TEXT,                           -- JSON：建出來的檔案，失敗時 NULL
  packages       TEXT NOT NULL,                  -- JSON：用到的 npm 套件，名稱、版本和在 APP 裡佔的大小
  kept_at        TEXT,                           -- 第一次上線的時間；有值就不清掉
  requested_at   TEXT,                           -- Agent 請人上線的時間
  requested_note TEXT,
  requested_by   TEXT                            -- JSON ActorSnapshot
);
CREATE INDEX app_builds_node ON app_builds(node_id, at);

-- APP 在瀏覽器裡出的錯，同一個錯誤只記一列。
CREATE TABLE app_errors (
  node_id  TEXT NOT NULL,
  hash     TEXT NOT NULL,                        -- 版本、訊息和堆疊的雜湊
  build_id TEXT NOT NULL,
  message  TEXT NOT NULL,
  stack    TEXT NOT NULL,                        -- 已換算回原始碼的位置
  path     TEXT NOT NULL,                        -- 出錯時 APP 的路徑，不含查詢字串
  count    INTEGER NOT NULL,
  first_at TEXT NOT NULL,
  last_at  TEXT NOT NULL,
  PRIMARY KEY (node_id, hash)
);

-- migrations/log/0002_app_runs.sql
-- APP 後端的每次執行（決定 28），每個 APP 留最近 1,000 次或 7 天。
CREATE TABLE app_runs (
  id         INTEGER PRIMARY KEY,
  node_id    TEXT NOT NULL,
  mode       TEXT NOT NULL,                      -- live、preview、dev
  build      TEXT NOT NULL,                      -- 版本的 id；開發中是 dev-<程式的雜湊>
  who        TEXT NOT NULL,                      -- 使用者的 id，AI 夥伴是 agent:<id>
  what       TEXT NOT NULL,                      -- 方法和路徑（沒有查詢字串），或 scheduled
  at         TEXT NOT NULL,
  ms         INTEGER NOT NULL,
  status     INTEGER,
  failure    TEXT,                               -- busy、timeout、crashed、threw、unavailable
  detail     TEXT,                               -- 錯誤的內容，已換算回原始碼的位置
  places     TEXT,                               -- 只有原始碼的位置
  finished   INTEGER NOT NULL,                   -- waitUntil 做完了沒有
  cpu_ms     INTEGER,
  memory_mb  INTEGER,
  output     TEXT NOT NULL                       -- console 的輸出
);
CREATE INDEX app_runs_node ON app_runs(node_id, id);

-- migrations/log/0003_point_builds.sql
-- 這個還原點裡每個 APP 上線的是哪個建置（決定 73），JSON 陣列。只留得到的舊版本由它決定。
-- NULL：還不知道，是有這一欄以前建的。補上之前，這個專案的版本一個都不清。
ALTER TABLE restore_points ADD COLUMN live_builds TEXT;
