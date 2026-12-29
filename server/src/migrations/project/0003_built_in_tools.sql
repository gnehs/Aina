-- The terminal and the browser are no longer nodes of the tree (docs/decisions/84).

-- What the tree held of them: for their old addresses, and for deciding once whether AI agents may use them.
-- agents_saw: neither the node nor anything above it was kept from agents. live: neither was in the trash.
CREATE TABLE _aina_former_tools (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  agents_saw INTEGER NOT NULL CHECK (agents_saw IN (0, 1)),
  live       INTEGER NOT NULL CHECK (live IN (0, 1))
);
WITH RECURSIVE down (id, kind, hidden, trashed) AS (
  SELECT id, kind, agent_hidden, deleted_at IS NOT NULL FROM _aina_nodes WHERE parent_id IS NULL
  UNION ALL
  SELECT n.id, n.kind, max(d.hidden, n.agent_hidden), max(d.trashed, n.deleted_at IS NOT NULL)
  FROM down d JOIN _aina_nodes n ON n.parent_id = d.id
)
INSERT INTO _aina_former_tools (id, kind, agents_saw, live)
SELECT id, kind, 1 - hidden, 1 - trashed FROM down WHERE kind IN ('terminal', 'browser');

-- The pages under them go to the nearest ordinary node above, through any run of these two kinds. `top` is
-- the outermost of the run: the pages take its place among its siblings, in the order they were read in.
-- A page that could not be seen because one of the run was kept from agents, or was in the trash, is marked
-- so itself. What hid it from higher up still does.
CREATE TEMP TABLE _aina_moving AS
WITH RECURSIVE under (id, kind, home, top_pos, top_id, path, hidden, deleted_at) AS (
  SELECT c.id, c.kind, t.parent_id, t.pos, t.id, c.pos || ' ' || c.id, t.agent_hidden, t.deleted_at
  FROM _aina_nodes t JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE t.kind IN ('terminal', 'browser')
    AND NOT EXISTS (SELECT 1 FROM _aina_nodes p WHERE p.id = t.parent_id AND p.kind IN ('terminal', 'browser'))
  UNION ALL
  SELECT c.id, c.kind, u.home, u.top_pos, u.top_id, u.path || ' ' || c.pos || ' ' || c.id,
         max(u.hidden, t.agent_hidden), coalesce(u.deleted_at, t.deleted_at)
  FROM under u JOIN _aina_nodes t ON t.id = u.id JOIN _aina_nodes c ON c.parent_id = t.id
  WHERE u.kind IN ('terminal', 'browser')
)
SELECT id, home, hidden, deleted_at,
       -- After the place of `top`, and before the next sibling even where that one's position begins with it.
       top_pos || '000000000000'
         || printf('%06d', row_number() OVER (PARTITION BY home ORDER BY top_pos, top_id, path)) || '1' AS pos
FROM under WHERE kind NOT IN ('terminal', 'browser');

UPDATE _aina_nodes SET
  parent_id = m.home,
  pos = m.pos,
  agent_hidden = max(_aina_nodes.agent_hidden, m.hidden),
  deleted_at = coalesce(_aina_nodes.deleted_at, m.deleted_at)
FROM temp._aina_moving AS m WHERE _aina_nodes.id = m.id;
DROP TABLE temp._aina_moving;

DELETE FROM _aina_fts WHERE rowid IN
  (SELECT id FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM _aina_former_tools));
DELETE FROM _aina_fts_rows WHERE node_id IN (SELECT id FROM _aina_former_tools);
DELETE FROM _aina_node_revs WHERE node_id IN (SELECT id FROM _aina_former_tools);
DELETE FROM _aina_nodes WHERE id IN (SELECT id FROM _aina_former_tools);
