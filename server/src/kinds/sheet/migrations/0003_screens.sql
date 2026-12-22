-- 每個開著的試算表畫面最後一批寫成功的修改。網路斷在回應的路上時，畫面不知道有沒有寫成功，只能重送；
-- 重送的那一批在這裡找得到，就不會再寫一次，也不會被自己的寫入退回。衍生的表：不記錄、不撤銷。
CREATE TABLE _aina_sheet_screens (
  node_id TEXT NOT NULL,
  screen  TEXT NOT NULL,                         -- 畫面自己產生的隨機編號
  batch   INTEGER NOT NULL,                      -- 最後寫成功的是第幾批
  rev     INTEGER NOT NULL,                      -- 那一批的版本
  current INTEGER NOT NULL CHECK (current IN (0, 1)), -- 寫成功時，那個畫面有沒有漏看別人的修改
  PRIMARY KEY (node_id, screen)
);
