-- 列欄編號的下一個可用值移出配置表。撤銷會把配置整列寫回舊的，連 next 一起，所以編號會被再用一次，
-- 舊編號上留著的列高、欄寬和隱藏就套到新插入的列。這張是衍生的表：撤銷不會動它，只會往前。
CREATE TABLE _aina_sheet_ids (
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  axis    TEXT NOT NULL CHECK (axis IN ('row', 'col')),
  next    INTEGER NOT NULL,                      -- 這個軸從來沒用過的最小編號
  PRIMARY KEY (node_id, tab_id, axis)
);

INSERT INTO _aina_sheet_ids (node_id, tab_id, axis, next)
SELECT l.node_id, l.tab_id, l.axis,
       MAX(l.next, COALESCE((SELECT MAX(d.id) + 1 FROM _aina_sheet_dims d
                             WHERE d.node_id = l.node_id AND d.tab_id = l.tab_id AND d.axis = l.axis), 1))
FROM _aina_sheet_layout l;

ALTER TABLE _aina_sheet_layout DROP COLUMN next;
