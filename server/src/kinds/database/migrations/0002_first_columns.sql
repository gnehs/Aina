-- 資料庫功能做好之前就建立的節點，沒有欄位也沒有檢視。補上和新建的資料庫一樣的內容（load.ts 的 initDatabase），
-- 垃圾桶裡的也補。版本用專案目前的時鐘：任何已經讀到的畫面都不算過期。
INSERT INTO _aina_db_columns (node_id, column_id, name, type, config, pos, _rev)
SELECT n.id, c.id, c.name, c.type, '{}', c.pos, (SELECT clock FROM _aina_meta)
FROM _aina_nodes n, (
  SELECT 'col_name' AS id, '名稱' AS name, 'text' AS type, 'a1' AS pos
  UNION ALL SELECT 'col_date', '日期', 'date', 'a2'
  UNION ALL SELECT 'col_type', '類別', 'select', 'a3'
) c
WHERE n.kind = 'database' AND NOT EXISTS (SELECT 1 FROM _aina_db_columns x WHERE x.node_id = n.id);

INSERT INTO _aina_db_views (node_id, view_id, name, type, config, pos, _rev)
SELECT n.id, 'view_table', '表格', 'table',
  '{"filters":[],"match":"all","sorts":[],"widths":{},"hidden":[],"summaries":{}}', 'a1', (SELECT clock FROM _aina_meta)
FROM _aina_nodes n
WHERE n.kind = 'database' AND NOT EXISTS (SELECT 1 FROM _aina_db_views v WHERE v.node_id = n.id);
