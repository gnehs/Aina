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
