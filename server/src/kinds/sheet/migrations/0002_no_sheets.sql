-- Spreadsheets are no longer a kind of page (docs/decisions/86). What was in them goes; the pages under them stay.

-- They go to the nearest ordinary page above, through any run of spreadsheets, the way project/0003 moved those
-- under a terminal. `top` is the outermost of the run: the pages take its place among its siblings, in the order
-- they were read in. A page that could not be seen because one of the run was kept from agents, or was in the
-- trash, is marked so itself. What hid it from higher up still does.
CREATE TEMP TABLE _aina_moving AS
WITH RECURSIVE under (id, kind, home, top_pos, top_id, path, hidden, deleted_at) AS (
  SELECT c.id, c.kind, t.parent_id, t.pos, t.id, c.pos || ' ' || c.id, t.agent_hidden, t.deleted_at
  FROM _aina_nodes t JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE t.kind = 'sheet'
    AND NOT EXISTS (SELECT 1 FROM _aina_nodes p WHERE p.id = t.parent_id AND p.kind = 'sheet')
  UNION ALL
  SELECT c.id, c.kind, u.home, u.top_pos, u.top_id, u.path || ' ' || c.pos || ' ' || c.id,
         max(u.hidden, t.agent_hidden), coalesce(u.deleted_at, t.deleted_at)
  FROM under u JOIN _aina_nodes t ON t.id = u.id JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE u.kind = 'sheet'
)
SELECT id, home, hidden, deleted_at,
       -- After the place of `top`, and before the next sibling even where that one's position begins with it.
       top_pos || '000000000000'
         || printf('%06d', row_number() OVER (PARTITION BY home ORDER BY top_pos, top_id, path)) || '1' AS pos
FROM under WHERE kind <> 'sheet';

UPDATE _aina_nodes SET
  parent_id = m.home,
  pos = m.pos,
  agent_hidden = max(_aina_nodes.agent_hidden, m.hidden),
  deleted_at = coalesce(_aina_nodes.deleted_at, m.deleted_at)
FROM temp._aina_moving AS m WHERE _aina_nodes.id = m.id;
DROP TABLE temp._aina_moving;

CREATE TEMP TABLE _aina_going AS SELECT id FROM _aina_nodes WHERE kind = 'sheet';
DELETE FROM _aina_fts WHERE rowid IN
  (SELECT id FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM temp._aina_going));
DELETE FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM temp._aina_going);
DELETE FROM _aina_node_revs WHERE node_id IN (SELECT id FROM temp._aina_going);
DELETE FROM _aina_imports WHERE node_id IN (SELECT id FROM temp._aina_going);
DELETE FROM _aina_nodes WHERE id IN (SELECT id FROM temp._aina_going);
DROP TABLE temp._aina_going;
DELETE FROM _aina_tombstones WHERE tbl GLOB '_aina_sheet_*';

DROP TABLE _aina_sheet_tabs;
DROP TABLE _aina_sheet_layout;
DROP TABLE _aina_sheet_ids;
DROP TABLE _aina_sheet_cells;
DROP TABLE _aina_sheet_merges;
DROP TABLE _aina_sheet_dims;
DROP TABLE _aina_sheet_notes;
DROP TABLE _aina_sheet_validations;
DROP TABLE _aina_sheet_calc;
DROP TABLE _aina_sheet_calc_state;
DROP TABLE _aina_sheet_screens;
