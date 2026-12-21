-- 每個節點最後一次被寫到的時鐘值，committer 在同一個交易裡更新。不是版本單位，不參與衝突檢查；
-- 編輯器輪詢它，知道別人或 Agent 改過這個節點。倒回時跟著 data.db 回去，讀取時再取 max(rev, floor)。
CREATE TABLE _aina_node_revs (
  node_id TEXT PRIMARY KEY,
  rev     INTEGER NOT NULL
);
