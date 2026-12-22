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
