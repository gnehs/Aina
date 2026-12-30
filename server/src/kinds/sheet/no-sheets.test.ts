/** What the upgrade does to a project that had spreadsheets, and to its restore points and history (docs/decisions/86). */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type NodeId, newId, type ProjectId } from '../../core/ids'
import { text } from '../../core/text'
import { loadMigrations, migrate, srcRoot } from '../../migrations/migrate'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld, everyChange, type World } from '../../testing/world'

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
  const lastChange = async () =>
    (await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId: id, limit: 1 }))
      .changes[0]?.id as string
  const under = (nodes: readonly Node[], parent: NodeId | null = null) =>
    nodes.filter((n) => n.parentId === parent).map((n) => n.title)
  return { w, ann, agent, id, tree, write, add, lastChange, under }
}

/**
 * Makes pages that were created as documents into the spreadsheets a version from before had: in the tree, in
 * the tables they were kept in and in the record of changes, which no write of today can do.
 */
function wereSheets(w: World, id: ProjectId, nodes: readonly NodeId[]) {
  const { db, log } = w.aina.stores.get(id)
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
    log.run(
      `UPDATE change_rows SET before = replace(before, '"kind":"doc"', '"kind":"sheet"'),
         after = replace(after, '"kind":"doc"', '"kind":"sheet"') WHERE tbl = '_aina_nodes' AND node_id = ?`,
      [node],
    )
  }
}

/** A change as an old version logged it: like `from`, but this action, this detail and these rows. */
function logged(
  w: World,
  id: ProjectId,
  from: string,
  action: string,
  detail: object,
  rows: readonly { table: string; key: unknown[]; node: NodeId; after: object }[],
) {
  const { log } = w.aina.stores.get(id)
  const change = newId.change()
  log.run(
    `INSERT INTO changes SELECT * FROM (SELECT ${columnsOf(log, 'changes', { id: '?1', group_id: '?1', action: '?2', detail: '?3' })}
     FROM changes WHERE id = ?4)`,
    [change, action, JSON.stringify(detail), from],
  )
  for (const [seq, r] of rows.entries()) {
    log.run(
      `INSERT INTO change_rows SELECT ${columnsOf(log, 'change_rows', {
        ...{ change_id: '?1', seq: '?2', tbl: '?3', row_key: '?4', node_id: '?5', before: 'NULL', after: '?6' },
      })} FROM change_rows WHERE change_id = ?7 LIMIT 1`,
      [change, seq, r.table, JSON.stringify(r.key), r.node, JSON.stringify(r.after), from],
    )
  }
  return change
}
const columnsOf = (db: ReturnType<typeof openDb>, table: string, set: Record<string, string>) =>
  db
    .all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)
    .map(({ name }) => set[name] ?? name)
    .join(', ')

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

test('history stays readable, no undo or rewind brings one back, and what else a change did can be undone', async () => {
  const { w, ann, agent, id, tree, write, add, lastChange, under } = await setup()
  await add('首頁')
  const budget = await add('查號預算')
  const created = await lastChange()
  await add('筆記', budget)
  const noteMade = await lastChange()
  await write('tree.move_node', { nodeId: budget, parentId: null, afterId: null })
  const moved = await lastChange()
  const cell = { node_id: budget, tab_id: 'sheet1', row_id: 1, col_id: 1, cell: '{"v":"機票"}' }
  const cellRow = { table: '_aina_sheet_cells', key: [budget, 'sheet1', 1, 1], node: budget, after: cell }
  const source = { node_id: budget, file_id: 'fl_x', version: 1, name: '預算.xlsx', at: '2026-01-02', lost: '[]' }
  const detail = {
    ...{ change: 'sheet', cells: ['工作表1!A1'], cellCount: 1 },
    structure: [{ say: 'sheet.insertRows', with: ['工作表1', 2, 3] }],
  }
  const edited = logged(w, id, moved, 'sheet.edit_range', detail, [cellRow])
  const imported = logged(
    ...([w, id, moved, 'import.run'] as const),
    { change: 'imported', fileId: 'fl_x', version: 1, name: '預算.xlsx', kind: 'sheet', amount: 1 },
    [cellRow, { table: '_aina_imports', key: [budget], node: budget, after: source }],
  )
  wereSheets(w, id, [budget])

  // A restore point of the data as it was before the upgrade, then the upgrade.
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
    ...{ projectId: id, name: '升級前' },
  })
  const written = (await everyChange(w, ann.session, id)).changes.length
  w.reopen()

  const upgraded = await tree()
  expect(under(upgraded)).toEqual(['筆記', '首頁'])
  expect((await w.ok<{ hits: unknown[] }>(ann.session, 'search.query', { query: '查號' })).hits).toEqual([])

  const { changes } = await everyChange(w, ann.session, id)
  expect(changes).toHaveLength(written)
  expect(changes.find((c) => c.id === edited)).toMatchObject({
    action: 'sheet.edit_range',
    detail: { change: 'sheet', structure: ['在「工作表1」第 3 列插入 3 列'], cells: ['工作表1!A1'] },
    rows: [{ table: '_aina_sheet_cells', after: cell }],
  })
  expect(changes.find((c) => c.id === imported)?.detail).toMatchObject({ change: 'imported', kind: 'sheet' })
  expect(JSON.stringify(await everyChange(w, agent, id))).not.toContain('查號預算')

  for (const changeId of [created, moved, edited, imported]) {
    const undone = await w.invoke(ann.session, 'history.undo', { projectId: id, changeId })
    expect(undone.ok ? 'ok' : undone.error.message).toBe(text.rules.noSpreadsheets)
  }
  // The page was made under the spreadsheet and is somewhere else now: a conflict to answer, not a crash.
  const page = await w.invoke(ann.session, 'history.undo', { projectId: id, changeId: noteMade })
  expect(page.ok ? 'ok' : page.error.code).toBe('undo_conflict')
  expect(await tree()).toEqual(upgraded)

  // The point is looked at, and gone back to, as this version has it.
  const seen = await w.ok<{ tree: Node[] }>(ann.session, 'timemachine.tree_at', { projectId: id, pointId: point.id })
  expect(under(seen.tree)).toEqual(['筆記', '首頁'])
  await add('後來加的')
  await w.ok(ann.session, 'timemachine.rewind', { projectId: id, pointId: point.id })
  expect(under(await tree())).toEqual(['筆記', '首頁'])
  expect(leftOver(w, id)).toEqual(nothing)
  w.close()
})

test('a document that embeds one keeps its line, shows nothing there, and is written as before', async () => {
  const { w, ann, id, write, add } = await setup()
  const page = await add('行程')
  const budget = await add('預算')
  const line = `![預算](aina://sheet/${budget})`
  await write('doc.insert_blocks', { nodeId: page, afterBlockId: null, markdown: `前面\n\n${line}\n\n後面` })
  wereSheets(w, id, [budget])
  w.reopen()

  const read = async () =>
    (await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId: id, nodeId: page })).markdown.trim()
  const gone = `![](aina://sheet/${budget})`
  expect(await read()).toBe(`前面\n\n${gone}\n\n後面`)
  const find = await read()
  expect(await write('doc.replace_span', { nodeId: page, find, replace: find })).toMatchObject({ changed: false })
  await write('doc.replace_span', { nodeId: page, find: '後面', replace: '改過' })
  expect(await read()).toBe(`前面\n\n${gone}\n\n改過`)
  const docx = await w.ok<{ size: number }>(ann.session, 'export.run', { projectId: id, nodeId: page, format: 'docx' })
  expect(docx.size).toBeGreaterThan(1000)
  w.close()
})
