-- 一個資料庫有很多張表（決定 24）。現有的每個資料庫變成有一張表，名稱是節點現在的標題，垃圾桶裡的也一樣。
-- 第一張表的編號由節點編號算出來：nd_X 的是 tbl_X。關聯和修改紀錄（migrations/log/0004）因此不用查表就能改寫。
-- 列、欄位、檢視的主鍵和 _rev 都不變，已經讀到的畫面不算過期。
CREATE TABLE _aina_db_tables (
  table_id   TEXT PRIMARY KEY,                   -- tbl_…，整個伺服器不重複，關聯只存這個編號
  node_id    TEXT NOT NULL,
  name       TEXT NOT NULL,                      -- 同一個資料庫裡，還在的表不能同名
  pos        TEXT NOT NULL,                      -- 分數索引，分頁的順序
  deleted_at TEXT,                               -- 軟刪除；欄位、列和檢視留著，復原時一起回來
  _rev       INTEGER NOT NULL
);
CREATE INDEX _aina_db_tables_node ON _aina_db_tables(node_id);

-- _rev 是 0：這是同一份資料換一種放法，不是誰改了它。升級前打開的畫面和 APP 才能繼續寫。
INSERT INTO _aina_db_tables (table_id, node_id, name, pos, deleted_at, _rev)
SELECT 'tbl_' || substr(n.id, 4), n.id, coalesce(nullif(trim(substr(trim(n.title), 1, 100)), ''), '資料表 1'), 'a1', NULL, 0
FROM _aina_nodes n WHERE n.kind = 'database';

-- 建立後又撤銷的資料庫沒有節點，但重做會把它的欄位和檢視寫回來。先把它們要屬於的表放好。
INSERT OR IGNORE INTO _aina_db_tables (table_id, node_id, name, pos, deleted_at, _rev)
SELECT DISTINCT 'tbl_' || substr(row_key ->> 0, 4), row_key ->> 0, '資料表 1', 'a1', NULL, 0
FROM _aina_tombstones WHERE tbl = '_aina_db_views' AND (row_key ->> 0) NOT IN (SELECT id FROM _aina_nodes);

ALTER TABLE _aina_db_columns ADD COLUMN table_id TEXT NOT NULL DEFAULT '';
ALTER TABLE _aina_db_rows ADD COLUMN table_id TEXT NOT NULL DEFAULT '';
ALTER TABLE _aina_db_views ADD COLUMN table_id TEXT NOT NULL DEFAULT '';
UPDATE _aina_db_columns SET table_id = 'tbl_' || substr(node_id, 4);
UPDATE _aina_db_rows SET table_id = 'tbl_' || substr(node_id, 4);
UPDATE _aina_db_views SET table_id = 'tbl_' || substr(node_id, 4);

-- 關聯原本存節點，改存表。
UPDATE _aina_db_columns SET config = json_set(config, '$.target', 'tbl_' || substr(config ->> '$.target', 4))
WHERE type = 'relation';

-- 一次只讀一張表的列。結尾的 row_id 讓順序直接從索引來。
CREATE INDEX _aina_db_rows_table ON _aina_db_rows(node_id, table_id, row_id);
CREATE INDEX _aina_db_columns_table ON _aina_db_columns(node_id, table_id, column_id);

-- 表名和節點的標題相同，搜尋的內容也就相同。
INSERT INTO _aina_fts (body, tbl, row_key, node_id)
SELECT f.body, '_aina_db_tables', json_array('tbl_' || substr(f.node_id, 4)), f.node_id
FROM _aina_fts f JOIN _aina_nodes n ON n.id = f.node_id
WHERE f.tbl = '_aina_nodes' AND n.kind = 'database';

-- 還沒搬進 log.db 的紀錄。log.db 自己的由 migrations/log/0004_database_tables.sql 改。
UPDATE _aina_outbox SET body = json_set(body, '$.rows', (
  SELECT json_group_array(json(
    CASE WHEN r.value ->> '$.table' IN ('_aina_db_columns', '_aina_db_rows', '_aina_db_views') THEN json_set(r.value,
        '$.before', json(CASE WHEN r.value -> '$.before' = 'null' THEN 'null' ELSE json_patch(r.value -> '$.before', json_object(
          'table_id', 'tbl_' || substr(r.value ->> '$.before.node_id', 4),
          'config', CASE WHEN r.value ->> '$.before.type' = 'relation'
            THEN json_set(r.value ->> '$.before.config', '$.target',
                          'tbl_' || substr(r.value ->> '$.before.config' ->> '$.target', 4)) || ''
            ELSE r.value ->> '$.before.config' END)) END),
        '$.after', json(CASE WHEN r.value -> '$.after' = 'null' THEN 'null' ELSE json_patch(r.value -> '$.after', json_object(
          'table_id', 'tbl_' || substr(r.value ->> '$.after.node_id', 4),
          'config', CASE WHEN r.value ->> '$.after.type' = 'relation'
            THEN json_set(r.value ->> '$.after.config', '$.target',
                          'tbl_' || substr(r.value ->> '$.after.config' ->> '$.target', 4)) || ''
            ELSE r.value ->> '$.after.config' END)) END))
    ELSE r.value END))
  FROM json_each(_aina_outbox.body, '$.rows') r))
WHERE instr(body, '"_aina_db_') > 0;
