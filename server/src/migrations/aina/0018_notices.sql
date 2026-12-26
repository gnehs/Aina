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
