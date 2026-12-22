-- 嵌入區塊不再存目標節點的標題：標題要依讀的人看得到什麼來決定，存起來會讓 Agent 讀到隱藏節點的標題。
-- 從已經存的區塊拿掉標題，md 換成沒有標題的那一行，搜尋索引裡的標題也刪掉。
UPDATE _aina_doc_blocks
SET content = json_remove(content, '$.props.title'),
    md = '![](aina://' || json_extract(content, '$.props.kind') || '/' || json_extract(content, '$.props.target')
      || CASE json_extract(content, '$.props.view') WHEN '' THEN '' ELSE '?view=' || json_extract(content, '$.props.view') END
      || ')'
WHERE json_extract(content, '$.type') = 'embed';

DELETE FROM _aina_fts
WHERE tbl = '_aina_doc_blocks'
  AND row_key IN (
    SELECT json_array(node_id, block_id) FROM _aina_doc_blocks WHERE json_extract(content, '$.type') = 'embed'
  );
