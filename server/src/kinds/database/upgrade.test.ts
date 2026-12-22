/** Databases as earlier versions left them, opened by this one. */
import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '../../core/ids'
import { type Db, openDb } from '../../store/sqlite'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

const contents = ['columns', 'rows', 'views']

/** A stored row of before, from one of now. */
function older(json: string | null): string | null {
  if (json === null) return null
  const { table_id: _, ...row } = JSON.parse(json) as Record<string, unknown>
  if (row.type !== 'relation') return JSON.stringify(row)
  const config = JSON.parse(String(row.config)) as { target: string }
  return JSON.stringify({
    ...row,
    config: JSON.stringify({ ...config, target: config.target.replace('tbl_', 'nd_') }),
  })
}

/** Puts a project's files back as the version before left them, with its last change not yet moved to the log, and a restore point of just that. */
function downgrade(dir: string) {
  const data = openDb(join(dir, 'data.db'))
  data.exec('DROP TABLE _aina_db_tables; DROP INDEX _aina_db_rows_table; DROP INDEX _aina_db_columns_table')
  for (const c of data.all<{ rowid: number; config: string }>(
    "SELECT rowid, config FROM _aina_db_columns WHERE type = 'relation'",
  )) {
    data.run('UPDATE _aina_db_columns SET config = ? WHERE rowid = ?', [c.config.replace('"tbl_', '"nd_'), c.rowid])
  }
  for (const t of contents) data.exec(`ALTER TABLE _aina_db_${t} DROP COLUMN table_id`)
  data.run("DELETE FROM _aina_fts WHERE tbl = '_aina_db_tables'")
  data.run("DELETE FROM _aina_tombstones WHERE tbl = '_aina_db_tables'")
  data.run("DELETE FROM _aina_migrations WHERE set_name = 'project.database' AND version = 3")

  const log = openDb(join(dir, 'log.db'))
  log.run("DELETE FROM change_rows WHERE tbl = '_aina_db_tables'")
  for (const r of log.all<{ rowid: number; before: string | null; after: string | null }>(
    "SELECT rowid, before, after FROM change_rows WHERE tbl LIKE '_aina_db_%'",
  )) {
    log.run('UPDATE change_rows SET before = ?, after = ? WHERE rowid = ?', [older(r.before), older(r.after), r.rowid])
  }
  log.run("DELETE FROM _aina_migrations WHERE set_name = 'log' AND version = 4")
  backToOutbox(data, log)
  data.checkpoint()
  data.close()
  const point = newId.restorePoint()
  copyFileSync(join(dir, 'data.db'), join(dir, 'snapshots', `${point}.db`))
  log.run(
    `INSERT INTO restore_points (id, at, clock, kind, cause, name, by, sha256)
     VALUES (?, ?, (SELECT max(rev) FROM changes), 'manual', 'manual', '以前', '{"kind":"user","id":"x","name":"小安"}', ?)`,
    [
      point,
      new Date().toISOString(),
      createHash('sha256')
        .update(readFileSync(join(dir, 'data.db')))
        .digest('hex'),
    ],
  )
  log.close()
  return point
}

function backToOutbox(data: Db, log: Db) {
  const last = log.get<Record<string, string | number | null>>(
    "SELECT * FROM changes WHERE kind = 'content' ORDER BY rev DESC LIMIT 1",
  )
  if (!last) throw new Error('nothing was written')
  const parsed = (v: unknown) => (v === null || v === undefined ? null : JSON.parse(String(v)))
  const rows = log.all<Record<string, string | null>>('SELECT * FROM change_rows WHERE change_id = ? ORDER BY seq', [
    last.id ?? '',
  ])
  const body = {
    id: last.id,
    kind: last.kind,
    rev: last.rev,
    at: last.at,
    actor: parsed(last.actor),
    actorKey: last.actor_key,
    via: parsed(last.via),
    action: last.action,
    reason: last.reason,
    reasonIsClaim: last.reason_is_claim === 1,
    model: last.model,
    taskId: last.task_id,
    undoes: parsed(last.undoes) ?? [],
    detail: parsed(last.detail),
    rows: rows.map((r) => ({
      table: r.tbl,
      key: r.row_key,
      node: r.node_id,
      before: parsed(r.before),
      after: parsed(r.after),
    })),
  }
  data.run('INSERT INTO _aina_outbox (change_id, rev, body) VALUES (?, ?, ?)', [
    last.id ?? '',
    last.rev ?? 0,
    JSON.stringify(body),
  ])
  log.run('DELETE FROM change_rows WHERE change_id = ?', [last.id ?? ''])
  log.run('DELETE FROM changes WHERE id = ?', [last.id ?? ''])
}

type Rows = {
  basis: number
  tableId: string
  tables: { id: string; name: string }[]
  columns: { id: string; name: string; target?: string }[]
  views: { id: string; name: string }[]
  rows: { id: string; rev: number; cells: Record<string, unknown> }[]
  links: { now?: { refs: Record<string, { name: string }[]>; to: Record<string, unknown> } }
}

async function before() {
  const w = createWorld()
  const { session } = w.user('小安')
  const projectId = await w.createProject(session)
  const ok = <T = { id: string }>(action: string, input: object) => w.ok<T>(session, action, { projectId, ...input })
  const basis = async () => (await ok<{ basis: number }>('projects.get', {})).basis
  const change = async (action: string, input: object) => {
    const r = await w.invoke(session, action, { projectId, basis: await basis(), ...input })
    if (!r.ok || !r.change) throw new Error(JSON.stringify(r))
    return { value: r.value as { id: string; rows: { rowId: string }[] }, changeId: r.change.changeId }
  }
  /** Its table is called what the upgrade will call it. */
  const make = async (title: string) => {
    const { id } = await ok('tree.create_node', { basis: await basis(), parentId: null, kind: 'database', title })
    await change('database.change_tables', { nodeId: id, ops: [{ op: 'rename', table: '資料表 1', name: title }] })
    return id
  }
  const read = (nodeId: string) => ok<Rows>('database.rows', { nodeId })
  const undo = (changeId: string) => w.invoke(session, 'history.undo', { projectId, changeId })
  return { w, session, projectId, ok, basis, change, make, read, undo }
}

test('every database becomes one with a single table, and what it held, linked to and recorded stays as it was', async () => {
  const s = await before()
  const [spots, costs, trashed] = [await s.make('景點'), await s.make('開銷'), await s.make('舊的')]
  const undone = await s.change('tree.create_node', { parentId: null, kind: 'database', title: '建錯了' })
  const unmade = await s.undo(undone.changeId)
  if (!unmade.ok) throw new Error(JSON.stringify(unmade))
  const again = (unmade.value as { change: { changeId: string } }).change.changeId
  await s.change('database.change_schema', {
    nodeId: costs,
    ops: [
      { op: 'add', name: '地點', type: 'relation', database: spots },
      { op: 'add', name: '收據', type: 'file' },
    ],
  })
  const spot = (await s.change('database.write_rows', { nodeId: spots, rows: [{ cells: { 名稱: '清水寺' } }] })).value
    .rows[0]?.rowId
  const cost = await s.change('database.write_rows', {
    nodeId: costs,
    rows: [{ cells: { 名稱: '門票', 地點: [spot] } }],
  })
  await s.change('database.write_rows', { nodeId: trashed, rows: [{ cells: { 名稱: '垃圾桶裡的' } }] })
  await s.change('tree.delete_node', { nodeId: trashed })
  const costRow = cost.value.rows[0]?.rowId
  const dropped = await s.change('database.change_schema', {
    nodeId: costs,
    discard: true,
    ops: [{ op: 'delete', column: '地點' }],
  })
  await s.undo(dropped.changeId)
  const renamed = await s.change('database.write_rows', {
    nodeId: costs,
    rows: [{ rowId: costRow, cells: { 名稱: '清水寺門票' } }],
  })
  const was = { spots: await s.read(spots), costs: await s.read(costs) }

  const dir = join(s.w.dir, 'projects', s.projectId)
  s.w.close()
  const pointId = downgrade(dir)
  s.w.reopen()

  const now = { spots: await s.read(spots), costs: await s.read(costs) }
  expect(now).toEqual(was)
  expect(now.costs.tables).toEqual([{ id: costs.replace('nd_', 'tbl_'), name: '開銷' }])
  await s.ok('tree.restore_node', { basis: await s.basis(), nodeId: trashed })
  expect((await s.read(trashed)).rows[0]?.cells).toEqual({ col_name: '垃圾桶裡的' })

  // The first of these was still in the outbox, the others in the log.
  expect(await s.undo(renamed.changeId)).toMatchObject({ ok: true })
  expect(await s.undo(cost.changeId)).toMatchObject({ ok: true })
  expect((await s.read(costs)).rows).toEqual([])
  // Making it was undone back then; undoing that writes its columns and view into a table that is there.
  expect(await s.undo(again)).toMatchObject({ ok: true })
  expect((await s.read(undone.value.id)).views).toHaveLength(1)

  // One database alone goes back to it too, and is what it was then (decision 35).
  const then = { pointId, action: 'database.rows', input: { nodeId: costs } }
  expect(await s.ok('timemachine.read_at', then)).toMatchObject({ value: { tables: now.costs.tables } })
  const restored = await s.change('timemachine.restore_node', { pointId, nodeId: costs })
  const content = (r: Rows) => ({ columns: r.columns, cells: r.rows.map((x) => x.cells), links: r.links.now })
  expect(content(await s.read(costs))).toEqual(content(was.costs))
  expect(await s.undo(restored.changeId)).toMatchObject({ ok: true })
  expect((await s.read(costs)).rows).toEqual([])

  await s.ok('timemachine.rewind', { pointId })
  const back = await s.read(costs)
  expect(back.rows).toEqual(was.costs.rows)
  expect(back.links.now).toEqual(was.costs.links.now)
  expect(back.tables).toEqual(now.costs.tables)
  s.w.close()
})

test('someone who had a database open during the upgrade writes on, and a long title is a name that works', async () => {
  const s = await before()
  const open = await s.make('景點')
  const long = '🍵'.repeat(60)
  const { id: tea } = await s.ok('tree.create_node', {
    ...{ basis: await s.basis(), parentId: null, kind: 'database', title: long },
  })
  const read = await s.basis()
  await s.change('tree.create_node', { parentId: null, kind: 'doc', title: '別的' })

  const dir = join(s.w.dir, 'projects', s.projectId)
  s.w.close()
  downgrade(dir)
  s.w.reopen()

  await s.ok('database.write_rows', { nodeId: open, basis: read, rows: [{ cells: { 名稱: '清水寺' } }] })
  expect((await s.read(tea)).tables.map((t) => t.name)).toEqual([long])
  await s.change('database.change_tables', {
    nodeId: tea,
    ops: [
      { op: 'add', name: '新的' },
      { op: 'move', table: tea.replace('nd_', 'tbl_'), after: '新的' },
    ],
  })
  expect((await s.read(tea)).tables.map((t) => t.name)).toEqual(['新的', long])
  s.w.close()
})

test('databases made before databases worked, in the trash too, open like a new one and take rows', async () => {
  const s = await before()
  const [open, trashed] = [await s.make('景點'), await s.make('舊的')]
  const fresh = await s.read(open)
  await s.change('tree.delete_node', { nodeId: trashed })

  const dir = join(s.w.dir, 'projects', s.projectId)
  s.w.close()
  downgrade(dir)
  const db = openDb(join(dir, 'data.db'))
  for (const t of ['columns', 'views']) db.run(`DELETE FROM _aina_db_${t}`)
  db.run("DELETE FROM _aina_migrations WHERE set_name = 'project.database' AND version = 2")
  db.close()
  s.w.reopen()

  await s.ok('tree.restore_node', { basis: await s.basis(), nodeId: trashed })
  for (const nodeId of [open, trashed]) {
    expect(await s.read(nodeId)).toMatchObject({ columns: fresh.columns, views: fresh.views })
    await s.change('database.write_rows', { nodeId, rows: [{ cells: { 名稱: '清水寺', 日期: '2026-04-01' } }] })
    expect((await s.read(nodeId)).rows).toMatchObject([{ cells: { col_name: '清水寺', col_date: '2026-04-01' } }])
  }
  s.w.close()
})
