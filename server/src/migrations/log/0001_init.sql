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
