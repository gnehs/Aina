-- 試算表功能做好之前就建立的節點，沒有寫入第一個工作表，打開是空的，什麼都存不進去。
-- 補上和新建的試算表一樣的內容（snapshot.ts 的 initSheet）。版本用專案目前的時鐘：任何已經讀到的畫面都不算過期。
INSERT INTO _aina_sheet_tabs (node_id, tab_id, name, pos, settings, _rev)
SELECT n.id, 'sheet1', '工作表1', 'm', '{}', (SELECT clock FROM _aina_meta)
FROM _aina_nodes n
WHERE n.kind = 'sheet' AND NOT EXISTS (SELECT 1 FROM _aina_sheet_tabs t WHERE t.node_id = n.id);

INSERT INTO _aina_sheet_layout (node_id, tab_id, axis, ids, _rev)
SELECT t.node_id, t.tab_id, a.axis, a.ids, t._rev
FROM _aina_sheet_tabs t, (SELECT 'row' AS axis, '[[1,1000]]' AS ids UNION ALL SELECT 'col', '[[1,20]]') a
WHERE NOT EXISTS (SELECT 1 FROM _aina_sheet_layout l WHERE l.node_id = t.node_id AND l.tab_id = t.tab_id);

INSERT INTO _aina_sheet_ids (node_id, tab_id, axis, next)
SELECT l.node_id, l.tab_id, l.axis, CASE l.axis WHEN 'row' THEN 1001 ELSE 21 END
FROM _aina_sheet_layout l
WHERE NOT EXISTS (SELECT 1 FROM _aina_sheet_ids i WHERE i.node_id = l.node_id AND i.tab_id = l.tab_id AND i.axis = l.axis);
