-- 一列是一個「APP」節點。跟著專案一起倒回，所以上線的是哪一版也會一起回去。
CREATE TABLE _aina_apps (
  node_id TEXT PRIMARY KEY,
  dir     TEXT NOT NULL,                         -- repo 裡的 apps/<dir>/，建立後不改
  live    TEXT,                                  -- 上線的建置（log.db app_builds.id）；NULL 是還沒上線
  _rev    INTEGER NOT NULL
);
CREATE UNIQUE INDEX _aina_apps_dir ON _aina_apps(dir);

-- 整個專案一個 repo，所以只有一列。還原點靠它記得當時的程式是哪個 commit。
CREATE TABLE _aina_app_repo (
  branch TEXT PRIMARY KEY,                       -- 'main'
  head   TEXT NOT NULL,
  _rev   INTEGER NOT NULL
);
