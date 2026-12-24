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
