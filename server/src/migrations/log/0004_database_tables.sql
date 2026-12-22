-- 和 kinds/database/migrations/0003_tables.sql 同一件事，對象是修改紀錄裡欄位、列和檢視的前後內容。
-- 撤銷拿紀錄和現在的內容比對，也會把舊值寫回去，所以兩邊的形狀要一樣。
UPDATE change_rows
SET before = json_set(before, '$.table_id', 'tbl_' || substr(before ->> '$.node_id', 4)),
    after = json_set(after, '$.table_id', 'tbl_' || substr(after ->> '$.node_id', 4))
WHERE tbl IN ('_aina_db_columns', '_aina_db_rows', '_aina_db_views');

-- `|| ''` 讓 config 維持字串，不變成巢狀的 JSON。
UPDATE change_rows
SET before = json_set(before, '$.config',
  json_set(before ->> '$.config', '$.target', 'tbl_' || substr(before ->> '$.config' ->> '$.target', 4)) || '')
WHERE tbl = '_aina_db_columns' AND before ->> '$.type' = 'relation';

UPDATE change_rows
SET after = json_set(after, '$.config',
  json_set(after ->> '$.config', '$.target', 'tbl_' || substr(after ->> '$.config' ->> '$.target', 4)) || '')
WHERE tbl = '_aina_db_columns' AND after ->> '$.type' = 'relation';
