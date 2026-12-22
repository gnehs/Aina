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
