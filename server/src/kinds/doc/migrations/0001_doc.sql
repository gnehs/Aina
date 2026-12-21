-- 文件：每個頂層區塊一列（決定 15-1）。內容以 BlockNote JSON 為準，md 是由它產生的 Markdown。
CREATE TABLE _aina_doc_blocks (
  node_id  TEXT NOT NULL,
  block_id TEXT NOT NULL,                        -- BlockNote 的區塊編號，存檔之間不變
  pos      TEXT NOT NULL,                        -- 分數索引，插入一段只寫那一列
  content  TEXT NOT NULL,                        -- 這個頂層區塊（含子區塊）的 JSON，已通過 kinds/doc/blocks.ts
  md       TEXT NOT NULL,                        -- 這個區塊單獨轉成的 Markdown，給 Agent 讀和修改紀錄看
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, block_id)
);
