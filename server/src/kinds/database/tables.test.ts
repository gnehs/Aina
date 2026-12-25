import { afterEach, describe, expect, test } from 'bun:test'
import { mutates } from '../../actions/define'
import type { Session } from '../../core/actor'
import type { NodeId } from '../../core/ids'
import { trackedTables } from '../../registry'
import { logInvariantProblems } from '../../testing/invariant'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

type Input = Record<string, unknown>
type Named = { id: string; name: string }
type Rows = {
  basis: number
  unchanged: boolean
  tableId: string
  tables: Named[]
  columns: (Named & { type: string; target?: string })[]
  views: (Named & { config: { filters: { column: string }[]; hidden: string[] } })[]
  rows: { id: string; cells: Input }[]
  links: { now?: { inverse: Named[]; to: Record<string, { label: string } | null> } }
}
type Query = {
  table: string
  tableId: string
  columns: { name: string; database?: unknown }[]
  rows: { rowId: string; cells: Input }[]
}

async function setup(title = '旅行') {
  const w = createWorld()
  const ann = w.user('ann')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const database = async (name: string) =>
    (
      await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
        ...{ projectId, basis: await basis(), parentId: null, kind: 'database', title: name },
      })
    ).id
  const nodeId = await database(title)
  /** What every request of the action needs. */
  const common = async (action: string) => {
    const def = w.aina.registry.byName(action)
    return {
      projectId,
      ...(['database.tables', 'database.sql', 'history.read_changes'].includes(action) ? {} : { nodeId }),
      ...(def && mutates(def) ? { basis: await basis(), reason: '整理' } : {}),
    }
  }
  const read = async <T>(action: string, input: Input = {}, who: Session = ann.session) =>
    w.ok<T>(who, action, { ...(await common(action)), ...input })
  const send = async (action: string, input: Input, who: Session = ann.session) =>
    w.invoke(who, action, { ...(await common(action)), ...input })
  /** The value and the change of one that must work. */
  const must = async <T = Input>(action: string, input: Input) => {
    const r = await send(action, input)
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return { value: r.value as T, changeId: r.change?.changeId ?? '' }
  }
  const tables = (ops: Input[], more: Input = {}) =>
    must<{ changed: string[]; tables: { tableId: string; name: string }[] }>('database.change_tables', { ops, ...more })
  const why = async (action: string, input: Input, who?: Session) => {
    const r = await send(action, input, who)
    return r.ok ? 'ok' : JSON.stringify(r.error)
  }
  const names = async () => (await read<Rows>('database.rows')).tables.map((t) => t.name)
  const undo = (changeId: string) => w.invoke(ann.session, 'history.undo', { projectId, changeId })
  const add = async (table: string, cells: Input[], more: Input = {}) =>
    (
      await must<{ rows: { rowId: string }[] }>('database.write_rows', {
        ...{ table, rows: cells.map((c) => ({ cells: c })), addOptions: true },
        ...more,
      })
    ).value.rows.map((r) => r.rowId)
  return { w, ann, agent, projectId, nodeId, basis, common, database, read, send, must, tables, why, names, undo, add }
}

const orders = { op: 'add', name: '訂單', columns: [{ name: '編號', type: 'text' }] }
const lines = {
  op: 'add',
  name: '明細',
  columns: [
    { name: '品項', type: 'text' },
    { name: '訂單', type: 'relation', table: '訂單' },
    { name: '數量', type: 'number' },
  ],
}

describe('tables of one database', () => {
  test('are made together with links to each other, and hold their own columns, rows and views', async () => {
    const s = await setup()
    const linked = { ...orders, columns: [...orders.columns, { name: '主要明細', type: 'relation', table: '明細' }] }
    const { value } = await s.tables([linked, lines])
    expect(value.tables.map((t) => t.name)).toEqual(['資料表 1', '訂單', '明細'])
    const [a] = await s.add('訂單', [{ 編號: 'A001' }])
    await s.add('明細', [{ 品項: '抹茶', 訂單: 'A001', 數量: 2 }])
    await s.add('資料表 1', [{ 名稱: '別的' }])

    const [orderId, lineId] = value.changed
    const order = await s.read<Rows>('database.rows', { tableId: orderId })
    expect(order.rows.map((r) => r.id)).toEqual([a ?? ''])
    expect(order.columns.map((c) => c.name)).toEqual(['編號', '主要明細'])
    expect(order.links.now?.inverse.map((c) => c.name)).toEqual(['明細・訂單'])
    const line = await s.read<Rows>('database.rows', { tableId: lineId })
    expect(line.rows.map((r) => Object.values(r.cells))).toEqual([['抹茶', [a], 2]])
    expect(line.columns[1]?.target).toBe(orderId ?? '')
    expect(Object.values(line.links.now?.to ?? {})).toMatchObject([{ label: '訂單' }])
    expect(line.views[0]?.id).not.toBe(order.views[0]?.id)
    s.w.close()
  })

  test('are named, moved, copied without rows, deleted and restored with everything they held', async () => {
    const s = await setup()
    const [orderId = ''] = (await s.tables([orders, lines])).value.changed
    await s.add('訂單', [{ 編號: 'A001' }])
    await s.must('database.change_view', {
      table: '訂單',
      change: { op: 'add', name: '月曆', type: 'calendar' },
    })
    const [number] = (await s.read<Rows>('database.rows', { tableId: orderId })).columns
    const filters = [{ column: number?.id, op: 'contains', value: 'A' }]
    await s.must('database.change_view', { table: '訂單', change: { op: 'set' }, config: { filters } })

    await s.tables([
      { op: 'rename', table: '訂單', name: '採購單' },
      { op: 'move', table: '明細', after: null },
      { op: 'duplicate', table: '採購單' },
    ])
    expect(await s.names()).toEqual(['明細', '資料表 1', '採購單', '採購單 副本'])
    const copyId = (await s.read<Rows>('database.rows')).tables[3]?.id
    const [from, copy] = [
      await s.read<Rows>('database.rows', { tableId: orderId }),
      await s.read<Rows>('database.rows', { tableId: copyId }),
    ]
    expect(copy.rows).toEqual([])
    expect(copy.columns.map((c) => c.name)).toEqual(from.columns.map((c) => c.name))
    expect(copy.columns[0]?.id).not.toBe(from.columns[0]?.id)
    expect(copy.views.map((v) => v.name)).toEqual(['表格', '月曆'])
    expect(copy.views[0]?.config.filters[0]?.column).toBe(copy.columns[0]?.id)

    const gone = await s.tables([{ op: 'delete', table: '採購單' }])
    expect(await s.names()).toEqual(['明細', '資料表 1', '採購單 副本'])
    // Whoever still has it open is given the first table, and none of its rows.
    const open = await s.read<Rows>('database.rows', { tableId: orderId, since: await s.basis() })
    expect(open).toMatchObject({ unchanged: false, tableId: (await s.read<Rows>('database.rows')).tables[0]?.id })
    expect(await s.why('database.query', { table: orderId })).toContain('沒有')
    expect((await s.undo(gone.changeId)).ok).toBe(true)
    const { links: _, basis: __, ...back } = await s.read<Rows>('database.rows', { tableId: orderId })
    const { links: ___, basis: ____, ...was } = from
    expect(back).toEqual(was)
    const h = s.w.aina.gate.open(s.ann.session, s.projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error('no access')
    expect(logInvariantProblems(h.value, trackedTables)).toEqual([])
    s.w.close()
  })

  test('have names that differ, a limit, and one that stays', async () => {
    const s = await setup()
    await s.tables([orders])
    expect(await s.why('database.change_tables', { ops: [{ op: 'add', name: '訂單' }] })).toContain('已經有')
    expect(
      await s.why('database.change_tables', { ops: [{ op: 'rename', table: '訂單', name: '資料表 １' }] }),
    ).toContain('已經有')
    const many = Array.from({ length: 49 }, (_, i) => ({ op: 'add', name: `表 ${i}` }))
    expect(await s.why('database.change_tables', { ops: many })).toContain('最多 50 張')
    await s.tables(many.slice(1))
    expect(await s.why('database.change_tables', { ops: [{ op: 'duplicate', table: '訂單' }] })).toContain('最多 50 張')
    const all = (await s.names()).map((table) => ({ op: 'delete', table }))
    expect(await s.why('database.change_tables', { ops: all })).toContain('最後一張')
    expect(await s.names()).toHaveLength(50)
    s.w.close()
  })

  test('all of a change happens or none of it', async () => {
    const s = await setup()
    const bad = { op: 'add', name: '付款', columns: [{ name: '對象', type: 'relation', table: '沒有這張' }] }
    expect(await s.why('database.change_tables', { ops: [orders, bad] })).toContain('沒有這張')
    expect(await s.names()).toEqual(['資料表 1'])
    s.w.close()
  })

  test('a deleted table is nowhere: not in links, SQL, search or an export', async () => {
    const s = await setup()
    const [orderId = ''] = (await s.tables([orders, lines])).value.changed
    await s.add('訂單', [{ 編號: '獨特編號' }])
    await s.add('明細', [{ 品項: '抹茶', 訂單: '獨特編號' }])
    const find = async () =>
      (
        await s.w.ok<{ hits: { match: { within?: Named } | null }[] }>(s.ann.session, 'search.query', {
          query: '獨特編號',
        })
      ).hits.map((h) => h.match?.within?.name)
    expect(await find()).toEqual(['訂單'])
    const gone = await s.tables([{ op: 'delete', table: '訂單' }])
    expect(await find()).toEqual([])
    const line = await s.read<Query>('database.query', { table: '明細' })
    expect(line.columns[1]).toMatchObject({ name: '訂單', database: null })
    expect(line.rows[0]?.cells).toEqual({ 品項: '抹茶' })
    expect(JSON.stringify(await s.read('database.tables'))).not.toContain(orderId)
    expect(await s.why('database.sql', { sql: `SELECT * FROM ${orderId}` })).toContain('no such table')
    expect(await s.why('database.write_rows', { table: orderId, rows: [{ cells: { 編號: 'x' } }] })).toContain('沒有')
    await s.undo(gone.changeId)
    expect((await s.read<Query>('database.query', { table: '明細' })).rows[0]?.cells.訂單).toHaveLength(1)
    expect(await find()).toEqual(['訂單'])
    s.w.close()
  })
})

describe('saying which table', () => {
  test('may be left out only where there is one', async () => {
    const s = await setup()
    expect((await s.read<Query>('database.query')).table).toBe('資料表 1')
    const [orderId] = (await s.tables([orders])).value.changed
    const inputs: [string, Input][] = [
      ['database.query', {}],
      ['database.write_rows', { rows: [{ cells: { 名稱: 'x' } }] }],
      ['database.change_schema', { ops: [{ op: 'add', name: '新', type: 'text' }] }],
      ['database.change_view', { change: { op: 'set' }, config: { filters: [] } }],
    ]
    for (const [action, input] of inputs) {
      const said = await s.why(action, input)
      expect(said).toContain('資料表 1、訂單')
      expect(said).toContain('"path":"table"')
      expect(await s.why(action, { ...input, table: '沒有的' })).toContain('資料表 1、訂單')
    }
    for (const table of ['訂單', orderId]) {
      expect((await s.read<Query>('database.query', { table })).tableId).toBe(orderId ?? '')
    }
    s.w.close()
  })

  test('a name that has moved to another table since it was read is a conflict, an id is not', async () => {
    const s = await setup()
    const [orderId] = (await s.tables([orders])).value.changed
    const old = await s.basis()
    await s.tables([{ op: 'rename', table: '訂單', name: '舊訂單' }])
    await s.tables([{ op: 'rename', table: '資料表 1', name: '訂單' }])
    const write = (table: unknown, cells: Input) =>
      s.why('database.write_rows', { table, basis: old, rows: [{ cells }] })
    expect(await write('訂單', { 名稱: 'x' })).toContain('conflict')
    expect(await write(orderId, { 編號: 'x' })).toBe('ok')
    s.w.close()
  })

  test('so is one that says where to put something or what a relation points at, for a table, a column and a database', async () => {
    const s = await setup()
    const [orderId, lineId] = (await s.tables([orders, lines])).value.changed
    const [vendor, client] = [await s.database('廠商'), await s.database('客戶')]
    const old = await s.basis()
    const swap = async (action: string, input: (from: string, to: string) => Input, names: [string, string]) => {
      const [name, other] = names
      await s.must(action, input(name, `舊${name}`))
      await s.must(action, input(other, name))
    }
    await swap('database.change_tables', (table, name) => ({ ops: [{ op: 'rename', table, name }] }), [
      '訂單',
      '資料表 1',
    ])
    await swap('database.change_schema', (column, name) => ({ table: '明細', ops: [{ op: 'rename', column, name }] }), [
      '品項',
      '數量',
    ])
    await s.must('tree.rename_node', { nodeId: vendor, title: '舊廠商' })
    await s.must('tree.rename_node', { nodeId: client, title: '廠商' })

    const relation = (more: Input) => ({ name: '連', type: 'relation', ...more })
    const adding = (more: Input) => ({ op: 'add', ...relation(more) })
    const schema = (op: Input) => ['database.change_schema', { table: lineId, ops: [op] }] as const
    const table = (op: Input) => ['database.change_tables', { ops: [op] }] as const
    for (const [action, input] of [
      schema(adding({ table: '訂單' })),
      schema(adding({ database: '廠商' })),
      schema({ op: 'add', name: '新', type: 'text', after: '品項' }),
      table({ op: 'add', name: '新', columns: [relation({ table: '訂單' })] }),
      table({ op: 'add', name: '新', after: '訂單' }),
      table({ op: 'move', table: lineId, after: '訂單' }),
    ]) {
      expect([input, await s.why(action, { ...input, basis: old })]).toEqual([
        input,
        expect.stringContaining('conflict'),
      ])
      expect([input, await s.why(action, { ...input, dry_run: true })]).toEqual([input, 'ok'])
    }
    // Said by its id, each is the same one whatever it is called by now.
    for (const [action, input] of [
      schema(adding({ table: orderId })),
      schema(adding({ database: client })),
      table({ op: 'add', name: '新', after: orderId }),
    ]) {
      expect(await s.why(action, { ...input, basis: old, dry_run: true })).toBe('ok')
    }
    // Two that do not go together are a mistake, not a choice of one.
    expect(await s.why(...schema(adding({ database: '廠商', table: orderId })))).toContain('資料表 1')
    s.w.close()
  })

  test("a row of one table cannot be changed, deleted, moved next to or made again through another's", async () => {
    const s = await setup()
    await s.tables([orders])
    const [row] = await s.add('資料表 1', [{ 名稱: '別的' }])
    for (const change of [
      { rows: [{ rowId: row, cells: { 編號: 'x' } }] },
      { rows: [{ rowId: row, create: true, cells: { 編號: 'x' } }] },
      { rows: [{ after: row, cells: { 編號: 'x' } }] },
      { deletes: [row] },
    ]) {
      expect(await s.why('database.write_rows', { table: '訂單', ...change })).toContain('沒有')
    }
    expect((await s.read<Query>('database.query', { table: '資料表 1' })).rows).toHaveLength(1)
    s.w.close()
  })

  test('a relation points at a table by name, in this database or in another', async () => {
    const s = await setup()
    await s.tables([orders])
    const other = await s.database('廠商')
    const relate = (more: Input) =>
      s.why('database.change_schema', {
        table: '訂單',
        ops: [{ op: 'add', name: `連 ${JSON.stringify(more)}`.slice(0, 60), type: 'relation', ...more }],
      })
    expect(await relate({ table: '資料表 1' })).toBe('ok')
    expect(await relate({ database: '廠商' })).toBe('ok')
    expect(await relate({ database: other, table: '資料表 1' })).toBe('ok')
    expect(await relate({ database: '旅行' })).toContain('資料表 1、訂單')
    expect(await relate({ table: '沒有的' })).toContain('資料表 1、訂單')
    expect(await relate({})).toContain('要附上 table')
    const { columns } = await s.read<Query>('database.query', { table: '訂單' })
    expect(columns.slice(1).map((c) => c.database)).toMatchObject([
      { nodeId: s.nodeId, title: '旅行', table: '資料表 1' },
      { nodeId: other, title: '廠商', table: '資料表 1' },
      { nodeId: other, title: '廠商', table: '資料表 1' },
    ])
    s.w.close()
  })
})

describe('writing several tables at once', () => {
  const id = 'row_01JEXAMPLE0000000000000000'
  const order = { table: '訂單', rows: [{ rowId: id, create: true, cells: { 編號: 'A001' } }] }

  test('links to rows of the same write, and is one change to undo', async () => {
    const s = await setup()
    await s.tables([orders, lines])
    const written = await s.must('database.write_tables', {
      writes: [
        order,
        { table: '明細', rows: [{ cells: { 品項: '抹茶', 訂單: [id] } }, { cells: { 品項: '羊羹', 訂單: 'A001' } }] },
      ],
    })
    const linked = await s.read<Query>('database.query', { table: '明細' })
    expect(linked.rows.map((r) => r.cells.訂單)).toEqual([[`A001 (${id})`], [`A001 (${id})`]])
    const { changes } = await s.read<{ changes: { detail: unknown }[] }>('history.read_changes', { limit: 1 })
    expect(changes[0]?.detail).toMatchObject({
      change: 'database_tables',
      tables: [
        { table: '訂單', added: ['A001'] },
        { table: '明細', added: ['抹茶', '羊羹'] },
      ],
    })
    await s.undo(written.changeId)
    for (const table of ['訂單', '明細']) {
      expect((await s.read<Query>('database.query', { table })).rows).toEqual([])
    }
    s.w.close()
  })

  test('one bad or outdated row keeps all of them out', async () => {
    const s = await setup()
    await s.tables([orders, lines])
    const [row] = await s.add('明細', [{ 品項: '抹茶' }])
    const old = await s.basis()
    await s.must('database.write_rows', { table: '明細', rows: [{ rowId: row, cells: { 數量: 1 } }] })
    const bad = { table: '明細', rows: [{ cells: { 數量: '很多' } }] }
    expect(await s.why('database.write_tables', { writes: [order, bad] })).toContain('writes.1.rows.0.cells.數量')
    const late = { table: '明細', rows: [{ rowId: row, cells: { 數量: 5 } }] }
    expect(await s.why('database.write_tables', { basis: old, writes: [order, late] })).toContain('conflict')
    expect((await s.read<Query>('database.query', { table: '訂單' })).rows).toEqual([])
    s.w.close()
  })
})

describe('SQL', () => {
  const sql = (s: Awaited<ReturnType<typeof setup>>, text: string) =>
    s.read<{ rows: unknown[][] }>('database.sql', { sql: text }, s.agent).then((r) => r.rows)

  test('joins tables of one database by name, as list_tables shows', async () => {
    const s = await setup()
    await s.tables([orders, lines])
    await s.add('訂單', [{ 編號: 'A001' }])
    await s.add('明細', [{ 品項: '抹茶', 訂單: 'A001', 數量: 2 }])
    const listed = await s.read<{ join: string; databases: { tables: { sql: string }[] }[] }>('database.tables')
    expect(listed.databases[0]?.tables.map((t) => t.sql)).toEqual(['"資料表 1"', '"訂單"', '"明細"'])
    const join = listed.join.replace(/（.*$/, '').replace('a.*, b.*', 'a."品項", b."編號"')
    expect(await sql(s, join)).toEqual([['抹茶', 'A001']])
    s.w.close()
  })

  test('a name two databases share has to say which, by the database or by id', async () => {
    const s = await setup()
    await s.tables([orders])
    const other = await s.database('餐廳')
    await s.tables([orders], { nodeId: other })
    await s.add('訂單', [{ 編號: '旅行的' }])
    await s.add('訂單', [{ 編號: '餐廳的' }], { nodeId: other })
    const said = await s.why('database.sql', { sql: 'SELECT * FROM 訂單' })
    expect(said).toContain('\\"旅行\\".\\"訂單\\"、\\"餐廳\\".\\"訂單\\"')
    expect(await sql(s, 'SELECT a.編號, "餐廳"."訂單".編號 FROM "旅行"."訂單" a JOIN "餐廳" . "訂單"')).toEqual([
      ['旅行的', '餐廳的'],
    ])
    expect(await sql(s, 'WITH 訂單 AS (SELECT 1 AS n) SELECT n FROM 訂單')).toEqual([[1]])
    const { tables } = await s.read<Rows>('database.rows', { nodeId: other })
    expect(await sql(s, `SELECT 編號 FROM ${tables[1]?.id}`)).toEqual([['餐廳的']])
    // Hidden from agents, it is no longer something to tell apart.
    s.w.hide(s.ann, s.projectId, other)
    expect(await sql(s, 'SELECT 編號 FROM 訂單')).toEqual([['旅行的']])
    s.w.close()
  })
})

test('an agent learns nothing of a table in a database kept from it', async () => {
  const s = await setup()
  const secret = await s.database('薪資')
  const { value } = await s.tables([{ op: 'add', name: '月薪機密' }], { nodeId: secret })
  await s.must('database.change_schema', {
    ops: [{ op: 'add', name: '對應', type: 'relation', table: value.changed[0] }],
  })
  s.w.hide(s.ann, s.projectId, secret)
  const [tableId = ''] = value.changed
  for (const [action, input] of [
    ['database.query', {}],
    ['database.tables', {}],
    ['database.rows', {}],
    ['database.query', { nodeId: secret, table: '月薪機密' }],
    ['database.query', { table: tableId }],
    ['database.sql', { sql: 'SELECT * FROM "薪資"."x"' }],
    ['database.sql', { sql: `SELECT * FROM ${tableId}` }],
    ['database.change_tables', { nodeId: secret, ops: [{ op: 'rename', table: '月薪機密', name: 'x' }] }],
    ['database.change_schema', { ops: [{ op: 'add', name: 'x', type: 'relation', table: tableId }] }],
    ['history.list_changes', {}],
    ['search.query', { query: '月薪機密' }],
  ] as [string, Input][]) {
    const r = await s.w.http(s.agent, action, {
      ...(action === 'search.query' ? {} : await s.common(action)),
      ...input,
    })
    expect(
      r.body.replaceAll(String(input.table ?? '\0'), '').replaceAll(String(input.query ?? '\0'), ''),
    ).not.toContain('月薪機密')
  }
  s.w.close()
})

test('making a table can be undone until somebody else puts something in it', async () => {
  const s = await setup()
  const made = await s.tables([orders])
  await s.undo(made.changeId)
  expect(await s.names()).toEqual(['資料表 1'])
  const again = await s.tables([orders])
  await s.add('訂單', [{ 編號: 'A001' }])
  expect((await s.undo(again.changeId)).ok).toBe(false)
  expect(await s.names()).toEqual(['資料表 1', '訂單'])
  s.w.close()
})
