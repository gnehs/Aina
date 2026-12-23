import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { historyOf } from '../actions/kinds'
import type { Session } from '../core/actor'
import { restorableKinds } from '../core/kinds'
import { nodesTable } from '../core/nodes'
import { text } from '../core/text'
import { trackedTables } from '../registry'
import { openDb } from '../store/sqlite'
import { logInvariantProblems } from '../testing/invariant'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Node = { id: string; parentId: string | null; kind: string; title: string }
type Tree = { basis: number; tree: Node[] }
type Change = { id: string; action: string; actor: { name?: string }; detail: unknown; rows: unknown[] }
type Loaded = {
  workbook: { sheets: Record<string, { cellData: Record<string, Record<string, { v?: unknown; f?: string }>> }> }
}
type Table = {
  basis: number
  columns: { name: string }[]
  rows?: { id: string; cells: Record<string, unknown> }[]
}
type Tables = { tables: { id: string; name: string }[] }
const notFound = { ok: false, error: { code: 'not_found', message: '找不到' } } as const

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
  const tree = () => w.ok<Tree>(ann.session, 'projects.get', { projectId })
  const basis = async () => (await tree()).basis
  const act = async (action: string, input: Record<string, unknown>, who: Session = ann.session) =>
    w.invoke(who, action, { projectId, basis: await basis(), ...input })
  const must = async <T>(action: string, input: Record<string, unknown>, who?: Session): Promise<T> => {
    const r = await act(action, input, who)
    if (!r.ok) throw new Error(`${action}: ${JSON.stringify(r.error)}`)
    return r.value as T
  }
  const create = async (kind: string, title: string, parentId: string | null = null) =>
    (await must<{ id: string }>('tree.create_node', { parentId, kind, title })).id
  const point = async (name = '出發前') =>
    (await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId, name })).id

  const write = (nodeId: string, markdown: string) =>
    must('doc.insert_blocks', { nodeId, afterBlockId: null, markdown })
  const doc = async (nodeId: string) =>
    (await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId, nodeId })).markdown.trim()
  const type = (nodeId: string, range: string, value: unknown) =>
    must('sheet.edit_range', { nodeId, tab: '工作表1', range, values: [[value]] })
  const cells = async (nodeId: string) => {
    const { workbook } = await w.ok<Loaded>(ann.session, 'sheet.load', { projectId, nodeId })
    return workbook.sheets.sheet1?.cellData ?? {}
  }
  const table = (nodeId: string, input = {}) =>
    w.ok<Table>(ann.session, 'database.rows', { projectId, nodeId, ...input })
  const add = async (nodeId: string, values: Record<string, unknown>) =>
    (await must<{ rows: { rowId: string }[] }>('database.write_rows', { nodeId, rows: [{ cells: values }] })).rows[0]
      ?.rowId as string

  const restore = (pointId: string, nodeId: string, input: Record<string, unknown> = {}, who?: Session) =>
    act('timemachine.restore_node', { pointId, nodeId, ...input }, who)
  const lookAt = (pointId: string, nodeId: string, who: Session = ann.session) =>
    w.invoke(who, 'timemachine.node_at', { projectId, pointId, nodeId })
  const readAt = (pointId: string, action: string, input: Record<string, unknown>, who: Session = ann.session) =>
    w.invoke(who, 'timemachine.read_at', { projectId, pointId, action, input })
  const newest = async () =>
    (await w.ok<{ changes: Change[] }>(ann.session, 'history.list_changes', { projectId })).changes[0] as Change
  const undo = async () => w.invoke(ann.session, 'history.undo', { projectId, changeId: (await newest()).id })
  const invariant = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return logInvariantProblems(h.value, trackedTables)
  }
  return {
    ...{ w, ann, bob, projectId, tree, basis, act, must, create, point, write, doc, type, cells, table, add },
    ...{ restore, lookAt, readAt, newest, undo, invariant },
  }
}

describe('each kind goes back as a whole, as one change that can be undone', () => {
  test('a document', async () => {
    const h = await setup()
    const [plan, other] = [await h.create('doc', '行程'), await h.create('doc', '別的')]
    await h.write(plan, '第一天去嵐山。')
    await h.write(other, '別的')
    const p = await h.point()
    const [block] = (
      await h.w.ok<{ blocks: { id: string }[] }>(h.ann.session, 'doc.read', { projectId: h.projectId, nodeId: plan })
    ).blocks
    await h.must('doc.delete_blocks', { nodeId: plan, blockIds: [block?.id] })
    await h.write(plan, '改去奈良。\n\n再去大阪。')
    await h.write(other, '後來寫的')
    const now = await h.doc(plan)

    expect(await h.readAt(p, 'doc.blocks', { nodeId: plan })).toMatchObject({
      ok: true,
      value: { value: { blocks: [{ content: expect.stringContaining('第一天去嵐山。') }] } },
    })
    expect(await h.doc(plan)).toBe(now)

    expect(await h.restore(p, plan)).toMatchObject({ ok: true, value: { nodeId: plan, title: '行程', placed: 'kept' } })
    expect(await h.doc(plan)).toBe('第一天去嵐山。')
    expect(await h.doc(other)).toContain('後來寫的')
    expect(h.invariant()).toEqual([])

    expect(await h.undo()).toMatchObject({ ok: true })
    expect(await h.doc(plan)).toBe(now)
    expect(h.invariant()).toEqual([])
    h.w.close()
  })

  test('a sheet, whose formulas are worked out again', async () => {
    const h = await setup()
    const plan = await h.create('sheet', '預算')
    await h.type(plan, 'A1', 100)
    await h.type(plan, 'A2', '=A1*2')
    const p = await h.point()
    await h.type(plan, 'A1', 500)
    await h.must('sheet.edit_structure', {
      nodeId: plan,
      tab: '工作表1',
      op: 'insert',
      at: '1',
      count: 2,
    })
    await h.type(plan, 'A1', '標題')
    const moved = await h.cells(plan)

    expect(await h.restore(p, plan)).toMatchObject({ ok: true })
    expect(await h.cells(plan)).toMatchObject({ 0: { 0: { v: 100 } }, 1: { 0: { f: '=A1*2' } } })
    const read = await h.w.ok<{ rows: unknown }>(h.ann.session, 'sheet.read', {
      ...{ projectId: h.projectId, nodeId: plan, tab: '工作表1', range: 'A2' },
    })
    expect(JSON.stringify(read)).toContain('200')
    expect(h.invariant()).toEqual([])

    expect(await h.undo()).toMatchObject({ ok: true })
    expect(await h.cells(plan)).toEqual(moved)
    expect(h.invariant()).toEqual([])
    h.w.close()
  })

  test('a database, columns that were added, removed and renamed since included', async () => {
    const h = await setup()
    const places = await h.create('database', '景點')
    const temple = await h.add(places, { 名稱: '清水寺', 日期: '2026-04-01' })
    const p = await h.point()
    await h.must('database.change_schema', {
      nodeId: places,
      ops: [
        { op: 'add', name: '門票', type: 'number' },
        { op: 'rename', column: '名稱', name: '地點' },
        { op: 'delete', column: '日期' },
      ],
      discard: true,
    })
    await h.must('database.write_rows', {
      nodeId: places,
      rows: [{ rowId: temple, cells: { 地點: '金閣寺', 門票: 400 } }],
    })
    await h.add(places, { 地點: '嵐山' })
    const changed = await h.table(places)

    expect(await h.restore(p, places)).toMatchObject({ ok: true })
    const back = await h.table(places)
    expect(back.columns.map((c) => c.name)).toEqual(expect.arrayContaining(['名稱', '日期']))
    expect(back.columns.map((c) => c.name)).not.toContain('門票')
    expect(back.rows).toMatchObject([{ id: temple, cells: { col_name: '清水寺', col_date: '2026-04-01' } }])
    expect(h.invariant()).toEqual([])

    expect(await h.undo()).toMatchObject({ ok: true })
    const again = await h.table(places)
    expect(again.columns).toEqual(changed.columns)
    expect(again.rows?.map((r) => r.cells)).toEqual(changed.rows?.map((r) => r.cells))
    h.w.close()
  })

  test('a database of several tables: one deleted, renamed or added since, and the links between them', async () => {
    const h = await setup()
    const nodeId = await h.create('database', '旅行')
    const change = (...ops: object[]) => h.must<{ changed: string[] }>('database.change_tables', { nodeId, ops })
    const names = async () =>
      (await h.w.ok<Tables>(h.ann.session, 'database.table_names', { projectId: h.projectId, nodeId })).tables
    const fill = async (table: string, cells: object) =>
      (await h.must<{ rows: { rowId: string }[] }>('database.write_rows', { nodeId, table, rows: [{ cells }] })).rows[0]
        ?.rowId
    await change({ op: 'rename', table: '資料表 1', name: '景點' }, { op: 'add', name: '開銷' })
    const [spots, costs] = (await names()).map((t) => t.id)
    await h.must('database.change_schema', {
      nodeId,
      table: '開銷',
      ops: [{ op: 'add', name: '地點', type: 'relation', table: '景點' }],
    })
    const temple = await fill('景點', { 名稱: '清水寺' })
    await fill('開銷', { 名稱: '門票', 地點: [temple] })
    const was = { names: await names(), costs: await h.table(nodeId, { tableId: costs }) }
    const p = await h.point()

    await change({ op: 'delete', table: '開銷' }, { op: 'rename', table: '景點', name: '地方' })
    await change({ op: 'add', name: '開銷' }, { op: 'add', name: '行李' })
    await fill('行李', { 名稱: '雨傘' })
    const changed = await names()

    const past = await h.readAt(p, 'database.table_names', { nodeId })
    expect(past).toMatchObject({ ok: true, value: { value: { tables: was.names } } })
    const then = await h.readAt(p, 'database.rows', { nodeId, tableId: costs })
    expect(then).toMatchObject({
      ok: true,
      value: { value: { tableId: costs, rows: was.costs.rows?.map(({ cells }) => ({ cells })) } },
    })

    expect(await h.restore(p, nodeId)).toMatchObject({ ok: true })
    expect(await names()).toEqual(was.names)
    const back = await h.table(nodeId, { tableId: costs })
    expect(back.columns).toEqual(was.costs.columns)
    expect(back.rows?.map((r) => r.cells)).toEqual(was.costs.rows?.map((r) => r.cells))
    expect((await h.table(nodeId, { tableId: spots })).rows).toMatchObject([{ id: temple }])
    expect(h.invariant()).toEqual([])

    expect(await h.undo()).toMatchObject({ ok: true })
    expect(await names()).toEqual(changed)
    const packing = changed.find((t) => t.name === '行李')?.id
    const [umbrella] = (await h.table(nodeId, { tableId: packing })).rows ?? []
    expect(Object.values(umbrella?.cells ?? {})).toEqual(['雨傘'])
    h.w.close()
  })
})

test('the log says who put back what from when, and still does after the restore point is deleted', async () => {
  const h = await setup()
  const plan = await h.create('doc', '行程')
  await h.write(plan, '第一天')
  const p = await h.point('改版前')
  await h.write(plan, '第零天')
  await h.w.ok(h.bob.session, 'timemachine.restore_node', {
    ...{ projectId: h.projectId, basis: await h.basis(), pointId: p, nodeId: plan },
  })
  await h.w.ok(h.ann.session, 'timemachine.delete_restore_point', { projectId: h.projectId, pointId: p })
  expect(await h.newest()).toMatchObject({
    action: 'timemachine.restore_node',
    actor: { name: '阿寶' },
    detail: { change: 'restored', from: p, at: expect.any(String), name: '改版前', title: '行程' },
  })
  h.w.close()
})

test('whoever has it open gets the restored content with the next read', async () => {
  const h = await setup()
  const plan = await h.create('doc', '行程')
  await h.write(plan, '第一天')
  const p = await h.point()
  await h.write(plan, '第零天')
  const read = (since?: number) =>
    h.w.ok<{ basis: number; ids: string[]; unchanged: boolean }>(h.bob.session, 'doc.blocks', {
      ...{ projectId: h.projectId, nodeId: plan, ...(since === undefined ? {} : { since }) },
    })
  const open = await read()
  expect(open.ids).toHaveLength(2)
  await h.restore(p, plan)
  expect(await read(open.basis)).toMatchObject({ unchanged: false, ids: [open.ids[1]] })
  h.w.close()
})

test('a change made after someone looked sends them back to look again, and nothing is overwritten', async () => {
  const h = await setup()
  const plan = await h.create('doc', '行程')
  await h.write(plan, '第一天')
  const p = await h.point()
  await h.write(plan, '第二版')
  const seen = await h.lookAt(p, plan)
  const { basis } = (seen.ok ? seen.value : {}) as { basis: number }
  await h.write(plan, '阿寶剛寫的')
  expect(await h.restore(p, plan, { basis })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  expect(await h.doc(plan)).toContain('阿寶剛寫的')
  h.w.close()
})

test('a change elsewhere in the project does not get in the way', async () => {
  const h = await setup()
  const [plan, other] = [await h.create('doc', '行程'), await h.create('doc', '別的')]
  await h.write(plan, '第一天')
  const p = await h.point()
  await h.write(plan, '第二版')
  const basis = await h.basis()
  await h.write(other, '別的')
  expect(await h.restore(p, plan, { basis })).toMatchObject({ ok: true })
  h.w.close()
})

test('content that is what it was writes nothing, and trying it out changes nothing', async () => {
  const h = await setup()
  const plan = await h.create('doc', '行程')
  await h.write(plan, '第一天')
  const p = await h.point()
  const before = await h.basis()
  const same = await h.restore(p, plan)
  expect(same.ok && same.change).toBeUndefined()
  expect(await h.basis()).toBe(before)

  await h.write(plan, '第零天')
  const dry = await h.restore(p, plan, { dry_run: true })
  expect(dry.ok && dry.change).toMatchObject({ dryRun: true, total: 1 })
  expect(await h.doc(plan)).toContain('第零天')
  h.w.close()
})

describe('where it ends up', () => {
  test('one still in the tree keeps the name and the place it has now', async () => {
    const h = await setup()
    const trip = await h.create('doc', '旅行')
    const plan = await h.create('doc', '行程', trip)
    await h.write(plan, '第一天')
    const p = await h.point()
    await h.must('tree.rename_node', { nodeId: plan, title: '京都行程' })
    await h.must('tree.move_node', { nodeId: plan, parentId: null, afterId: null })
    await h.write(plan, '第零天')
    expect(await h.restore(p, plan)).toMatchObject({ ok: true, value: { placed: 'kept', title: '京都行程' } })
    expect((await h.tree()).tree[0]).toMatchObject({ id: plan, parentId: null, title: '京都行程' })
    expect(await h.doc(plan)).toBe('第一天')
    h.w.close()
  })

  test('one in the trash goes back where it was, with what was under it, and undo deletes it again', async () => {
    const h = await setup()
    const trip = await h.create('doc', '旅行')
    const plan = await h.create('doc', '行程', trip)
    const day = await h.create('doc', '第一天', plan)
    await h.create('doc', '清單', trip)
    await h.write(plan, '去嵐山')
    const p = await h.point()
    await h.write(plan, '刪掉前改過')
    const whole = (await h.tree()).tree
    await h.must('tree.delete_node', { nodeId: plan })
    expect(await h.restore(p, plan)).toMatchObject({ ok: true, value: { placed: 'back' } })
    const places = (nodes: Node[]) => nodes.map(({ id, parentId, title }) => ({ id, parentId, title }))
    expect(places((await h.tree()).tree)).toEqual(places(whole))
    expect(await h.doc(plan)).toBe('去嵐山')
    expect(h.invariant()).toEqual([])

    expect(await h.undo()).toMatchObject({ ok: true })
    expect((await h.tree()).tree.map((n) => n.id)).not.toContain(plan)
    expect((await h.tree()).tree.map((n) => n.id)).not.toContain(day)
    h.w.close()
  })

  test('when what it was under is gone too, it goes to the end of the top level', async () => {
    const h = await setup()
    const trip = await h.create('doc', '旅行')
    const plan = await h.create('sheet', '預算', trip)
    await h.type(plan, 'A1', 100)
    await h.create('doc', '最後一個')
    const p = await h.point()
    await h.must('tree.delete_node', { nodeId: trip })
    expect(await h.restore(p, plan)).toMatchObject({ ok: true, value: { placed: 'top' } })
    expect((await h.tree()).tree.map((n) => [n.title, n.parentId])).toEqual([
      ['最後一個', null],
      ['預算', null],
    ])
    expect(await h.cells(plan)).toMatchObject({ 0: { 0: { v: 100 } } })
    h.w.close()
  })

  test('one the project no longer knows, because it was rewound to before it, comes back with its old name', async () => {
    const h = await setup()
    const early = await h.point('一開始')
    const plan = await h.create('database', '景點')
    const row = await h.add(plan, { 名稱: '清水寺' })
    const p = await h.point('有景點')
    await h.w.ok(h.ann.session, 'timemachine.rewind', { projectId: h.projectId, pointId: early })
    expect((await h.tree()).tree).toEqual([])

    expect(await h.lookAt(p, plan)).toMatchObject({ ok: true, value: { here: false, title: '景點' } })
    expect(await h.restore(p, plan)).toMatchObject({ ok: true, value: { placed: 'back', title: '景點' } })
    expect((await h.table(plan)).rows).toMatchObject([{ id: row, cells: { col_name: '清水寺' } }])
    expect(h.invariant()).toEqual([])
    h.w.close()
  })

  test('one that agents were kept out of by what it was under is not shown to them at the top level', async () => {
    const h = await setup()
    const secret = await h.create('doc', '薪資')
    const pay = await h.create('doc', '薪資表', secret)
    await h.write(pay, '每月三萬')
    h.w.hide(h.ann, h.projectId, secret)
    const p = await h.point()
    await h.must('tree.delete_node', { nodeId: secret })
    expect(await h.restore(p, pay)).toMatchObject({ ok: true, value: { placed: 'top' } })
    const agent = h.w.agentSession(h.w.agent(h.ann, 'Rakazo', { grants: [{ project: h.projectId, role: 'use' }] }))
    expect((await h.w.ok<Tree>(agent, 'projects.get', { projectId: h.projectId })).tree).toEqual([])
    expect((await h.tree()).tree.map((n) => n.title)).toEqual(['薪資表'])
    h.w.close()
  })
})

test('links to rows that are gone are kept and unseen, and are there again once the row is', async () => {
  const h = await setup()
  const places = await h.create('database', '景點')
  const temple = await h.add(places, { 名稱: '清水寺' })
  const costs = await h.create('database', '開銷')
  await h.must('database.change_schema', {
    nodeId: costs,
    ops: [{ op: 'add', name: '地點', type: 'relation', database: '景點' }],
  })
  await h.add(costs, { 名稱: '門票', 地點: temple })
  const linked = async () => {
    const q = await h.w.ok<{ rows: { cells: Record<string, unknown> }[] }>(h.ann.session, 'database.query', {
      ...{ projectId: h.projectId, nodeId: costs },
    })
    return q.rows.map((r) => r.cells.地點 ?? [])
  }
  const [there] = await linked()
  const p = await h.point()
  await h.must('database.write_rows', { nodeId: costs, rows: [{ cells: { 名稱: '午餐' } }] })
  await h.must('tree.delete_node', { nodeId: places })

  expect(await h.restore(p, costs)).toMatchObject({ ok: true })
  expect(JSON.stringify(await linked())).not.toContain('清水寺')
  expect(await h.restore(p, places)).toMatchObject({ ok: true, value: { placed: 'back' } })
  expect(await linked()).toEqual([there ?? []])
  h.w.close()
})

test('an id a sheet used in the restore point is not given out again', async () => {
  const h = await setup()
  const early = await h.point('一開始')
  const plan = await h.create('sheet', '預算')
  await h.must('sheet.edit_structure', {
    nodeId: plan,
    tab: '工作表1',
    op: 'insert',
    at: '1',
    count: 3,
  })
  await h.type(plan, 'A1', '第一列')
  const p = await h.point('有預算')
  await h.w.ok(h.ann.session, 'timemachine.rewind', { projectId: h.projectId, pointId: early })
  await h.restore(p, plan)
  await h.must('sheet.edit_structure', {
    nodeId: plan,
    tab: '工作表1',
    op: 'insert',
    at: '1',
    count: 1,
  })
  expect(await h.cells(plan)).toEqual({ 1: { 0: expect.objectContaining({ v: '第一列' }) } })
  h.w.close()
})

test('a restore point made by an older version is migrated before it is read or put back', async () => {
  const h = await setup()
  const plan = await h.create('sheet', '預算')
  const file = join(h.w.dir, 'projects', h.projectId, 'data.db')
  const old = openDb(file)
  for (const t of ['tabs', 'layout', 'ids']) old.run(`DELETE FROM _aina_sheet_${t}`)
  old.run("DELETE FROM _aina_migrations WHERE set_name = 'project.sheet' AND version = 4")
  old.close()
  const p = await h.point('舊版')
  h.w.reopen()
  const fresh = await h.cells(plan)
  await h.type(plan, 'A1', '新版寫的')

  expect(await h.readAt(p, 'sheet.load', { nodeId: plan })).toMatchObject({
    ok: true,
    value: { value: { workbook: { sheets: { sheet1: { cellData: fresh } } } } },
  })
  expect(await h.restore(p, plan)).toMatchObject({ ok: true })
  expect(await h.cells(plan)).toEqual(fresh)
  await h.type(plan, 'A1', '還能寫')
  expect(await h.cells(plan)).toMatchObject({ 0: { 0: { v: '還能寫' } } })
  h.w.close()
})

describe('what cannot be looked at or put back', () => {
  test('a node that was not there yet, was in the trash then, or never was: all answer the same', async () => {
    const h = await setup()
    const trashed = await h.create('doc', '已經刪掉')
    await h.must('tree.delete_node', { nodeId: trashed })
    const p = await h.point()
    const later = await h.create('doc', '之後才有')
    for (const nodeId of [trashed, later, h.w.unknownNodeId()]) {
      expect(await h.lookAt(p, nodeId)).toEqual(notFound)
      expect(await h.readAt(p, 'doc.blocks', { nodeId })).toEqual(notFound)
      expect(await h.restore(p, nodeId)).toEqual(notFound)
    }
    h.w.close()
  })

  test('a kind that keeps its own versions, or holds nothing', async () => {
    const h = await setup()
    const app = await h.create('app', '記帳')
    const p = await h.point()
    const refused = { ok: false, error: { code: 'not_allowed', message: text.rules.notRestorable } }
    expect(await h.lookAt(p, app)).toMatchObject(refused)
    expect(await h.restore(p, app)).toMatchObject(refused)
    h.w.close()
  })

  test('only what a screen reads can be read from a restore point, with the input it takes', async () => {
    const h = await setup()
    const plan = await h.create('doc', '行程')
    const p = await h.point()
    for (const action of ['projects.get', 'history.list_changes', 'doc.put_blocks', 'nope', 'toString']) {
      expect(await h.readAt(p, action, { nodeId: plan })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
    for (const input of [{}, { nodeId: plan, extra: 1 }, { nodeId: '../x' }]) {
      expect(await h.readAt(p, 'doc.blocks', input)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
    const elsewhere = await h.w.createProject(h.bob)
    const sneaky = await h.readAt(p, 'doc.blocks', { nodeId: plan, projectId: elsewhere })
    expect(sneaky).toMatchObject({ ok: true })
    h.w.close()
  })

  test('a restore point that is damaged or deleted', async () => {
    const h = await setup()
    const plan = await h.create('doc', '行程')
    await h.write(plan, '第一天')
    const [bad, gone] = [await h.point('壞的'), await h.point('刪掉的')]
    await h.w.ok(h.ann.session, 'timemachine.delete_restore_point', { projectId: h.projectId, pointId: gone })
    const points = openDb(join(h.w.dir, 'projects', h.projectId, 'snapshots', 'points.db'))
    points.run('UPDATE chunk SET data = zeroblob(length(data)) WHERE id = (SELECT max(id) FROM chunk)')
    points.close()
    await h.write(plan, '第零天')
    const now = await h.doc(plan)
    expect(await h.restore(bad, plan)).toMatchObject({
      ok: false,
      error: { code: 'not_allowed', message: text.rules.restorePointDamaged },
    })
    expect(await h.restore(gone, plan)).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await h.doc(plan)).toBe(now)
    h.w.close()
  })
})

describe('who may', () => {
  test('only people who may use the project: not a viewer, not an agent', async () => {
    const h = await setup()
    const plan = await h.create('doc', '行程')
    await h.write(plan, '每月三萬')
    const p = await h.point()
    const viewer = h.w.user('訪客')
    h.w.grant(viewer, h.projectId, 'view', h.ann)
    expect(await h.lookAt(p, plan, viewer.session)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await h.readAt(p, 'doc.blocks', { nodeId: plan }, viewer.session)).toMatchObject({
      ...{ ok: false, error: { code: 'forbidden' } },
    })
    expect(await h.restore(p, plan, {}, viewer.session)).toMatchObject({ ok: false, error: { code: 'forbidden' } })

    const agent = h.w.agentSession(h.w.agent(h.ann, 'Rakazo', { grants: [{ project: h.projectId, role: 'develop' }] }))
    for (const [action, input] of [
      ['timemachine.node_at', { nodeId: plan }],
      ['timemachine.read_at', { action: 'doc.blocks', input: { nodeId: plan } }],
      ['timemachine.restore_node', { nodeId: plan, basis: await h.basis() }],
    ] as const) {
      const sent = { projectId: h.projectId, pointId: p, reason: '試試看', ...input }
      expect(await h.w.invoke(agent, action, sent)).toEqual(notFound)
    }
    h.w.close()
  })

  test('renamed since: it says both names, and goes back under the one it has now, from the trash as well', async () => {
    const h = await setup()
    const draft = await h.create('doc', '草稿')
    const p = await h.point()
    await h.act('tree.rename_node', { nodeId: draft, title: '定稿' })
    const names = { ok: true, value: { title: '草稿', titleNow: '定稿' } }
    expect(await h.lookAt(p, draft)).toMatchObject(names)
    expect(await h.restore(p, draft)).toMatchObject({ ok: true, value: { placed: 'kept', title: '定稿' } })
    await h.act('tree.delete_node', { nodeId: draft })
    expect(await h.lookAt(p, draft)).toMatchObject({ ...names, value: { ...names.value, here: false } })
    expect(await h.restore(p, draft)).toMatchObject({ ok: true, value: { placed: 'back', title: '定稿' } })
    h.w.close()
  })

  test('an archived project can be looked at, not put back', async () => {
    const h = await setup()
    const plan = await h.create('doc', '行程')
    const p = await h.point()
    await h.w.ok(h.ann.session, 'projects.retire', { projectId: h.projectId })
    expect(await h.lookAt(p, plan)).toMatchObject({ ok: true })
    expect(await h.restore(p, plan)).toMatchObject({ ok: false, error: { code: 'read_only' } })
    h.w.close()
  })

  test('someone taken off the project while the restore point is being taken out gets nothing of it', async () => {
    const h = await setup()
    const plan = await h.create('doc', '行程')
    await h.write(plan, '第一天')
    const p = await h.point()
    await h.write(plan, '第零天')
    const basis = await h.basis()
    const input = { projectId: h.projectId, pointId: p, nodeId: plan }
    const asked = [
      h.w.invoke(h.bob.session, 'timemachine.node_at', input),
      h.w.invoke(h.bob.session, 'timemachine.restore_node', { ...input, basis }),
    ]
    h.w.aina.aina.deleteGrant({ user: h.bob.id }, h.projectId)
    expect(await Promise.all(asked)).toEqual([notFound, notFound])
    expect(await h.doc(plan)).toContain('第零天')
    h.w.close()
  })
})

test('taking a big restore point out lets others in, and several at once do not mix', async () => {
  const h = await setup()
  const plans = [await h.create('doc', '一'), await h.create('doc', '二')]
  const filler = Array.from({ length: 1500 }, () => crypto.randomUUID()).join('\n\n')
  for (const plan of plans) await h.write(plan, filler)
  const p = await h.point()
  let turns = 0
  const timer = setInterval(() => turns++, 0)
  const seen = await Promise.all(plans.map((plan) => h.lookAt(p, plan)))
  clearInterval(timer)
  expect(seen).toMatchObject([{ value: { title: '一' } }, { value: { title: '二' } }])
  expect(turns).toBeGreaterThan(0)
  h.w.close()
})

test('every tracked table that keeps its rows under a node goes back with one of the kinds', () => {
  /** An app's own versions: its repo, what it had live and where its files are (decision 35, not done). */
  const apps = ['_aina_apps', '_aina_app_folders']
  const underNode = trackedTables.filter((t) => t.columns.includes('node_id') && t.name !== nodesTable.name)
  const claimed = new Set(restorableKinds.flatMap((k) => historyOf(k)?.tables.map((t) => t.name) ?? []))
  expect(
    underNode
      .map((t) => t.name)
      .filter((name) => !claimed.has(name))
      .sort(),
  ).toEqual(apps.sort())
})
