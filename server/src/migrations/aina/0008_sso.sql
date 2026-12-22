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
