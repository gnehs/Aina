-- 和 kinds/doc/migrations/0002_embed_titles.sql 同一件事，對象是修改紀錄裡文件區塊的前後內容：
-- `|| ''` 讓 content 維持字串，不變成巢狀的 JSON。
-- Agent 也讀得到紀錄，撤銷也會把紀錄裡的舊值寫回去，所以兩邊的形狀要一樣。
UPDATE change_rows
SET before = json_set(before,
  '$.content', json_remove(before ->> '$.content', '$.props.title') || '',
  '$.md', '![](aina://' || (before ->> '$.content' ->> '$.props.kind') || '/' || (before ->> '$.content' ->> '$.props.target')
    || CASE before ->> '$.content' ->> '$.props.view' WHEN '' THEN '' ELSE '?view=' || (before ->> '$.content' ->> '$.props.view') END
    || ')')
WHERE tbl = '_aina_doc_blocks' AND before ->> '$.content' ->> '$.type' = 'embed';

UPDATE change_rows
SET after = json_set(after,
  '$.content', json_remove(after ->> '$.content', '$.props.title') || '',
  '$.md', '![](aina://' || (after ->> '$.content' ->> '$.props.kind') || '/' || (after ->> '$.content' ->> '$.props.target')
    || CASE after ->> '$.content' ->> '$.props.view' WHEN '' THEN '' ELSE '?view=' || (after ->> '$.content' ->> '$.props.view') END
    || ')')
WHERE tbl = '_aina_doc_blocks' AND after ->> '$.content' ->> '$.type' = 'embed';
