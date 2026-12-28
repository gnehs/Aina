import { afterEach, describe, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { trackedTables } from '../../registry'
import { putFiles } from '../../testing/files'
import { logInvariantProblems } from '../../testing/invariant'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld, everyChange } from '../../testing/world'
import { type Column, convertCell, type Links, limits, matchNames, type Ref, refsNamed } from './model'

afterEach(cleanupTempDirs)

type Query = {
  columns: { id: string; name: string; type: string; database?: { nodeId: string; title: string } | null }[]
  total: number
  rows: { rowId: string; cells: Record<string, unknown>; totals?: Record<string, number> }[]
}
type Rows = {
  basis: number
  tableId?: string
  unchanged: boolean
  rows?: { id: string }[]
  links?: { mark: string; now?: Links }
}

const relation = (refs: readonly Ref[]): Column => ({
  ...{ id: 'col_r', name: '地點', type: 'relation', options: [], target: 'nd_1', database: '景點', refs },
})
/** How long it took, for what used to grow with the square of its size. */
const ms = (run: () => void) => {
  const from = performance.now()
  run()
  return performance.now() - from
}

const issues = (r: Outcome<unknown>) =>
  !r.ok && r.error.code === 'invalid' ? r.error.issues.map((i) => i.message).join('\n') : r.ok ? 'ok' : r.error.code

/** 景點 with three places and 開銷 with a relation to it. */
async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const reason = { reason: '記帳' }
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const act = async (who: Session, action: string, input: Record<string, unknown>) =>
    w.invoke(who, action, { projectId, basis: await basis(), ...reason, ...input })
  const must = async <T>(who: Session, action: string, input: Record<string, unknown>) => {
    const r = await act(who, action, input)
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return r.value as T
  }
  const database = async (title: string) =>
    (await must<{ id: NodeId }>(ann.session, 'tree.create_node', { parentId: null, kind: 'database', title })).id
  const write = (nodeId: NodeId, input: Record<string, unknown>, who: Session = agent) =>
    act(who, 'database.write_rows', { nodeId, ...input })
  const add = async (nodeId: NodeId, ...rows: Record<string, unknown>[]) =>
    (
      await must<{ rows: { rowId: string }[] }>(ann.session, 'database.write_rows', {
        nodeId,
        rows: rows.map((cells) => ({ cells })),
      })
    ).rows.map((r) => r.rowId)
  const schema = (nodeId: NodeId, ops: Record<string, unknown>[], input = {}, who: Session = agent) =>
    act(who, 'database.change_schema', { nodeId, ops, ...input })
  const query = (nodeId: NodeId, input: Record<string, unknown> = {}, who: Session = agent) =>
    w.ok<Query>(who, 'database.query', { projectId, nodeId, ...input })
  /** One column of every row: the names without their ids. */
  const column = async (nodeId: NodeId, name: string, who: Session = agent) =>
    (await query(nodeId, {}, who)).rows.map((r) =>
      ((r.cells[name] as string[] | undefined) ?? []).map((s) => s.replace(/ \(\w+\)$/, '')),
    )
  const undo = async () => {
    const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
    return w.invoke(ann.session, 'history.undo', { projectId, changeId: changes[0]?.id })
  }
  const rows = (nodeId: NodeId, input = {}, who: Session = ann.session) =>
    w.ok<Rows>(who, 'database.rows', { projectId, nodeId, ...input })
  const invariant = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return logInvariantProblems(h.value, trackedTables)
  }
  const places = await database('景點')
  const spots = await add(places, { 名稱: '清水寺', 日期: '2026-04-01' }, { 名稱: '嵐山' }, { 名稱: '錦市場' })
  const costs = await database('開銷')
  const made = await schema(costs, [{ op: 'add', name: '地點', type: 'relation', database: '景點' }])
  if (!made.ok) throw new Error(JSON.stringify(made.error))
  return {
    ...{ w, ann, agent, projectId, places, costs, spots, basis, act, must, database },
    ...{ write, add, schema, query, column, undo, rows, invariant },
  }
}

describe('a relation', () => {
  test('reads a very long cell at once, and finds the id at the end of a name', () => {
    const column = relation([{ id: 'row_1', name: '清水寺' }])
    expect(matchNames('清水寺  (row_1)', column).ids).toEqual(['row_1'])
    expect(matchNames('row_1', column).ids).toEqual(['row_1'])
    for (const blank of [' ', '\n', '(', '(row_1']) {
      const words = `a${blank.repeat(200_000)}b`
      expect(ms(() => matchNames(words, column))).toBeLessThan(1000)
    }
    const [missed] = matchNames('a'.repeat(200_000), column).missed
    expect(missed?.reason).toBe('none')
  })

  test('to a table where tens of thousands of rows have the same name is still quick to read', () => {
    const column = relation(Array.from({ length: 49_000 }, (_, i) => ({ id: `row_${i}`, name: '早餐' })))
    let found = 0
    expect(
      ms(() => {
        found = refsNamed(column, '早餐').length
      }),
    ).toBeLessThan(400)
    expect(found).toBe(49_000)
  })

  test('is written by name or by row id, and the other side shows it', async () => {
    const { places, costs, spots, write, query, column, invariant } = await setup()
    const r = await write(costs, {
      rows: [
        { cells: { 名稱: '門票', 地點: '清水寺' } },
        { cells: { 名稱: '午餐', 地點: ['嵐山', `${spots[2]}`] } },
        { cells: { 名稱: '計程車', 地點: '清水寺、嵐山' } },
        { cells: { 名稱: '沒寫' } },
      ],
    })
    expect(issues(r)).toBe('ok')
    expect(await column(costs, '地點')).toEqual([['清水寺'], ['嵐山', '錦市場'], ['清水寺', '嵐山'], []])
    expect(await column(places, '開銷・地點')).toEqual([['門票', '計程車'], ['午餐', '計程車'], ['午餐']])
    const { columns, rows } = await query(costs)
    expect(columns.at(-1)).toMatchObject({
      name: '地點',
      type: 'relation',
      database: { title: '景點', nodeId: places },
    })
    // What was read is written back as it is.
    const again = await write(costs, { rows: [{ rowId: rows[1]?.rowId, cells: rows[1]?.cells }] })
    expect(again.ok && (again.change?.total ?? 0)).toBe(0)
    expect(invariant()).toEqual([])
  })

  test('says which rows share a name, and that a name is not there', async () => {
    const { places, costs, add, write } = await setup()
    const [twin] = await add(places, { 名稱: '清水寺' })
    const many = issues(await write(costs, { rows: [{ cells: { 地點: '清水寺' } }] }))
    expect(many).toContain('有 2 列叫「清水寺」')
    expect(many).toContain(String(twin))
    expect(issues(await write(costs, { rows: [{ cells: { 地點: '金閣寺' } }] }))).toContain('沒有「金閣寺」這一列')
    expect(issues(await write(costs, { rows: [{ cells: { 地點: 3 } }] }))).toContain('是關聯欄')
    expect(issues(await write(costs, { rows: [{ cells: { 地點: `清水寺 (${twin})` } }] }))).toBe('ok')
  })

  test('a name is refused when the row it meant was renamed since the caller read it', async () => {
    const { places, costs, spots, basis, write } = await setup()
    const read = await basis()
    await write(places, { rows: [{ rowId: spots[0], cells: { 名稱: '音羽山清水寺' } }] })
    await write(places, { rows: [{ rowId: spots[1], cells: { 名稱: '清水寺' } }] })
    const byName = await write(costs, { basis: read, rows: [{ cells: { 地點: '清水寺' } }] })
    expect(byName.ok ? 'ok' : byName.error.code).toBe('conflict')
    expect((await write(costs, { basis: read, rows: [{ cells: { 地點: spots[0] } }] })).ok).toBe(true)
  })

  test('the other side cannot be written, and says where to write instead', async () => {
    const { places, costs, spots, write, schema } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '門票', 地點: '清水寺' } }] })
    const r = await write(places, { rows: [{ rowId: spots[1], cells: { '開銷・地點': ['門票'] } }] })
    expect(issues(r)).toContain('請改「開銷」的「地點」')
    expect((await schema(places, [{ op: 'delete', column: '開銷・地點' }])).ok).toBe(false)
  })

  test('goes with a deleted row and comes back with it, by undo or by restoring the database', async () => {
    const { ann, places, costs, spots, write, column, undo, must, query, invariant } = await setup()
    await write(costs, {
      rows: [{ cells: { 名稱: '票', 地點: ['清水寺', '嵐山'] } }, { cells: { 名稱: '茶', 地點: '嵐山' } }],
    })
    await write(places, { deletes: [spots[1]] })
    expect(await column(costs, '地點')).toEqual([['清水寺'], []])
    expect((await query(costs, { filter: [{ column: '地點', op: 'empty' }] })).total).toBe(1)
    expect((await undo()).ok).toBe(true)
    expect(await column(costs, '地點')).toEqual([['清水寺', '嵐山'], ['嵐山']])
    await must(ann.session, 'tree.delete_node', { nodeId: places })
    expect(await column(costs, '地點')).toEqual([[], []])
    expect((await query(costs)).columns.at(-1)?.database).toBe(null)
    expect(issues(await write(costs, { rows: [{ cells: { 地點: '嵐山' } }] }))).toContain('可能已刪除，或你沒有權限')
    await must(ann.session, 'tree.restore_node', { nodeId: places })
    expect(await column(costs, '地點')).toEqual([['清水寺', '嵐山'], ['嵐山']])
    expect(invariant()).toEqual([])
  })

  test('a link to a deleted row outlives an edit by someone who was not shown it', async () => {
    const { places, costs, spots, write, column, query } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺', '嵐山'] } }] })
    await write(places, { deletes: [spots[1]] })
    const { rows } = await query(costs)
    expect(issues(await write(costs, { rows: [{ rowId: rows[0]?.rowId, cells: { 地點: '錦市場' } }] }))).toBe('ok')
    expect(await column(costs, '地點')).toEqual([['錦市場']])
    const back = await write(places, { rows: [{ rowId: spots[1], create: true, cells: { 名稱: '嵐山' } }] })
    expect(issues(back)).toBe('ok')
    expect(await column(costs, '地點')).toEqual([['錦市場', '嵐山']])
  })

  test('the same rewind brings both sides back', async () => {
    const { w, ann, projectId, places, costs, write, column } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺'] } }] })
    const { id } = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
      projectId,
      name: '出發前',
    })
    await write(costs, { rows: [{ cells: { 名稱: '茶', 地點: ['嵐山'] } }] })
    await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: id })
    expect(await column(places, '開銷・地點')).toEqual([['票'], [], []])
  })

  test('may point at its own table, both ways', async () => {
    const { places, write, schema, column } = await setup()
    expect((await schema(places, [{ op: 'add', name: '附近', type: 'relation', database: places }])).ok).toBe(true)
    expect(issues(await write(places, { rows: [{ cells: { 名稱: '二年坂', 附近: '清水寺' } }] }))).toBe('ok')
    expect(await column(places, '附近')).toEqual([[], [], [], ['清水寺']])
    expect(await column(places, '景點・附近')).toEqual([['二年坂'], [], [], []])
  })

  test('two tables named by each other still have names', async () => {
    const { places, costs, write, schema, query } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺'] } }] })
    await schema(costs, [{ op: 'move', column: '地點', after: null }])
    await schema(places, [{ op: 'add', name: '付款', type: 'relation', database: '開銷', after: null }])
    expect((await query(places)).total).toBe(3)
    expect((await query(costs)).total).toBe(1)
  })

  test('a cell full together with what it still names and the writer is not shown is refused, not cut', async () => {
    const { places, costs, spots, add, write, must, query, ann } = await setup()
    const [gone = ''] = spots
    const [costId = ''] = await add(costs, { 名稱: '門票', 地點: [gone] })
    await must(ann.session, 'database.write_rows', { nodeId: places, deletes: [gone] })
    const names = Array.from({ length: limits.links }, (_, i) => ({ 名稱: `第 ${i} 站` }))
    const stops = await add(places, ...names)
    const put = (ids: string[]) => write(costs, { rows: [{ rowId: costId, cells: { 地點: ids } }] })
    expect(issues(await put(stops))).toContain('最多放')
    expect((await query(costs)).rows[0]?.cells.地點).toBeUndefined()
    expect((await put(stops.slice(1))).ok).toBe(true)
    expect((await query(costs)).rows[0]?.cells.地點).toHaveLength(limits.links - 1)
  })

  test('columns turn into relations by name and back into text, and what does not fit is counted', async () => {
    const { places, costs, write, schema, column, query } = await setup()
    await schema(costs, [{ op: 'add', name: '去處', type: 'text' }])
    await write(costs, { rows: [{ cells: { 去處: '清水寺、嵐山' } }, { cells: { 去處: '家裡' } }] })
    const op = { op: 'retype', column: '去處', type: 'relation', database: places }
    expect(issues(await schema(costs, [op]))).toContain('家裡')
    expect((await schema(costs, [op], { discard: true })).ok).toBe(true)
    expect(await column(costs, '去處')).toEqual([['清水寺', '嵐山'], []])
    expect((await schema(costs, [{ op: 'retype', column: '去處', type: 'text' }])).ok).toBe(true)
    expect((await query(costs)).rows[0]?.cells.去處).toBe('清水寺、嵐山')
    expect(issues(await schema(costs, [{ op: 'add', name: '甲', type: 'relation' }]))).toContain('要附上 table')
    expect(issues(await schema(costs, [{ op: 'add', name: '乙', type: 'relation', database: '沒有' }]))).toContain(
      '景點',
    )
  })

  test('changing the type counts a cell as lost when any of what it holds is not there to be named', async () => {
    const refs = [{ id: 'row_1', name: '清水寺' }]
    const column = relation(refs)
    const words: Column = { id: 'col_r', name: '地點', type: 'text', options: [] }
    expect(convertCell(['row_1'], column, words)).toEqual({ value: '清水寺', lost: false })
    expect(convertCell(['row_1', 'row_2'], column, words)).toEqual({ value: '清水寺', lost: true })
    expect(convertCell(['row_3'], relation([{ id: 'row_3', name: '' }]), words)).toEqual({ value: null, lost: true })
    const { places, costs, spots, write, schema, query } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺', '嵐山'] } }] })
    await write(places, { deletes: [spots[1]] })
    const op = { op: 'retype', column: '地點', type: 'text' }
    expect(issues(await schema(costs, [op]))).toContain('1 格')
    const done = await schema(costs, [op], { discard: true })
    expect(done.ok && done.value).toMatchObject({ effects: [{ filled: 1, lost: 1 }] })
    expect((await query(costs)).rows[0]?.cells.地點).toBe('清水寺')
  })

  test('seen from a row that hundreds link to names the first few and says how many there are', async () => {
    const { places, costs, write, query, rows } = await setup()
    const cells = Array.from({ length: 300 }, (_, i) => ({ cells: { 名稱: `第 ${i} 筆`, 地點: '清水寺' } }))
    await write(costs, { rows: cells })
    const { rows: seen, total } = await query(places, {
      filter: [{ column: '開銷・地點', op: 'contains', value: '第 299 筆' }],
    })
    expect(total).toBe(1)
    expect(seen[0]?.cells['開銷・地點']).toHaveLength(20)
    expect(seen[0]?.cells['開銷・地點']).toContainEqual(expect.stringMatching(/^第 0 筆 \(row_/))
    expect(seen[0]?.totals).toEqual({ '開銷・地點': 300 })
    expect((await query(places)).rows[1]?.totals).toBeUndefined()
    // The web shows people all of them.
    const now = (await rows(places)).links?.now
    expect(Object.values(now?.inverseCells ?? {}).flatMap((c) => Object.values(c))[0]).toHaveLength(300)
  })

  test('sorts and filters by the names it shows', async () => {
    const { costs, write, query } = await setup()
    await write(costs, {
      rows: [
        { cells: { 名稱: 'a', 地點: '錦市場' } },
        { cells: { 名稱: 'b' } },
        { cells: { 名稱: 'c', 地點: ['嵐山', '清水寺'] } },
      ],
    })
    const names = async (input: Record<string, unknown>) => (await query(costs, input)).rows.map((r) => r.cells.名稱)
    expect(await names({ filter: [{ column: '地點', op: 'contains', value: '清水' }] })).toEqual(['c'])
    expect(await names({ filter: [{ column: '地點', op: 'not_contains', value: '清水' }] })).toEqual(['a', 'b'])
    expect(await names({ sort: [{ column: '地點' }] })).toEqual(['c', 'a', 'b'])
  })
})

describe('a database the reader may not see', () => {
  test('says nothing through the relation, its errors, the other side, the history or a search', async () => {
    const { w, ann, agent, projectId, places, costs, spots, write, query, rows, act } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺'] } }] })
    await write(places, { rows: [{ rowId: spots[1], cells: { 名稱: '秘密基地' } }] }, ann.session)
    await write(costs, { rows: [{ cells: { 名稱: '茶', 地點: spots[1] } }] })
    w.hide(ann, projectId, places)
    const said = [
      await query(costs),
      await query(costs, { filter: [{ column: '地點', op: 'contains', value: '秘密' }] }),
      await rows(costs, {}, agent),
      await write(costs, { rows: [{ cells: { 地點: '秘密基地' } }] }),
      await write(costs, { rows: [{ cells: { 地點: spots[1] } }] }),
      await act(agent, 'database.change_schema', {
        nodeId: costs,
        ops: [{ op: 'retype', column: '地點', type: 'text' }],
      }),
      await act(agent, 'database.change_schema', {
        nodeId: costs,
        ops: [{ op: 'add', name: '丙', type: 'relation', database: places }],
      }),
      await act(agent, 'database.linkable', { nodeId: places }),
      await w.ok(agent, 'database.tables', { projectId }),
      await w.ok(agent, 'database.sql', { projectId, sql: 'SELECT * FROM "開銷"' }),
      await everyChange(w, agent, projectId),
      await w.ok(agent, 'search.query', { query: '秘密基地' }).catch(() => null),
    ]
    const all = JSON.stringify(said)
    for (const secret of ['秘密基地', '清水寺', '景點']) expect(all).not.toContain(secret)
    expect(await query(costs, { filter: [{ column: '地點', op: 'not_empty' }] })).toMatchObject({ total: 0 })
    // The same words as for one that is deleted.
    const hidden = issues(said[3] as Outcome<unknown>)
    await act(ann.session, 'tree.delete_node', { nodeId: places })
    expect(issues(await write(costs, { rows: [{ cells: { 地點: '秘密基地' } }] }, ann.session))).toBe(hidden)
  })

  test('goes by no id either, in a conflict or in the history', async () => {
    const { w, ann, agent, projectId, places, costs, spots, basis, database, write, add, schema, query, must } =
      await setup()
    const people = await database('旅伴')
    const [both] = await add(people, { 名稱: '兩人' })
    await schema(costs, [{ op: 'add', name: '分攤', type: 'relation', database: people }])
    const cells = { 名稱: '票', 地點: [spots[0], spots[1]], 分攤: both }
    const made = await write(costs, { rows: [{ cells }] })
    const rowId = made.ok && (made.value as { rows: { rowId: string }[] }).rows[0]?.rowId
    const filters = [{ column: '地點', op: 'contains', value: '清水寺' }]
    const relation = (await query(costs)).columns.find((c) => c.name === '地點')?.id
    await must(ann.session, 'database.change_view', {
      nodeId: costs,
      change: { op: 'set' },
      config: { filters: filters.map((f) => ({ ...f, column: relation })) },
    })
    w.hide(ann, projectId, places)
    const read = await basis()
    await write(costs, { rows: [{ rowId, cells: { 名稱: '門票' } }] }, ann.session)
    const refused = await write(costs, { basis: read, rows: [{ rowId, cells: { 名稱: '入場券' } }] })
    expect(issues(refused)).toBe('conflict')
    const reverted = await w.invoke(agent, 'history.undo', {
      ...{ projectId, changeId: made.ok && made.change?.changeId, reason: '收回' },
    })
    expect(issues(reverted)).toBe('undo_conflict')
    const changes = await everyChange(w, agent, projectId)
    for (const said of [JSON.stringify(refused), JSON.stringify(reverted), JSON.stringify(changes)]) {
      for (const secret of [...spots, places, '清水寺']) expect(said).not.toContain(String(secret))
      // What the agent may see is still told.
      expect(said).toContain('門票')
      expect(said).toContain(String(both))
    }
  })

  test('leaves no trace of itself in the views that name its columns', async () => {
    const { w, ann, agent, projectId, places, costs, rows, must } = await setup()
    const hidden = (await rows(places)).links?.now?.inverse.map((c) => c.id)
    expect(hidden?.[0]).toContain(costs)
    await must(ann.session, 'database.change_view', {
      nodeId: places,
      change: { op: 'set' },
      config: { hidden, widths: { [`${hidden}`]: 90 } },
    })
    w.hide(ann, projectId, costs)
    expect(JSON.stringify(await everyChange(w, agent, projectId))).not.toContain(costs)
    expect(JSON.stringify(await w.ok(ann.session, 'history.read_changes', { projectId }))).toContain(costs)
  })

  test('keeps its links when an agent writes over or empties what it can see of them', async () => {
    const { w, ann, agent, projectId, places, costs, spots, basis, write, rows } = await setup()
    const made = await write(costs, { rows: [{ cells: { 名稱: '票', 地點: [spots[0], spots[1]] } }] })
    const rowId = made.ok && (made.value as { rows: { rowId: string }[] }).rows[0]?.rowId
    await write(places, { deletes: [spots[1]] })
    const stored = async () => JSON.stringify((await rows(costs)).rows)
    for (const cell of [[], null, spots[2]]) {
      expect(issues(await write(costs, { rows: [{ rowId, cells: { 地點: cell } }] }))).toBe('ok')
      expect(await stored()).toContain(String(spots[1]))
      expect(await stored()).not.toContain(String(spots[0]))
    }
    w.hide(ann, projectId, places)
    const before = await stored()
    const exact = { projectId, nodeId: costs, basis: await basis(), rows: [{ rowId, cells: { 地點: null } }] }
    expect((await write(costs, { rows: exact.rows })).ok).toBe(false)
    expect((await write(costs, { rows: exact.rows, keepMissing: true })).ok).toBe(false)
    expect(issues(await w.invoke(agent, 'database.save_rows', { ...exact, reason: '清掉' }))).toBe('not_found')
    expect(await stored()).toBe(before)
  })

  test('is not shown from the other side either', async () => {
    const { w, ann, projectId, places, costs, write, query } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '生日禮物', 地點: ['清水寺'] } }] })
    w.hide(ann, projectId, costs)
    const seen = await query(places)
    expect(seen.columns.map((c) => c.name)).toEqual(['名稱', '日期', '類別'])
    expect(JSON.stringify(seen)).not.toContain('禮物')
    expect((await query(places, {}, ann.session)).columns.at(-1)?.name).toBe('開銷・地點')
  })
})

describe('what the web reads', () => {
  test('is told when the other database changed, and not otherwise', async () => {
    const { ann, places, costs, spots, write, rows, must } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺'] } }] })
    const first = await rows(costs)
    const links = first.links?.mark
    expect(Object.values(first.links?.now?.refs ?? {})).toEqual([[{ id: String(spots[0]), name: '清水寺' }]])
    expect((await rows(costs, { tableId: first.tableId, since: first.basis, links })).unchanged).toBe(true)
    await write(places, { rows: [{ rowId: spots[0], cells: { 名稱: '音羽山清水寺' } }] })
    const second = await rows(costs, { tableId: first.tableId, since: first.basis, links })
    expect(second.rows).toEqual([])
    expect(JSON.stringify(second.links?.now)).toContain('音羽山清水寺')
    await write(costs, { rows: [{ cells: { 名稱: '茶' } }] })
    const third = await rows(costs, { tableId: first.tableId, since: second.basis, links: second.links?.mark })
    expect(third.rows).toHaveLength(1)
    expect(third.links?.now).toBeUndefined()
    await must(ann.session, 'tree.delete_node', { nodeId: places })
    const fourth = await rows(costs, { tableId: first.tableId, since: third.basis, links: third.links?.mark })
    expect(fourth.links?.now?.to).toEqual({ [Object.keys(first.links?.now?.refs ?? {})[0] ?? '']: null })
  })

  test('finds rows to link to, with something to tell them apart', async () => {
    const { ann, w, projectId, places, add } = await setup()
    await add(places, { 名稱: '清水寺', 日期: '2026-05-01' })
    const find = (input: Record<string, unknown>) =>
      w.ok<{ total: number; rows: { id: string; name: string; hint: string }[] }>(ann.session, 'database.linkable', {
        ...{ projectId, nodeId: places, ...input },
      })
    const r = await find({ query: '清水' })
    expect(r.rows.map((x) => [x.name, x.hint])).toEqual([
      ['清水寺', '2026-04-01'],
      ['清水寺', '2026-05-01'],
    ])
    expect((await find({ named: ['嵐山', '沒有'] })).rows.map((x) => x.name)).toEqual(['嵐山'])
    expect((await find({ limit: 2 })).total).toBe(4)
  })

  test('may save a link to a row deleted a moment ago', async () => {
    const { ann, places, costs, spots, act, write, column } = await setup()
    await write(places, { deletes: [spots[0]] })
    const cells = { 名稱: '票', 地點: [spots[0], spots[1]] }
    expect((await write(costs, { rows: [{ cells }] }, ann.session)).ok).toBe(false)
    expect((await act(ann.session, 'database.save_rows', { nodeId: costs, rows: [{ cells }] })).ok).toBe(true)
    expect(await column(costs, '地點')).toEqual([['嵐山']])
    await write(places, { rows: [{ rowId: spots[0], create: true, cells: { 名稱: '清水寺' } }] }, ann.session)
    expect(await column(costs, '地點')).toEqual([['清水寺', '嵐山']])
  })
})

describe('files in cells', () => {
  test('are written by name, folder and name, or id, and a deleted one still shows', async () => {
    const { w, ann, projectId, costs, act, write, schema, query } = await setup()
    const ids = putFiles(
      w,
      ann,
      projectId,
      (i) =>
        [{ name: '收據.pdf', folder: '京都' }, { name: '收據.pdf', folder: '奈良' }, { name: '照片.jpg' }][i] ?? {
          name: '',
        },
      3,
    )
    await schema(costs, [{ op: 'add', name: '單據', type: 'file' }])
    expect(issues(await write(costs, { rows: [{ cells: { 單據: '收據.pdf' } }] }))).toContain(
      '有 2 個檔案叫「收據.pdf」',
    )
    expect(issues(await write(costs, { rows: [{ cells: { 單據: '沒有.pdf' } }] }))).toContain('檔案庫裡沒有')
    const r = await write(costs, { rows: [{ cells: { 名稱: '票', 單據: ['奈良/收據.pdf', '照片.jpg', ids[0]] } }] })
    expect(issues(r)).toBe('ok')
    const shown = async () => (await query(costs)).rows[0]?.cells.單據
    expect(await shown()).toEqual([`收據.pdf (${ids[1]})`, `照片.jpg (${ids[2]})`, `收據.pdf (${ids[0]})`])
    await act(ann.session, 'files.delete', { fileIds: [ids[2]] })
    expect(await shown()).toContain(`照片.jpg (${ids[2]})`)
    expect(issues(await write(costs, { rows: [{ cells: { 單據: '照片.jpg' } }] }))).toContain('檔案庫裡沒有')
    const web = await w.ok<Rows>(ann.session, 'database.rows', { projectId, nodeId: costs })
    const refs = Object.values(web.links?.now?.refs ?? {}).flat()
    expect(refs.find((x) => x.id === ids[2])?.file?.gone).toBe(true)
  })
})

describe('SQL', () => {
  test('joins two databases the way list_tables shows', async () => {
    const { w, agent, projectId, costs, write } = await setup()
    await write(costs, { rows: [{ cells: { 名稱: '票', 地點: ['清水寺', '嵐山'] } }, { cells: { 名稱: '茶' } }] })
    type Listed = { join: string; databases: { tables: { columns: { linksTo?: string }[] }[] }[] }
    const { join, databases } = await w.ok<Listed>(agent, 'database.tables', { projectId })
    const columns = databases.flatMap((d) => d.tables.flatMap((x) => x.columns))
    expect(columns.flatMap((c) => c.linksTo ?? [])).toEqual(['"景點"'])
    const sql = join.replace(/（.*$/, '').replace('a.*, b.*', 'a."名稱", b."名稱"')
    const r = await w.ok<{ rows: unknown[][] }>(agent, 'database.sql', { projectId, sql })
    expect(r.rows).toEqual([
      ['票', '清水寺'],
      ['票', '嵐山'],
    ])
  })
})

test('one page, or the rows asked for, say the same as when the whole table is read', async () => {
  const { w, ann, agent, places, costs, spots, add, write, query } = await setup()
  const names = Array.from({ length: 30 }, (_, i) => ({ 名稱: `第 ${i} 筆`, 地點: [spots[i % 2] ?? ''] }))
  const made = await add(costs, ...names)
  // Out of the order of their ids, and one of them gone.
  expect((await write(costs, { rows: [{ rowId: made[20], after: null }], deletes: [made[3]] })).ok).toBe(true)
  // Asking for a summary, or giving a condition, is what makes it read everything.
  const whole = async (node: NodeId, input: object, who: Session) => {
    const { summaries: _, ...rest } = (await query(
      node,
      { ...input, summaries: [{ column: '名稱', kind: 'count' }] },
      who,
    )) as Query & { summaries?: unknown }
    return rest
  }
  for (const who of [ann.session, agent]) {
    for (const node of [places, costs]) {
      for (const page of [
        {},
        { limit: 7 },
        { limit: 7, offset: 21 },
        { offset: 500 },
        { limit: 5, columns: ['名稱'] },
      ]) {
        expect(await query(node, page, who)).toEqual((await whole(node, page, who)) as Query)
      }
    }
    const rowIds = [made[9], made[20], made[3], spots[0], made[9]]
    const all = [{ column: '名稱', op: 'not_empty' }]
    const few = await query(costs, { rowIds }, who)
    expect(few.rows.map((r) => r.rowId)).toEqual([made[20] ?? '', made[9] ?? ''])
    expect(few).toEqual(await query(costs, { rowIds, filter: all }, who))
  }
  w.close()
})
