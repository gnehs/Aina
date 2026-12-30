import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeMetaFor } from '../../actions/services'
import { commit } from '../../changes/committer'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { trackedTables } from '../../registry'
import { logInvariantProblems } from '../../testing/invariant'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import { firstTableId } from './ids'
import { digestOf, limits, weightOf } from './model'
import { dbRowsTable, dbViewsTable } from './tables'

afterEach(cleanupTempDirs)

type Query = {
  basis: number
  columns: { id: string; name: string; type: string; options?: string[]; required?: boolean }[]
  total: number
  rows: { rowId: string; cells: Record<string, unknown> }[]
  nextOffset: number | null
  summaries?: { column: string; kind: string; value: number | null }[]
}
type Rows = {
  basis: number
  unchanged: boolean
  columns: { id: string; name: string; type: string; options: { id: string; name: string }[] }[]
  views: { config: { filters: unknown[]; widths: Record<string, number>; hidden: string[] } }[]
  rows: { id: string; rev: number; cells: Record<string, unknown> }[]
  total: number
  digest: number
}
type Written = { rows: { rowId: string; created: boolean }[]; deleted: number }
type Effects = { effects: { column: string; op: string; filled: number; rewritten: number; lost: number }[] }
type Detail = {
  change: string
  structure: string[]
  cells: { row: string; column: string; before: string; after: string }[]
  cellCount: number
  added: string[]
  addedCount: number
  removed: string[]
}
type Op = Record<string, unknown>

const tableOf = (nodeId: NodeId) => ({ node_id: nodeId, table_id: firstTableId(nodeId) })

const value = <T>(r: Outcome<unknown>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value as T
}
const code = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.code)
const issues = (r: Outcome<unknown>) =>
  !r.ok && r.error.code === 'invalid' ? r.error.issues.map((i) => i.message).join('\n') : ''

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const { id } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
    projectId,
    basis: await basis(),
    parentId: null,
    kind: 'database',
    title: '景點',
  })
  const nodeId = id
  const reason = { reason: '整理景點' }
  const query = (input: Record<string, unknown> = {}, who: Session = agent) =>
    w.ok<Query>(who, 'database.query', { projectId, nodeId, ...input })
  const rows = (since?: number) =>
    w.ok<Rows>(ann.session, 'database.rows', {
      projectId,
      nodeId,
      tableId: firstTableId(nodeId),
      ...(since === undefined ? {} : { since }),
    })
  const write = async (input: Record<string, unknown>, b?: number, who: Session = agent) =>
    w.invoke(who, 'database.write_rows', { projectId, nodeId, basis: b ?? (await basis()), ...reason, ...input })
  const add = async (cells: Record<string, unknown>[], input: Record<string, unknown> = {}) =>
    value<Written>(await write({ rows: cells.map((c) => ({ cells: c })), addOptions: true, ...input })).rows.map(
      (r) => r.rowId,
    )
  const schema = async (ops: Op[], input: Record<string, unknown> = {}, b?: number, who: Session = agent) =>
    w.invoke(who, 'database.change_schema', {
      projectId,
      nodeId,
      basis: b ?? (await basis()),
      ops,
      ...reason,
      ...input,
    })
  const changes = async () =>
    (
      await w.ok<{ changes: { id: string; action: string; detail: Detail }[] }>(ann.session, 'history.read_changes', {
        projectId,
      })
    ).changes
  const undoLast = async () => {
    const [last] = await changes()
    return w.invoke(ann.session, 'history.undo', { projectId, changeId: last?.id })
  }
  const points = async () =>
    (
      await w.ok<{ points: { id: string; cause: string }[] }>(ann.session, 'timemachine.list_restore_points', {
        projectId,
      })
    ).points
  const raw = (body: Parameters<typeof commit>[3]) => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'write', role: 'use' })
    if (!h.ok) throw new Error(h.error.code)
    return commit(h.value, writeMetaFor(w.aina.aina, ann.session, 'test.raw', {}), 'unchecked', body)
  }
  const invariant = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return logInvariantProblems(h.value, trackedTables)
  }
  const names = async (input: Record<string, unknown> = {}) =>
    (await query({ limit: 500, ...input })).rows.map((r) => r.cells.名稱)
  return {
    ...{ w, ann, bob, agent, projectId, nodeId, basis, query, rows, write, add, schema },
    ...{ changes, undoLast, points, raw, invariant, names },
  }
}

describe('a new database', () => {
  test('starts with columns to fill in', async () => {
    const { w, query } = await setup()
    const r = await query()
    expect(r.columns.map((c) => [c.name, c.type])).toEqual([
      ['名稱', 'text'],
      ['日期', 'date'],
      ['類別', 'select'],
    ])
    expect(r.rows).toEqual([])
    w.close()
  })
})

test('a database stops growing before reading it could hold everyone up, and still takes smaller changes', async () => {
  const { w, write, add, names } = await setup()
  const [a] = await add([{ 名稱: '甲' }])
  const full = await write({ rows: Array.from({ length: 1000 }, () => ({ cells: { 名稱: '字'.repeat(20_000) } })) })
  expect(issues(full)).toContain('500 萬字')
  value(await write({ rows: [{ rowId: a, cells: { 名稱: '乙' } }] }))
  expect(await names()).toEqual(['乙'])
  w.close()
})

describe('what one request may ask', () => {
  test('a filter compares with a reasonable amount of text', async () => {
    const { w, agent, projectId, nodeId, add, names } = await setup()
    await add([{ 名稱: 'Ｋyoto Tower' }, { 名稱: '嵐山' }])
    const ask = (value: unknown) =>
      w.invoke(agent, 'database.query', {
        projectId,
        nodeId,
        filter: [{ column: '名稱', op: 'contains', value }],
      })
    expect(issues(await ask('x'.repeat(1001)))).toContain('1,000')
    expect(code(await ask('x'.repeat(1000)))).toBe('ok')
    expect(await names({ filter: [{ column: '名稱', op: 'contains', value: 'kyoto ＴOWER' }] })).toEqual([
      'Ｋyoto Tower',
    ])
    w.close()
  })

  test('a view takes settings only for columns that exist, and only so many', async () => {
    const { w, ann, projectId, nodeId, basis, rows } = await setup()
    const set = async (config: unknown) =>
      w.invoke(ann.session, 'database.change_view', {
        projectId,
        nodeId,
        basis: await basis(),
        change: { op: 'set' },
        config,
      })
    const filter = { column: 'col_name', op: 'contains', value: '寺' }
    for (const config of [
      { widths: { col_nope: 100 } },
      { summaries: { col_nope: 'count' } },
      { hidden: ['col_nope'] },
      { sorts: [{ column: 'col_nope', desc: false }] },
      { filters: [{ column: 'col_nope', op: 'empty' }] },
      { filters: [{ ...filter, value: 'x'.repeat(1001) }] },
      { filters: Array.from({ length: 21 }, () => filter) },
      { sorts: Array.from({ length: 6 }, () => ({ column: 'col_name', desc: false })) },
    ]) {
      expect(code(await set(config))).toBe('invalid')
    }
    expect((await rows()).views[0]?.config).toMatchObject({ widths: {}, filters: [] })
    expect(code(await set({ widths: { col_name: 100, col_nope: null }, filters: [filter] }))).toBe('ok')
    w.close()
  })
})

describe('a table that is full', () => {
  const retype = (type: string) => ({ op: 'retype', column: '名稱', type })
  /** Rows put in directly: filling a table through the action takes many requests. */
  const fill = (s: Awaited<ReturnType<typeof setup>>, n: number, words: (i: number) => string) =>
    s.raw((tx) => {
      for (let i = 0; i < n; i++) {
        const pos = `d${(36 ** 3 + i).toString(36)}1`
        tx.put(dbRowsTable, { ...tableOf(s.nodeId), row_id: `row_${i}`, pos, cells: `{"col_name":"${words(i)}"}` })
      }
    })

  test('refuses one more row, takes one for one, and one whole-table change at a time', async () => {
    const s = await setup()
    fill(s, 50_000, String)
    const put = (name: string, after: string) => ({ after, cells: { 名稱: name } })
    expect(issues(await s.write({ rows: [put('多的', 'row_7')] }))).toContain('50,000')
    value(await s.write({ rows: [put('換的', 'row_7')], deletes: ['row_8'] }))
    expect((await s.query({ offset: 7, limit: 3 })).rows.map((r) => r.cells.名稱)).toEqual(['7', '換的', '9'])
    const back = Array.from({ length: 100 }, (_, i) => retype(i % 2 ? 'text' : 'select'))
    expect(issues(await s.schema(back, { discard: true }))).toContain('分成幾次')
    s.w.close()
  }, 30_000)

  test('takes no more text, still takes less, and only so much of it changes in one write', async () => {
    const s = await setup()
    fill(s, 1000, () => 'x'.repeat(19_990))
    const all = Array.from({ length: 1000 }, (_, i) => `row_${i}`)
    expect(issues(await s.write({ rows: [{ cells: { 名稱: '字'.repeat(6000) } }] }))).toContain('2,000 萬字')
    value(await s.write({ rows: [{ rowId: 'row_0', cells: { 名稱: '短' } }] }))
    value(await s.write({ rows: [{ cells: { 名稱: '字'.repeat(6000) } }] }))
    expect(issues(await s.write({ deletes: all }))).toContain('500 萬字')
    // Moving rows leaves what they say alone.
    value(await s.write({ rows: all.slice(1, 900).map((rowId) => ({ rowId, after: 'row_950' })) }))
    expect((await s.query()).total).toBe(1001)
    s.w.close()
  }, 30_000)

  test('column ids are not counted as text, and the cells filled in have a limit of their own', async () => {
    const s = await setup()
    const names = Array.from({ length: limits.columns - 3 }, (_, i) => `數字${i}`)
    value(await s.schema(names.map((name) => ({ op: 'add', name, type: 'number' }))))
    const { columns } = await s.query({ limit: 1 })
    const some = columns.filter((c) => c.type === 'number').map((c) => `"${c.id}":1`)
    const full = `{"col_name":"甲","col_date":"2026-01-01",${some.join(',')}}`
    const n = Math.floor(limits.cells / (some.length + 2))
    expect(full.length * n).toBeGreaterThan(limits.size * 1.5)
    s.raw((tx) => {
      for (let i = 0; i < n; i++) {
        const pos = `d${(36 ** 3 + i).toString(36)}1`
        tx.put(dbRowsTable, { ...tableOf(s.nodeId), row_id: `row_${i}`, pos, cells: full })
      }
    })
    const spare = limits.cells - n * (some.length + 2)
    const row = Object.fromEntries(names.slice(0, spare + 1).map((name) => [name, 1]))
    expect(issues(await s.write({ rows: [{ cells: row }] }))).toContain('120 萬')
    value(await s.write({ rows: [{ rowId: 'row_0', cells: { 數字0: 20 } }] }))
    value(await s.write({ rows: [{ cells: row }], deletes: ['row_1'] }))
    s.w.close()
  }, 30_000)

  test('text that looks like a column id is still counted', () => {
    const text = ',"col_x":{"col_y":'.repeat(50)
    const stored = JSON.stringify({ col_name: text, col_01ABC: ['opt_1', 'opt_2'], col_date: 5 })
    const { cells, size } = weightOf({ cells: stored, pos: 'a1' })
    expect(cells).toBe(3)
    expect(size).toBeGreaterThan(JSON.stringify(text).length)
    expect(size).toBeLessThan(JSON.stringify(text).length + 30)
  })

  test('long values go from one type to another once in a request, not back and forth', async () => {
    const s = await setup()
    fill(s, 1000, (i) => `https://example.com/${i}/${'a'.repeat(3900)}`)
    const ops = (n: number) => Array.from({ length: n }, (_, i) => retype(i % 2 ? 'text' : 'url'))
    value(await s.schema(ops(2), { dry_run: true }))
    expect(issues(await s.schema(ops(20), { dry_run: true }))).toContain('分成幾次')
    s.w.close()
  }, 30_000)

  test('a type change that would make the content too big is refused whole', async () => {
    const s = await setup()
    // Each two-character name becomes an option id of thirty.
    const names = Array.from({ length: 200 }, (_, i) => i.toString(36)).join(',')
    fill(s, 4000, () => names)
    const ops = [{ op: 'rename', column: '日期', name: '哪天' }, retype('multi')]
    const before = await s.basis()
    expect(issues(await s.schema(ops))).toContain('2,000 萬字')
    const { columns, rows } = await s.query({ limit: 1 })
    expect(columns.map((c) => [c.name, c.type])).toEqual([
      ['名稱', 'text'],
      ['日期', 'date'],
      ['類別', 'select'],
    ])
    expect(rows[0]?.cells.名稱).toBe(names)
    expect(await s.basis()).toBe(before)
    s.w.close()
  }, 30_000)
})

describe('versions', () => {
  test('two people changing different rows never reject each other', async () => {
    const { w, bob, ann, write, add, basis, query } = await setup()
    const [a, b] = await add([{ 名稱: '甲' }, { 名稱: '乙' }])
    const read = await basis()
    value(await write({ rows: [{ rowId: a, cells: { 名稱: '甲改' } }] }, read, ann.session))
    value(await write({ rows: [{ rowId: b, cells: { 名稱: '乙改' } }] }, read, bob.session))
    expect((await query()).rows.map((r) => r.cells.名稱)).toEqual(['甲改', '乙改'])
    w.close()
  })

  test('the second of two changes to one row is refused and says what is there now', async () => {
    const { w, bob, ann, write, add, basis, names } = await setup()
    const [a] = await add([{ 名稱: '甲' }])
    const read = await basis()
    value(await write({ rows: [{ rowId: a, cells: { 名稱: '甲改' } }] }, read, ann.session))
    const r = await write({ rows: [{ rowId: a, cells: { 日期: '2026-04-01' } }] }, read, bob.session)
    expect(code(r)).toBe('conflict')
    expect(await names()).toEqual(['甲改'])
    w.close()
  })

  test('a write that names a column by its old name is refused once it was renamed or deleted', async () => {
    const { w, write, schema, basis, query } = await setup()
    const read = await basis()
    value(await schema([{ op: 'rename', column: '名稱', name: '景點' }]))
    const renamed = await write({ rows: [{ cells: { 名稱: '清水寺' } }] }, read)
    expect(issues(renamed)).toContain('景點、日期、類別')
    // Another column takes the old name: the name resolves, but not to what the caller read.
    value(await schema([{ op: 'add', name: '名稱', type: 'text' }]))
    expect(code(await write({ rows: [{ cells: { 名稱: '清水寺' } }] }, read))).toBe('conflict')
    value(await schema([{ op: 'delete', column: '日期' }]))
    expect(code(await write({ rows: [{ cells: { 日期: '2026-04-01' } }] }, read))).toBe('invalid')
    expect((await query()).total).toBe(0)
    w.close()
  })

  test('writing into a column whose type changed since it was read is refused', async () => {
    const { w, write, schema, basis } = await setup()
    const read = await basis()
    value(await schema([{ op: 'retype', column: '日期', type: 'text' }]))
    expect(code(await write({ rows: [{ cells: { 日期: '2026-04-01' } }] }, read))).toBe('conflict')
    w.close()
  })

  test('writing a row someone deleted is refused', async () => {
    const { w, write, add, basis } = await setup()
    const [a] = await add([{ 名稱: '甲' }])
    const read = await basis()
    value(await write({ deletes: [a] }))
    expect(issues(await write({ rows: [{ rowId: a, cells: { 名稱: '乙' } }] }, read))).toContain('query_table')
    expect(code(await write({ rows: [{ rowId: a, create: true, cells: { 名稱: '乙' } }] }, read))).toBe('conflict')
    w.close()
  })

  test('sending a new row again adds it once', async () => {
    const { w, write, names, changes } = await setup()
    const row = { rows: [{ rowId: 'row_web1', create: true, after: null, cells: { 名稱: '甲' } }] }
    value(await write(row, 1))
    const count = (await changes()).length
    value(await write(row, 1))
    expect(await names()).toEqual(['甲'])
    expect((await changes()).length).toBe(count)
    w.close()
  })
})

describe('values fit their columns', () => {
  test('what an agent writes is read the way people write it', async () => {
    const { w, schema, add, query } = await setup()
    value(
      await schema([
        { op: 'add', name: '預算', type: 'number' },
        { op: 'add', name: '去過', type: 'bool' },
        { op: 'add', name: '標籤', type: 'multi', options: ['必去'] },
        { op: 'add', name: '網站', type: 'url' },
      ]),
    )
    await add([
      {
        名稱: '清水寺',
        日期: '2026/4/1',
        預算: '1,200',
        去過: true,
        標籤: ['必去', '寺廟'],
        網站: 'kiyomizudera.or.jp',
      },
      { 名稱: '伏見稻荷', 日期: '2026-04-02T09:30', 預算: 0, 去過: false, 標籤: [], 網站: null },
    ])
    expect((await query()).rows.map((r) => r.cells)).toEqual([
      {
        名稱: '清水寺',
        日期: '2026-04-01',
        預算: 1200,
        去過: true,
        標籤: ['必去', '寺廟'],
        網站: 'https://kiyomizudera.or.jp',
      },
      { 名稱: '伏見稻荷', 日期: '2026-04-02T09:30', 預算: 0 },
    ])
    w.close()
  })

  test.each([
    ['預算', '約三百', '只寫數字'],
    ['預算', '0912345678', '只寫數字'],
    ['預算', '1234567890123456', '15 位'],
    ['預算', Number('12345678901234567890'), '15 位'],
    ['預算', 2 ** 53, '15 位'],
    ['日期', '2026-02-30', '2026-04-01'],
    ['日期', '明天', '2026-04-01'],
    ['類別', '美食', 'addOptions'],
    ['網站', 'javascript:alert(1)', 'https://'],
    ['網站', '\u0001javascript:alert(1)', 'https://'],
    ['去過', '也許', 'true'],
    ['預箅', '1', '現有的欄位'],
  ])('%s refuses %p and says how to write it', async (column, given, hint) => {
    const { w, schema, write, query } = await setup()
    value(
      await schema([
        { op: 'add', name: '預算', type: 'number' },
        { op: 'add', name: '去過', type: 'bool' },
        { op: 'add', name: '網站', type: 'url' },
      ]),
    )
    expect(issues(await write({ rows: [{ cells: { 名稱: '好的' } }, { cells: { [column]: given } }] }))).toContain(hint)
    expect((await query()).total).toBe(0)
    w.close()
  })

  test('no write path stores a value its column cannot hold', async () => {
    const { w, raw, nodeId } = await setup()
    const row = (cells: unknown) => () =>
      raw((tx) => tx.put(dbRowsTable, { ...tableOf(nodeId), row_id: 'row_x', pos: 'a1', cells: JSON.stringify(cells) }))
    expect(row({ col_name: '' })).toThrow()
    expect(row({ col_date: '2026-13-01' })).toThrow()
    expect(row({ col_type: 'opt_nope' })).toThrow()
    expect(row({ col_gone: 'x' })).toThrow()
    expect(row({ col_name: 3 })).toThrow()
    expect(row({ col_name: '好', col_date: '2026-12-01' })).not.toThrow()
    w.close()
  })

  test('undo does not bring back an option that was deleted meanwhile', async () => {
    const { w, ann, projectId, add, write, schema, changes, names, query, invariant } = await setup()
    const [a] = await add([{ 名稱: '清水寺', 類別: '景點' }])
    value(await write({ rows: [{ rowId: a, cells: { 類別: null } }] }))
    const [cleared] = await changes()
    value(await schema([{ op: 'set_options', column: '類別', options: [{ name: '美食' }] }]))
    const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: cleared?.id })
    expect(code(r)).toBe('undo_conflict')
    expect(await names()).toEqual(['清水寺'])
    expect((await query()).rows[0]?.cells.類別).toBeUndefined()
    expect(invariant()).toEqual([])
    w.close()
  })

  test('undoing a new column that people filled in since is a conflict, not a loss', async () => {
    const { w, ann, projectId, add, schema, changes, query } = await setup()
    value(await schema([{ op: 'add', name: '預算', type: 'number' }]))
    const [added] = await changes()
    await add([{ 名稱: '清水寺', 預算: 400 }])
    const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: added?.id })
    expect(code(r)).toBe('undo_conflict')
    expect((await query()).rows[0]?.cells.預算).toBe(400)
    w.close()
  })
})

describe('changing columns', () => {
  test('a type change that would lose values is refused, counted, and only done when agreed to', async () => {
    const { w, add, schema, query, points, undoLast, invariant } = await setup()
    value(await schema([{ op: 'add', name: '預算', type: 'text' }]))
    await add([
      { 名稱: '甲', 預算: '300' },
      { 名稱: '乙', 預算: '約三百' },
      { 名稱: '丙', 預算: '免費' },
      { 名稱: '丁' },
    ])
    const ops = [{ op: 'retype', column: '預算', type: 'number' }]
    const refused = await schema(ops)
    expect(issues(refused)).toContain('2 格')
    expect(issues(refused)).toContain('約三百')
    expect(await points()).toEqual([])

    const preview = value<Effects>(await schema(ops, { dry_run: true, discard: true }))
    expect(preview.effects).toMatchObject([{ column: '預算', filled: 3, lost: 2, rewritten: 0 }])
    expect(await points()).toEqual([])
    expect((await query()).rows.map((r) => r.cells.預算)).toEqual(['300', '約三百', '免費', undefined])

    value(await schema(ops, { discard: true }))
    expect((await query()).rows.map((r) => r.cells.預算)).toEqual([300, undefined, undefined, undefined])
    expect((await points()).map((p) => p.cause)).toEqual(['before_schema_change'])
    value(await undoLast())
    expect((await query()).rows.map((r) => r.cells.預算)).toEqual(['300', '約三百', '免費', undefined])
    expect(invariant()).toEqual([])
    w.close()
  })

  test('without discard no restore point is made, not even one that is taken away again', async () => {
    const { w, projectId, add, schema, points } = await setup()
    await add([{ 名稱: '甲' }])
    const file = join(w.dir, 'projects', projectId, 'snapshots', 'points.db')
    const written = () => [file, `${file}-wal`].map((f) => (existsSync(f) ? statSync(f).size : 0))
    const before = written()
    expect(before[0]).toBeGreaterThan(0)
    expect(code(await schema([{ op: 'delete', column: '名稱' }]))).toBe('invalid')
    value(await schema([{ op: 'retype', column: '名稱', type: 'select' }]))
    expect(await points()).toEqual([])
    expect(written()).toEqual(before)
    w.close()
  })

  test('values that fit the new type are kept without asking', async () => {
    const { w, add, schema, query } = await setup()
    await add([
      { 名稱: '景點、美食', 類別: '甲' },
      { 名稱: '美食', 類別: '乙' },
    ])
    value(
      await schema([
        { op: 'retype', column: '名稱', type: 'multi' },
        { op: 'retype', column: '類別', type: 'multi' },
      ]),
    )
    expect((await query()).rows.map((r) => r.cells)).toEqual([
      { 名稱: ['景點', '美食'], 類別: ['甲'] },
      { 名稱: ['美食'], 類別: ['乙'] },
    ])
    expect(issues(await schema([{ op: 'retype', column: '名稱', type: 'select' }]))).toContain('1 格')
    value(await schema([{ op: 'retype', column: '名稱', type: 'text' }]))
    expect((await query()).rows.map((r) => r.cells.名稱)).toEqual(['景點、美食', '美食'])
    w.close()
  })

  test('deleting a column with values asks first; undo brings back the column and the values', async () => {
    const { w, add, schema, query, undoLast } = await setup()
    await add([{ 名稱: '甲', 日期: '2026-04-01' }])
    expect(issues(await schema([{ op: 'delete', column: '日期' }]))).toContain('1 格')
    value(await schema([{ op: 'delete', column: '日期' }], { discard: true }))
    expect((await query()).rows[0]?.cells).toEqual({ 名稱: '甲' })
    value(await undoLast())
    expect((await query()).rows[0]?.cells).toEqual({ 名稱: '甲', 日期: '2026-04-01' })
    expect((await query()).columns.map((c) => c.name)).toEqual(['名稱', '日期', '類別'])
    w.close()
  })

  test('several changes to one column in one go add up, and undo takes them back together', async () => {
    const { w, add, schema, query, undoLast, invariant } = await setup()
    await add([{ 名稱: '景點、ＡＢ' }, { 名稱: 'ab' }, { 名稱: '1200' }])
    const r = value<Effects>(
      await schema([
        { op: 'retype', column: '名稱', type: 'multi' },
        { op: 'rename', column: '名稱', name: '標籤' },
        { op: 'retype', column: '標籤', type: 'text' },
        { op: 'add', name: '名稱', type: 'text', after: null },
      ]),
    )
    expect(r.effects).toMatchObject([
      { column: '名稱', op: 'retype', filled: 3, rewritten: 1, lost: 0 },
      { column: '標籤', op: 'retype', filled: 3, rewritten: 0, lost: 0 },
    ])
    // Option names that differ only in case and width are one option.
    expect((await query()).rows.map((x) => x.cells)).toEqual([
      { 標籤: '景點、ＡＢ' },
      { 標籤: 'ＡＢ' },
      { 標籤: '1200' },
    ])
    value(await undoLast())
    expect((await query()).rows.map((x) => x.cells.名稱)).toEqual(['景點、ＡＢ', 'ab', '1200'])
    expect(invariant()).toEqual([])
    w.close()
  })

  test('options can be renamed, reordered and removed; a value in use is not dropped silently', async () => {
    const { w, add, schema, query } = await setup()
    await add([
      { 名稱: '甲', 類別: '景點' },
      { 名稱: '乙', 類別: '美食' },
    ])
    value(
      await schema([
        {
          op: 'set_options',
          column: '類別',
          options: [{ name: '吃的', from: '美食' }, { name: '景點' }, { name: '住宿' }],
        },
      ]),
    )
    expect((await query({ sort: [{ column: '類別' }] })).rows.map((r) => r.cells.類別)).toEqual(['吃的', '景點'])
    expect((await query()).columns[2]?.options).toEqual(['吃的', '景點', '住宿'])
    const drop = [{ op: 'set_options', column: '類別', options: [{ name: '景點' }] }]
    expect(issues(await schema(drop))).toContain('1 格')
    value(await schema(drop, { discard: true }))
    expect((await query()).rows.map((r) => r.cells.類別)).toEqual(['景點', undefined])
    w.close()
  })

  test('columns move, names stay unique and one column always remains', async () => {
    const { w, schema, query } = await setup()
    value(
      await schema([
        { op: 'move', column: '類別', after: null },
        { op: 'add', name: '預算', type: 'number', after: '名稱' },
      ]),
    )
    expect((await query()).columns.map((c) => c.name)).toEqual(['類別', '名稱', '預算', '日期'])
    expect(issues(await schema([{ op: 'rename', column: '日期', name: '名稱' }]))).toContain('名稱')
    expect(issues(await schema([{ op: 'add', name: '名稱', type: 'text' }]))).toContain('名稱')
    const all = ['類別', '名稱', '預算', '日期'].map((column) => ({ op: 'delete', column }))
    expect(code(await schema(all))).toBe('invalid')
    expect((await query()).columns).toHaveLength(4)
    w.close()
  })

  test('a column can be made required: readers are told, nothing written is refused for it, and undo takes it back', async () => {
    const { w, schema, query, add, undoLast, changes } = await setup()
    const required = async () => (await query()).columns.filter((c) => c.required).map((c) => c.name)
    await add([{ 日期: '2026-04-01' }])
    value(
      await schema([
        { op: 'set_required', column: '名稱', required: true },
        { op: 'add', name: '預算', type: 'number', required: true },
      ]),
    )
    expect(await required()).toEqual(['名稱', '預算'])
    await add([{ 日期: '2026-04-02' }])
    expect((await query()).rows).toHaveLength(2)
    value(await schema([{ op: 'rename', column: '名稱', name: '景點' }]))
    value(await schema([{ op: 'set_required', column: '景點', required: false }]))
    expect(await required()).toEqual(['預算'])
    expect(JSON.stringify((await changes())[0]?.detail)).toContain('「景點」不再必填')
    value(await undoLast())
    expect(await required()).toEqual(['景點', '預算'])
    w.close()
  })

  test('a checkbox is never required, not even once it was another type', async () => {
    const { w, schema, query } = await setup()
    expect(issues(await schema([{ op: 'add', name: '去過', type: 'bool', required: true }]))).toContain('勾選欄')
    value(await schema([{ op: 'set_required', column: '名稱', required: true }]))
    value(await schema([{ op: 'retype', column: '名稱', type: 'multi' }]))
    expect((await query()).columns[0]?.required).toBe(true)
    value(await schema([{ op: 'retype', column: '名稱', type: 'bool' }]))
    expect((await query()).columns[0]?.required).toBeUndefined()
    expect(issues(await schema([{ op: 'set_required', column: '名稱', required: true }]))).toContain('勾選欄')
    w.close()
  })

  test('someone who may only look cannot change anything', async () => {
    const { w, ann, projectId, schema, write } = await setup()
    const eve = w.user('小華')
    w.grant(eve, projectId, 'view', ann)
    expect(code(await schema([{ op: 'delete', column: '日期' }], {}, undefined, eve.session))).toBe('forbidden')
    expect(code(await write({ rows: [{ cells: { 名稱: 'x' } }] }, undefined, eve.session))).toBe('forbidden')
    w.close()
  })
})

describe('query', () => {
  async function trip() {
    const s = await setup()
    value(
      await s.schema([
        { op: 'add', name: '預算', type: 'number' },
        { op: 'add', name: '標籤', type: 'multi' },
        { op: 'add', name: '去過', type: 'bool' },
      ]),
    )
    await s.add([
      { 名稱: '清水寺', 日期: '2026-04-01T09:30', 類別: '景點', 預算: 400, 標籤: ['必去', '寺廟'], 去過: true },
      { 名稱: '錦市場', 日期: '2026-04-01', 類別: '美食', 預算: 2000, 標籤: ['必去'] },
      { 名稱: '伏見稻荷', 日期: '2026-04-03', 類別: '景點', 預算: 0 },
      { 名稱: '未定' },
    ])
    return s
  }

  test.each<[string, Record<string, unknown>[], string[]]>([
    ['text contains', [{ column: '名稱', op: 'contains', value: '寺' }], ['清水寺']],
    ['text does not contain', [{ column: '名稱', op: 'not_contains', value: '寺' }], ['錦市場', '伏見稻荷', '未定']],
    ['a day covers its times', [{ column: '日期', op: 'eq', value: '2026-04-01' }], ['清水寺', '錦市場']],
    ['after a day', [{ column: '日期', op: 'gt', value: '2026-04-01' }], ['伏見稻荷']],
    ['on or before', [{ column: '日期', op: 'lte', value: '2026/4/1' }], ['清水寺', '錦市場']],
    ['numbers', [{ column: '預算', op: 'gte', value: 400 }], ['清水寺', '錦市場']],
    ['zero is a value', [{ column: '預算', op: 'empty' }], ['未定']],
    ['select', [{ column: '類別', op: 'neq', value: '景點' }], ['錦市場', '未定']],
    ['multi', [{ column: '標籤', op: 'contains', value: '必去' }], ['清水寺', '錦市場']],
    ['checked', [{ column: '去過', op: 'eq', value: true }], ['清水寺']],
    ['not checked', [{ column: '去過', op: 'eq', value: false }], ['錦市場', '伏見稻荷', '未定']],
    [
      'two at once',
      [
        { column: '類別', op: 'eq', value: '景點' },
        { column: '預算', op: 'gt', value: 100 },
      ],
      ['清水寺'],
    ],
  ])('filters: %s', async (_, filter, expected) => {
    const s = await trip()
    expect(await s.names({ filter })).toEqual(expected)
    s.w.close()
  })

  test('sorts with empty cells last either way and sums what it found', async () => {
    const s = await trip()
    expect(await s.names({ sort: [{ column: '預算' }] })).toEqual(['伏見稻荷', '清水寺', '錦市場', '未定'])
    expect(await s.names({ sort: [{ column: '預算', direction: 'desc' }] })).toEqual([
      '錦市場',
      '清水寺',
      '伏見稻荷',
      '未定',
    ])
    const r = await s.query({
      filter: [{ column: '類別', op: 'eq', value: '景點' }],
      summaries: [
        { column: '預算', kind: 'sum' },
        { column: '預算', kind: 'avg' },
        { column: '日期', kind: 'count' },
        { column: '標籤', kind: 'count' },
      ],
      limit: 1,
    })
    expect(r.summaries?.map((x) => x.value)).toEqual([400, 200, 2, 1])
    s.w.close()
  })

  test.each<[string, unknown[], number, number]>([
    ['what binary fractions add', [0.1, 0.2], 0.3, 0.15],
    ['a long number', ['123456789012345'], 123456789012345, 123456789012345],
    ['long numbers', ['123456789012345', '123456789012346'], 246913578024691, 123456789012345.5],
    ['cents of a big amount', ['1234567890123.45', '0.01'], 1234567890123.46, 617283945061.73],
    ['what is left after taking most away', ['1200.1', -1200], 0.1, 0.05],
    ['big and small', ['999999999999999', '0.000001', '-999999999999999'], 0.000001, 3.3333333333333335e-7],
    ['a third', [1, 0, 0], 1, 1 / 3],
    ['very small', [1e-7, 2e-7], 3e-7, 1.5e-7],
  ])('sums and averages keep every digit: %s', async (_, numbers, sum, avg) => {
    const { w, add, schema, query } = await setup()
    value(await schema([{ op: 'add', name: '金額', type: 'number' }]))
    await add(numbers.map((n) => ({ 金額: n })))
    const summaries = ['sum', 'avg'].map((kind) => ({ column: '金額', kind }))
    expect((await query({ summaries })).summaries?.map((s) => s.value)).toEqual([sum, avg])
    w.close()
  })

  test('any of several conditions, chosen columns, and errors that say what is possible', async () => {
    const s = await trip()
    const filter = [
      { column: '類別', op: 'eq', value: '美食' },
      { column: '預算', op: 'eq', value: 0 },
    ]
    expect(await s.names({ filter, match: 'any' })).toEqual(['錦市場', '伏見稻荷'])
    expect((await s.query({ filter, columns: ['類別'] })).rows).toEqual([])
    const bad = await s.w.invoke(s.agent, 'database.query', {
      projectId: s.projectId,
      nodeId: s.nodeId,
      filter: [{ column: '預算', op: 'contains', value: '4' }],
    })
    expect(issues(bad)).toContain('gte')
    s.w.close()
  })

  test('pages never skip or repeat a row, also when every row sorts the same', async () => {
    const { w, add, query } = await setup()
    await add(Array.from({ length: 137 }, (_, i) => ({ 名稱: `景點 ${i}`, 類別: '同一類' })))
    const seen: string[] = []
    for (let offset: number | null = 0; offset !== null; ) {
      const page: Query = await query({ sort: [{ column: '類別' }], limit: 25, offset })
      expect(page.total).toBe(137)
      seen.push(...page.rows.map((r) => String(r.cells.名稱)))
      offset = page.nextOffset
    }
    expect(seen).toEqual(Array.from({ length: 137 }, (_, i) => `景點 ${i}`))
    w.close()
  })
})

describe('order', () => {
  test('many rows put in many places at once each end up where they were put', async () => {
    const { w, add, write, names } = await setup()
    const ids = await add(Array.from({ length: 12 }, (_, i) => ({ 名稱: `${i}` })))
    const expected = Array.from({ length: 12 }, (_, i) => `${i}`)
    const rows: unknown[] = []
    let last: { name: string; after: string | null } | null = null
    const step = (seed: number, n: number) => (seed * 7919 + 13) % n
    for (let i = 0; i < 60; i++) {
      const [moving, at] = [i % 3 === 0 && i < 36 ? `${i / 3}` : null, step(i, expected.length + 1)]
      const name = moving ?? `n${i}`
      if (moving) expected.splice(expected.indexOf(moving), 1)
      const after = at === 0 ? null : (expected[Math.min(at, expected.length) - 1] ?? null)
      // Rows given one after the other for the same place keep the order they were given in.
      const behind = last && last.after === after ? last.name : after
      expected.splice(behind === null ? 0 : expected.indexOf(behind) + 1, 0, name)
      last = { name, after }
      const idOf = (n: string) => (n.startsWith('n') ? `row_${n}` : ids[Number(n)])
      rows.push({
        rowId: idOf(name),
        create: true,
        after: after === null ? null : idOf(after),
        cells: { 名稱: name },
      })
    }
    value(await write({ rows }))
    expect(await names()).toEqual(expected)
    w.close()
  })

  test('rows go where they are put, and a run keeps its order', async () => {
    const { w, add, write, names } = await setup()
    const [a, , c] = await add([{ 名稱: '甲' }, { 名稱: '乙' }, { 名稱: '丙' }])
    const put = (name: string, after: string | null) => ({ after, cells: { 名稱: name } })
    value(await write({ rows: [put('一', a ?? ''), put('二', a ?? ''), put('頭', null)] }))
    expect(await names()).toEqual(['頭', '甲', '一', '二', '乙', '丙'])
    value(await write({ rows: [{ rowId: c, after: null }] }))
    expect(await names()).toEqual(['丙', '頭', '甲', '一', '二', '乙'])
    expect(code(await write({ rows: [{ rowId: c, after: 'row_nope' }] }))).toBe('invalid')
    w.close()
  })

  test('new rows go last also between edits, moves and rows put elsewhere in the same write', async () => {
    const { w, add, write, names } = await setup()
    const [a, b, c] = await add([{ 名稱: '甲' }, { 名稱: '乙' }, { 名稱: '丙' }])
    const last = (name: string) => ({ cells: { 名稱: name } })
    // Two rows in one place would go by their ids, which are the other way round here.
    const named = (rowId: string, name: string) => ({ rowId, create: true, ...last(name) })
    const rows = [
      named('row_z', '一'),
      { rowId: a, ...last('甲改') },
      named('row_a', '二'),
      { rowId: c, after: null },
      last('三'),
    ]
    value(await write({ rows: [...rows, { after: b, ...last('中') }, last('四')] }))
    expect(await names()).toEqual(['丙', '甲改', '乙', '中', '一', '二', '三', '四'])
    value(await write({ rows: [last('五')], deletes: [a] }))
    expect(await names()).toEqual(['丙', '乙', '中', '一', '二', '三', '四', '五'])
    w.close()
  })

  test('undoing a deletion whose place was taken meanwhile still lets rows go right after it', async () => {
    const { w, ann, projectId, add, write, changes, names } = await setup()
    const [, b] = await add([{ 名稱: '甲' }, { 名稱: '乙' }])
    value(await write({ deletes: [b] }))
    const [deleted] = await changes()
    await add([{ 名稱: '新的' }])
    value(await w.invoke(ann.session, 'history.undo', { projectId, changeId: deleted?.id }))
    value(await write({ rows: [{ after: b, cells: { 名稱: '再來' } }] }))
    const order = await names()
    expect(order).toHaveLength(4)
    expect(order.indexOf('再來')).toBeGreaterThan(order.indexOf('乙'))
    w.close()
  })
})

describe('what the web reads', () => {
  test('only what changed since, and a digest that gives deletions away', async () => {
    const { w, add, write, rows } = await setup()
    const [a, b] = await add([{ 名稱: '甲' }, { 名稱: '乙' }])
    const first = await rows()
    expect(first.rows).toHaveLength(2)
    expect(await rows(first.basis)).toMatchObject({ unchanged: true })

    value(await write({ rows: [{ rowId: a, cells: { 名稱: '甲改' } }] }))
    const second = await rows(first.basis)
    expect(second.rows.map((r) => r.id)).toEqual([a ?? ''])
    const held = new Map([...first.rows, ...second.rows].map((r) => [r.id, r.rev]))
    expect(digestOf(held)).toBe(second.digest)

    value(await write({ deletes: [b] }))
    const third = await rows(second.basis)
    expect(third.rows).toEqual([])
    expect(third.total).toBe(1)
    expect(digestOf(held)).not.toBe(third.digest)
    w.close()
  })

  test('a rewind shows up although it brings back old versions', async () => {
    const { w, ann, projectId, add, write, rows } = await setup()
    const [a] = await add([{ 名稱: '甲' }])
    const { id } = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId, name: 'x' })
    value(await write({ rows: [{ rowId: a, cells: { 名稱: '乙' } }] }))
    const before = await rows()
    await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: id })
    const after = await rows(before.basis)
    expect(after.unchanged).toBe(false)
    expect(digestOf(before.rows.map((r) => [r.id, r.rev] as const))).not.toBe(after.digest)
    w.close()
  })

  test('the view is kept piece by piece, and what a deleted column left in it is not shown', async () => {
    const { w, ann, projectId, nodeId, basis, rows, schema } = await setup()
    const set = async (config: unknown) =>
      w.ok(ann.session, 'database.change_view', {
        projectId,
        nodeId,
        basis: await basis(),
        change: { op: 'set' },
        config,
      })
    await set({ widths: { col_name: 300 } })
    await set({ widths: { col_date: 120 }, filters: [{ column: 'col_date', op: 'not_empty' }] })
    expect((await rows()).views[0]?.config).toMatchObject({ widths: { col_name: 300, col_date: 120 } })
    value(await schema([{ op: 'delete', column: '日期' }]))
    expect((await rows()).views[0]?.config).toMatchObject({ widths: { col_name: 300 }, filters: [] })
    w.close()
  })
})

describe('what deleted columns leave in a view', () => {
  test('never keeps the view from opening or being saved, and comes back with the column', async () => {
    const { w, ann, projectId, nodeId, basis, rows, schema, changes } = await setup()
    const set = async (config: unknown) =>
      w.ok(ann.session, 'database.change_view', {
        projectId,
        nodeId,
        basis: await basis(),
        change: { op: 'set' },
        config,
      })
    const filters = [{ column: 'col_date', op: 'not_empty' }]
    await set({ widths: { col_date: 120 }, summaries: { col_date: 'count' }, filters })
    value(await schema([{ op: 'delete', column: '日期' }]))
    const [deleted] = await changes()
    await set({ widths: { col_name: 300 } })
    // A page that has not heard of the deletion yet sends all its filters again.
    await set({ filters, widths: { col_date: 130 } })
    expect((await rows()).views[0]?.config).toMatchObject({ widths: { col_name: 300 }, filters: [] })
    value(await w.invoke(ann.session, 'history.undo', { projectId, changeId: deleted?.id }))
    expect((await rows()).views[0]?.config).toMatchObject({ widths: { col_name: 300, col_date: 130 }, filters })
    w.close()
  })

  test('is let go when it would fill the view up', async () => {
    const { w, ann, projectId, nodeId, basis, rows, raw } = await setup()
    raw((tx) => {
      const [view] = tx.list(dbViewsTable, { node_id: nodeId })
      if (!view) throw new Error('no view')
      const gone = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`col_gone${i}`, 100]))
      const config = { ...JSON.parse(view.config), widths: { ...gone, col_name: 200 }, hidden: ['col_type'] }
      tx.put(dbViewsTable, { ...view, config: JSON.stringify(config) })
    })
    await w.ok(ann.session, 'database.change_view', {
      projectId,
      nodeId,
      basis: await basis(),
      change: { op: 'set' },
      config: { widths: { col_date: 90 } },
    })
    expect((await rows()).views[0]?.config).toMatchObject({
      widths: { col_name: 200, col_date: 90 },
      hidden: ['col_type'],
    })
    raw((tx) => {
      const [view] = tx.list(dbViewsTable, { node_id: nodeId })
      expect(view?.config.length).toBeLessThan(1000)
    })
    w.close()
  })
})

describe('history and search', () => {
  test('the history says which cell of which row went from what to what', async () => {
    const { w, add, write, schema, changes } = await setup()
    const [a] = await add([{ 名稱: '清水寺', 類別: '景點' }])
    expect((await changes())[0]?.detail).toMatchObject({ change: 'database', added: ['清水寺'], addedCount: 1 })
    value(await write({ rows: [{ rowId: a, cells: { 類別: '美食', 日期: '2026-04-01' } }], addOptions: true }))
    expect((await changes())[0]?.detail).toMatchObject({
      cellCount: 2,
      cells: [
        { row: '清水寺', column: '日期', before: '', after: '2026-04-01' },
        { row: '清水寺', column: '類別', before: '景點', after: '美食' },
      ],
    })
    value(await schema([{ op: 'delete', column: '日期' }], { discard: true }))
    expect((await changes())[0]?.detail).toMatchObject({
      structure: ['刪除欄位「日期」'],
      cells: [{ row: '清水寺', column: '日期', before: '2026-04-01', after: '' }],
    })
    value(await write({ deletes: [a] }))
    expect((await changes())[0]?.detail).toMatchObject({ removed: ['清水寺'] })
    w.close()
  })

  test('a search finds the row, and the row can be read by the id it gives', async () => {
    const { w, agent, add, query } = await setup()
    const [, b] = await add([{ 名稱: '清水寺' }, { 名稱: '伏見稻荷大社', 日期: '2026-04-01' }])
    type Hit = { match: { table: string; key: unknown[] } | null }
    const found = await w.ok<{ hits: Hit[] }>(agent, 'search.query', { query: '稻荷' })
    const keys = found.hits.flatMap((h) => (h.match ? [h.match.key[1]] : []))
    expect(keys).toEqual([b ?? ''])
    expect((await query({ rowIds: keys })).rows[0]?.cells.名稱).toBe('伏見稻荷大社')
    w.close()
  })

  test('a row is found by what it says now, whatever else about it changes', async () => {
    const { w, agent, add, write } = await setup()
    const [a, b] = await add([{ 名稱: '清水寺' }, { 名稱: '伏見稻荷' }])
    const hits = async (query: string) =>
      (await w.ok<{ hits: { match: { key: unknown[] } | null }[] }>(agent, 'search.query', { query })).hits.map(
        (h) => h.match?.key[1],
      )
    value(await write({ rows: [{ rowId: b, after: null, cells: { 類別: '景點' } }], addOptions: true }))
    expect(await hits('稻荷')).toEqual([b])
    value(await write({ rows: [{ rowId: b, cells: { 名稱: '金閣寺' } }] }))
    expect(await hits('稻荷')).toEqual([])
    expect(await hits('金閣')).toEqual([b])
    value(await write({ deletes: [b] }))
    expect(await hits('金閣')).toEqual([])
    expect(await hits('清水')).toEqual([a])
    w.close()
  })
})

test('an agent sets up a table, fills it and reads it back over MCP', async () => {
  const { w, agent, projectId, nodeId } = await setup()
  const mcp = await w.mcp(agent)
  const tools = await mcp.tools()
  expect(tools).toContain('query_table')
  expect(tools).toContain('write_rows')
  expect(tools).toContain('change_schema')
  const call = async (tool: string, args: Record<string, unknown>) => {
    const r = await mcp.call(tool, { projectId, nodeId, ...args })
    return { ...r, json: JSON.parse(r.text) as Record<string, unknown> }
  }
  const start = await call('query_table', { limit: 1 })
  const { basis } = (start.json.value ?? start.json) as { basis: number }
  const made = await call('change_schema', {
    basis,
    reason: '加上預算',
    ops: [{ op: 'add', name: '預算', type: 'number' }],
  })
  expect(made.isError).toBe(false)
  const refused = await call('write_rows', { basis: 9999, reason: '填資料', rows: [] })
  expect(refused.isError).toBe(true)
  const again = await call('query_table', {})
  const now = ((again.json.value ?? again.json) as { basis: number }).basis
  const wrote = await call('write_rows', {
    basis: now,
    reason: '填資料',
    addOptions: true,
    rows: [{ cells: { 名稱: '清水寺', 類別: '景點', 預算: 400 } }],
  })
  expect(wrote.isError).toBe(false)
  expect((await call('query_table', {})).text).toContain('清水寺')
  await mcp.close()
  w.close()
})
