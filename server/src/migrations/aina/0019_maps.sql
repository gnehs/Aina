-- 離線地圖的快取（決定 79）。檔案在資料夾的 cache/maps/，這裡一列一個檔案。
CREATE TABLE map_cache (
  key      TEXT PRIMARY KEY,                  -- 範圍和縮放級數的雜湊
  size     INTEGER NOT NULL,
  sha256   TEXT NOT NULL,                     -- 內容的雜湊，也在檔名裡
  made_at  TEXT NOT NULL,
  used_at  TEXT NOT NULL,
  retry_at TEXT                               -- 重做失敗之後，這之前不再試
);
