import { afterEach, describe, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { trackedTables } from '../../registry'
import { putFiles } from '../../testing/files'
import { logInvariantProblems } from '../../testing/invariant'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import type { Links } from './model'

afterEach(cleanupTempDirs)

type Query = {
  columns: { id: string; name: string; type: string; database?: { nodeId: string; title: string } | null }[]
  total: number
  rows: { rowId: string; cells: Record<string, unknown> }[]
}
type Rows = { basis: number; unchanged: boolean; rows?: { id: string }[]; links?: { mark: string; now?: Links } }

const issues = (r: Outcome<unknown>) =>
  !r.ok && r.error.code === 'invalid' ? r.error.issues.map((i) => i.message).join('\n') : r.ok ? 'ok' : r.error.code

/** 景點 with three places and 開銷 with a relation to it. */
async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'use' }] }))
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
    const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.list_changes', { projectId })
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
    expect(issues(await schema(costs, [{ op: 'add', name: '甲', type: 'relation' }]))).toContain('要附上 database')
    expect(issues(await schema(costs, [{ op: 'add', name: '乙', type: 'relation', database: '沒有' }]))).toContain(
      '景點',
    )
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
      await w.ok(agent, 'history.list_changes', { projectId }),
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
    expect((await rows(costs, { since: first.basis, links })).unchanged).toBe(true)
    await write(places, { rows: [{ rowId: spots[0], cells: { 名稱: '音羽山清水寺' } }] })
    const second = await rows(costs, { since: first.basis, links })
    expect(second.rows).toEqual([])
    expect(JSON.stringify(second.links?.now)).toContain('音羽山清水寺')
    await write(costs, { rows: [{ cells: { 名稱: '茶' } }] })
    const third = await rows(costs, { since: second.basis, links: second.links?.mark })
    expect(third.rows).toHaveLength(1)
    expect(third.links?.now).toBeUndefined()
    await must(ann.session, 'tree.delete_node', { nodeId: places })
    const fourth = await rows(costs, { since: third.basis, links: third.links?.mark })
    expect(fourth.links?.now?.databases).toEqual({ [Object.keys(first.links?.now?.refs ?? {})[0] ?? '']: null })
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
    const { ann, places, costs, spots, write, column } = await setup()
    await write(places, { deletes: [spots[0]] })
    const cells = { 名稱: '票', 地點: [spots[0], spots[1]] }
    expect((await write(costs, { rows: [{ cells }] }, ann.session)).ok).toBe(false)
    expect((await write(costs, { rows: [{ cells }], keepMissing: true }, ann.session)).ok).toBe(true)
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
    const { join, tables } = await w.ok<{ join: string; tables: { columns: { linksTo?: string }[] }[] }>(
      agent,
      'database.tables',
      { projectId },
    )
    expect(tables.flatMap((x) => x.columns.flatMap((c) => c.linksTo ?? []))).toEqual(['景點'])
    const sql = join.replace(/（.*$/, '').replace('a.*, b.*', 'a."名稱", b."名稱"')
    const r = await w.ok<{ rows: unknown[][] }>(agent, 'database.sql', { projectId, sql })
    expect(r.rows).toEqual([
      ['票', '清水寺'],
      ['票', '嵐山'],
    ])
  })
})
