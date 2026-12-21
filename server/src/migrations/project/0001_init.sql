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
