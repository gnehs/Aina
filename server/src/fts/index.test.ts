import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { NodeId } from '../core/ids'
import type { Row } from '../core/table'
import { storeOf } from '../gate/gate'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { trackedTables } from '../registry'
import { type Db, openDb } from '../store/sqlite'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { indexText, tokens } from './bigram'
import { queryIndex, reindexRows } from './index'

afterEach(cleanupTempDirs)

const searchKeys = 'search_keys'

test('whatever is written, changed and taken out, a search finds the rows that hold the words now, oldest first', () => {
  const db = openDb(join(tempDir(), 'data.db'), 'scratch')
  migrate(db, loadMigrations(srcRoot, 'project'), () => 'unused')
  let seed = 7
  const upTo = (n: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % n
  }
  const words = ['東京', '京都', '飯店', '京', 'Hotel', '東京都', '第3天', '、', ' ']
  const queries = ['東京', '京都', '東京都', '飯店', '京', 'hotel', '京都 飯店', '3']
  const held = new Map<string, { table: string; key: string; node: NodeId | null; text: string }>()

  for (let round = 0; round < 400; round++) {
    // The last row there is goes now and then, so that its number is given out again.
    const names = new Set(Array.from({ length: 1 + upTo(6) }, () => `${upTo(2)}:${upTo(25)}`))
    const last = [...held.keys()].at(-1)
    if (last && upTo(3) === 0) names.add(last)
    const rows = [...names].map((name) => {
      const [table = '', key = ''] = name.split(':')
      const text = upTo(3) === 0 ? null : Array.from({ length: upTo(6) }, () => words[upTo(words.length)]).join('')
      return { name, table, key, node: upTo(4) === 0 ? null : (`nd_${key}` as NodeId), text }
    })
    db.tx(() => reindexRows(db, rows))
    for (const { name, text, ...row } of rows) {
      held.delete(name)
      if (text !== null && indexText(text) !== '') held.set(name, { ...row, text })
    }
    for (const query of queries) {
      const wanted = query.split(' ').map((term) => ` ${tokens(term).join(' ')} `)
      const expected = [...held.values()]
        .filter((r) => wanted.every((w) => ` ${indexText(r.text)} `.includes(w)))
        .map(({ text: _, ...hit }) => hit)
      expect(queryIndex(db, query)).toEqual(expected)
    }
  }
  db.run("INSERT INTO _aina_fts (_aina_fts) VALUES ('integrity-check')")
  db.close()
})

/** Puts the index back as it was before `0002_search_keys`, from the same content and in the same order. */
function downgrade(db: Db): void {
  const rows = db
    .all<{ id: number; tbl: string; row_key: string; node_id: string | null }>(
      'SELECT * FROM _aina_fts_rows ORDER BY id',
    )
    .map((r) => {
      const table = trackedTables.find((t) => t.name === r.tbl)
      if (!table) throw new Error(r.tbl)
      const where = table.key.map((k) => `${k} = ?`).join(' AND ')
      const row = db.get<Row>(`SELECT * FROM ${r.tbl} WHERE ${where}`, JSON.parse(r.row_key))
      return { ...r, body: indexText((row && table.searchOf?.(row)) ?? '') }
    })
  const first = loadMigrations(srcRoot, 'project').find((m) => m.set === 'project' && m.version === 1)
  const old = first?.sql.match(/CREATE VIRTUAL TABLE _aina_fts [^;]+;/)?.[0] ?? ''
  db.tx(() => {
    db.exec('DROP TABLE _aina_fts')
    db.exec('DROP TABLE _aina_fts_rows')
    db.exec(old)
    for (const r of rows) {
      db.run('INSERT INTO _aina_fts (rowid, body, tbl, row_key, node_id) VALUES (?, ?, ?, ?, ?)', [
        ...[r.id, r.body, r.tbl, r.row_key, r.node_id],
      ])
    }
    db.run('DELETE FROM _aina_migrations WHERE name = ?', [searchKeys])
  })
}

test('a project from before the index had keys is searched, changed, undone and rewound as if it always had them', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const ok = async <T>(action: string, input: object) => {
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
    return w.ok<T>(ann.session, action, { projectId, basis, ...input })
  }
  const dataDb = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'write', role: 'use' })
    if (!h.ok) throw new Error(h.error.code)
    return storeOf(h.value).db
  }
  const queries = ['飯店', '京都', '東京', 'hotel', '訂金', '新的', '改過']
  const search = async () => {
    const found: Record<string, unknown> = {}
    for (const query of queries) found[query] = await w.ok(ann.session, 'search.query', { query, limit: 100 })
    return found
  }

  const { id: page } = await ok<{ id: string }>('tree.create_node', { parentId: null, kind: 'doc', title: '東京飯店' })
  const { id: hidden } = await ok<{ id: string }>('tree.create_node', {
    parentId: null,
    kind: 'doc',
    title: '飯店訂金',
  })
  const { id: nodeId } = await ok<{ id: string }>('tree.create_node', {
    parentId: null,
    kind: 'database',
    title: '行程',
  })
  const names = ['京都飯店', '京都 Hotel', '東京 hotel', '飯店訂金', '京都散步', '京都車站', '京都早餐', '京都晚餐']
  await ok('database.write_rows', {
    nodeId,
    rows: names.map((name, i) => ({ rowId: `row_${i}`, create: true, cells: { 名稱: name } })),
  })
  await ok('database.write_rows', { nodeId, rows: [{ rowId: 'row_0', cells: { 名稱: '京都飯店 改過' } }] })
  w.hide(ann, projectId, hidden)
  const before = await search()
  expect(JSON.stringify(before.改過)).toContain('京都飯店 改過')

  downgrade(dataDb())
  const { id: pointId } = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  w.reopen()
  expect(dataDb().get('SELECT name FROM _aina_migrations WHERE name = ?', [searchKeys])).toEqual({ name: searchKeys })
  expect(await search()).toEqual(before)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  expect(JSON.stringify(await w.ok(agent, 'search.query', { query: '訂金' }))).not.toContain(hidden)

  await ok('database.write_rows', {
    nodeId,
    rows: [{ rowId: 'row_1', cells: { 名稱: '新的一筆' } }],
    deletes: ['row_2', 'row_7'],
  })
  await ok('tree.rename_node', { nodeId: page, title: '新的標題' })
  const changed = await search()
  expect(changed.hotel).toEqual({ hits: [] })
  expect(JSON.stringify(changed.新的)).toContain('新的一筆')
  expect(JSON.stringify(changed.新的)).toContain('新的標題')
  expect(JSON.stringify(changed.東京)).not.toContain(page)

  const { changes } = await w.ok<{ changes: { id: string; action: string }[] }>(
    ...([ann.session, 'history.read_changes', { projectId, limit: 2 }] as const),
  )
  for (const c of changes) await w.ok(ann.session, 'history.undo', { projectId, changeId: c.id })
  const everyHit = (found: Record<string, unknown>) =>
    Object.values(found).map((f) => (f as { hits: object[] }).hits.map((h) => JSON.stringify(h)).sort())
  // Which five of a table's rows are shown goes by when each was written, and undoing writes them again.
  const few = (found: Record<string, unknown>) => everyHit({ ...found, 京都: { hits: [] } })
  expect(few(await search())).toEqual(few(before))

  await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId })
  expect(await search()).toEqual(before)
  await ok('database.write_rows', { nodeId, deletes: ['row_1', 'row_2'] })
  expect((await search()).hotel).toEqual({ hits: [] })
  w.close()
})
