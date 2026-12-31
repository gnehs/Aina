/** The upgrade takes the spreadsheets out of a project and leaves the pages under them (docs/decisions/86). */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type NodeId, type ProjectId } from '../../core/ids'
import { text } from '../../core/text'
import { loadMigrations, migrate, srcRoot } from '../../migrations/migrate'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld, type World } from '../../testing/world'

setDefaultTimeout(30_000)
afterEach(cleanupTempDirs)

type Node = { id: NodeId; parentId: NodeId | null; kind: string; title: string }

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const id = await w.createProject(ann, '旅行')
  const tree = async (who = ann.session) => (await w.ok<{ tree: Node[] }>(who, 'projects.get', { projectId: id })).tree
  const write = async <T>(action: string, input: object) => {
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: id })
    return w.ok<T>(ann.session, action, { projectId: id, basis, ...input })
  }
  const add = async (title: string, parentId: NodeId | null = null, kind = 'doc') =>
    (await write<{ id: NodeId }>('tree.create_node', { parentId, kind, title })).id
  const under = (nodes: readonly Node[], parent: NodeId | null = null) =>
    nodes.filter((n) => n.parentId === parent).map((n) => n.title)
  return { w, ann, agent, id, tree, write, add, under }
}

/**
 * Makes pages that were created as documents into the spreadsheets a version from before had, which no write of
 * today can do: in the tree and in the tables they were kept in.
 */
function wereSheets(w: World, id: ProjectId, nodes: readonly NodeId[]) {
  const { db } = w.aina.stores.get(id)
  if (!db.get("SELECT 1 FROM sqlite_master WHERE name = '_aina_sheet_cells'")) {
    db.exec(readFileSync(join(srcRoot, 'kinds/sheet/migrations/0001_sheet.sql'), 'utf8'))
    db.run("DELETE FROM _aina_migrations WHERE set_name = 'project.sheet' AND version = 2")
  }
  for (const node of nodes) {
    db.run("UPDATE _aina_nodes SET kind = 'sheet' WHERE id = ?", [node])
    db.run("INSERT INTO _aina_sheet_tabs VALUES (?, 'sheet1', '工作表1', 'a', '{}', 1)", [node])
    db.run("INSERT INTO _aina_sheet_cells VALUES (?, 'sheet1', 1, 1, ?, 1)", [node, '{"v":"機票"}'])
    db.run("INSERT INTO _aina_sheet_calc VALUES (?, 'sheet1', 2, 1, ?)", [node, '{"v":2,"t":2}'])
    db.run("INSERT INTO _aina_tombstones VALUES ('_aina_sheet_cells', ?, 1)", [JSON.stringify([node, 'sheet1', 3, 1])])
    db.run("INSERT INTO _aina_imports VALUES (?, 'fl_x', 1, '預算.xlsx', '2026-01-02T03:04:05Z', '[]', 1)", [node])
  }
}

const leftOver = (w: World, id: ProjectId) => {
  const { db } = w.aina.stores.get(id)
  const count = (sql: string) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`)?.n
  return {
    tables: count("sqlite_master WHERE name GLOB '_aina_sheet_*'"),
    nodes: count("_aina_nodes WHERE kind = 'sheet'"),
    revs: count('_aina_node_revs WHERE node_id NOT IN (SELECT id FROM _aina_nodes)'),
    found: count('_aina_fts_rows WHERE node_id NOT IN (SELECT id FROM _aina_nodes)'),
    words: (count('_aina_fts') ?? 0) - (count('_aina_fts_rows') ?? 0),
    tombstones: count("_aina_tombstones WHERE tbl GLOB '_aina_sheet_*'"),
    imports: count('_aina_imports'),
  }
}
const nothing = { tables: 0, nodes: 0, revs: 0, found: 0, words: 0, tombstones: 0, imports: 0 }

test('an empty folder runs both migrations and has no table of theirs', () => {
  const db = openDb(join(tempDir(), 'data.db'))
  migrate(db, loadMigrations(srcRoot, 'project'), () => db.path)
  expect(db.all("SELECT name FROM sqlite_master WHERE name GLOB '_aina_sheet_*'")).toEqual([])
  expect(db.all("SELECT version FROM _aina_migrations WHERE set_name = 'project.sheet'")).toHaveLength(2)
  db.close()
})

test('the pages under them move up to where they were, in order, and nobody sees more than before', async () => {
  const { w, ann, agent, id, tree, write, add, under } = await setup()
  await add('首頁')
  const budget = await add('預算')
  await add('甲', budget)
  const inner = await add('裡面的預算', budget)
  const second = await add('乙', inner)
  await add('乙之一', second)
  const innermost = await add('更裡面', inner)
  await add('丙', innermost)
  await add('丁', budget)
  await add('結尾')
  const hidden = await add('藏起來的預算')
  const inHidden = await add('夾在中間', hidden)
  await add('機密', inHidden)
  w.hide(ann, id, hidden)
  const trashed = await add('丟掉的預算')
  const draft = await add('舊草稿', trashed)
  await write('tree.delete_node', { nodeId: trashed })
  const folder = await add('私事')
  const within = await add('私事的預算', folder)
  await add('日記', within)
  w.hide(ann, id, folder)
  const rows = await add('清單', null, 'database')
  await add('清單底下的預算', rows)

  const agentSaw = new Set((await tree(agent)).map((n) => n.title))
  const byTitle = (nodes: readonly Node[], title: string) => nodes.find((n) => n.title === title)?.id as NodeId
  const last = byTitle(await tree(), '清單底下的預算')
  wereSheets(w, id, [budget, inner, innermost, hidden, inHidden, trashed, within, last])
  w.reopen()

  const after = await tree()
  expect(under(after)).toEqual(['首頁', '甲', '乙', '丙', '丁', '結尾', '機密', '私事', '清單'])
  expect(under(after, byTitle(after, '乙'))).toEqual(['乙之一'])
  expect(under(after, byTitle(after, '私事'))).toEqual(['日記'])
  expect(under(after, rows)).toEqual([])
  expect(leftOver(w, id)).toEqual(nothing)

  const agentSees = (await tree(agent)).map((n) => n.title)
  for (const title of agentSees) expect(agentSaw.has(title)).toBe(true)
  expect(agentSees.sort()).toEqual(['首頁', '甲', '乙', '乙之一', '丙', '丁', '結尾', '清單'].sort())

  // What was in the trash with its spreadsheet is in the trash by itself, and can be taken out.
  await write('tree.restore_node', { nodeId: draft })
  expect((await tree()).find((n) => n.id === draft)?.parentId).toBe(null)
  // The tree still takes a page between two that moved.
  await write('tree.move_node', { nodeId: byTitle(after, '首頁'), parentId: null, afterId: byTitle(after, '甲') })
  expect(under(await tree()).slice(0, 3)).toEqual(['甲', '首頁', '乙'])
  w.close()
})

test('undoing what was done to one says it is gone, and in a group undoes the rest without it', async () => {
  const { w, ann, id, tree, write, add } = await setup()
  const history = async () =>
    (
      await w.ok<{ changes: { id: string; groupId: string; action: string }[] }>(ann.session, 'history.read_changes', {
        projectId: id,
      })
    ).changes
  const latest = async () => (await history())[0]?.id as string
  const budget = await add('預算')
  const made = await latest()
  const page = await add('首頁')
  await write('tree.rename_node', { nodeId: page, title: '改過的首頁' })
  const renamed = await latest()
  await write('tree.rename_node', { nodeId: budget, title: '改過的預算' })
  const edited = await latest()
  await write('tree.delete_node', { nodeId: budget })
  const removed = await latest()

  // The log as the version from before wrote it: the spreadsheet's node, its cells, and the file it came from.
  const { log } = w.aina.stores.get(id)
  for (const side of ['before', 'after']) {
    log.run(
      `UPDATE change_rows SET ${side} = json_set(${side}, '$.kind', 'sheet') WHERE node_id = ? AND ${side} IS NOT NULL`,
      [budget],
    )
  }
  const logged = (changeId: string, tbl: string, key: unknown[], after: object) =>
    log.run(
      `INSERT INTO change_rows (change_id, rev, seq, tbl, row_key, node_id, before, after)
       SELECT id, rev, 100 + (SELECT count(*) FROM change_rows), ?, ?, ?, NULL, ? FROM changes WHERE id = ?`,
      [tbl, JSON.stringify(key), budget, JSON.stringify(after), changeId],
    )
  const cell = { node_id: budget, tab_id: 'sheet1', row_id: 1, col_id: 1, cell: '{"v":"機票"}' }
  const cellKey = [budget, 'sheet1', 1, 1]
  logged(made, '_aina_sheet_cells', cellKey, cell)
  const source = {
    node_id: budget,
    file_id: 'fl_x',
    version: 1,
    name: '預算.xlsx',
    at: '2026-01-02T03:04:05Z',
    lost: '[]',
  }
  logged(made, '_aina_imports', [budget], source)
  // Only a cell, as most edits of one were.
  log.run('DELETE FROM change_rows WHERE change_id = ?', [edited])
  logged(edited, '_aina_sheet_cells', cellKey, cell)
  log.run("UPDATE changes SET group_id = 'grp_sheet' WHERE id IN (?, ?, ?)", [made, edited, renamed])
  wereSheets(w, id, [budget])
  w.reopen()

  const before = await tree()
  for (const changeId of [made, edited, removed]) {
    for (const choice of [null, 'revert'] as const) {
      const resolutions = choice && [
        { table: '_aina_nodes', key: [budget], choice },
        { table: '_aina_imports', key: [budget], choice },
      ]
      const r = await w.invoke(ann.session, 'history.undo', {
        projectId: id,
        changeId,
        ...(resolutions && { resolutions }),
      })
      expect(r.ok ? 'ok' : r.error).toMatchObject({ code: 'not_allowed', message: text.rules.spreadsheetGone })
    }
  }
  expect(await tree()).toEqual(before)

  await w.ok(ann.session, 'history.undo', { projectId: id, groupId: 'grp_sheet' })
  expect((await tree()).map((n) => n.title)).toEqual(['首頁'])
  expect((await history())[0]).toMatchObject({ action: 'history.undo', undoes: [renamed] })
  expect(leftOver(w, id)).toEqual(nothing)
  w.close()
})
