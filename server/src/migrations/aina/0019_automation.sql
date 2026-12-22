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
