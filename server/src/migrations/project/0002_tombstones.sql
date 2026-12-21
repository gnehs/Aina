-- 被刪除的受追蹤列留下刪除時的版本。之後有人用刪除前讀到的 basis 寫回同一個主鍵時，
-- committer 拿這個版本比對，所以會被退回，而不是當成全新的一列接受。
-- 列重新出現時這筆刪掉（列自己的 _rev 接手）；倒回時整張清空，因為 floor 已經大於所有舊版本。
CREATE TABLE _aina_tombstones (
  tbl     TEXT NOT NULL,
  row_key TEXT NOT NULL,                         -- 主鍵的 JSON，和修改紀錄的 row_key 相同
  rev     INTEGER NOT NULL,                      -- 刪除那次寫入的時鐘值
  PRIMARY KEY (tbl, row_key)
);
