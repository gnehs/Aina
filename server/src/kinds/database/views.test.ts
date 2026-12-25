import { afterEach, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import type { View, ViewConfig, ViewType } from './model'

afterEach(cleanupTempDirs)

const issues = (r: Outcome<unknown>) =>
  !r.ok && r.error.code === 'invalid' ? r.error.issues.map((i) => i.message).join('\n') : r.ok ? 'ok' : r.error.code

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const act = async (action: string, input: Record<string, unknown>, who: Session = ann.session) =>
    w.invoke(who, action, { projectId, basis: await basis(), ...input })
  const must = async <T>(action: string, input: Record<string, unknown>) => {
    const r = await act(action, input)
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return r.value as T
  }
  const { id: nodeId } = await must<{ id: NodeId }>('tree.create_node', {
    parentId: null,
    kind: 'database',
    title: '景點',
  })
  const views = async () => (await w.ok<{ views: View[] }>(ann.session, 'database.rows', { projectId, nodeId })).views
  const names = async () => (await views()).map((v) => v.name)
  const change = (c: Record<string, unknown>) => act('database.change_view', { nodeId, change: c })
  const add = async (name: string, type: ViewType) =>
    (await must<{ viewId: string }>('database.change_view', { nodeId, change: { op: 'add', name, type } })).viewId
  const set = (viewId: string | undefined, config: Partial<Record<keyof ViewConfig, unknown>>) =>
    act('database.change_view', { nodeId, config, change: { op: 'set', ...(viewId ? { viewId } : {}) } })
  const schema = (...ops: Record<string, unknown>[]) => act('database.change_schema', { nodeId, ops, discard: true })
  const undo = async () => {
    const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
    return w.invoke(ann.session, 'history.undo', { projectId, changeId: changes[0]?.id })
  }
  return { w, ann, projectId, nodeId, act, must, views, names, change, add, set, schema, undo }
}

test('views keep their own name, filters and order, and one at least always stays', async () => {
  const { w, views, names, change, add, set } = await setup()
  const calendar = await add('行程', 'calendar')
  const gallery = await add('照片', 'gallery')
  expect(await names()).toEqual(['表格', '行程', '照片'])
  expect((await set(calendar, { hidden: ['col_type'] })).ok).toBe(true)
  expect((await set(undefined, { widths: { col_name: 300 } })).ok).toBe(true)
  const [table, second] = await views()
  expect(table?.config).toMatchObject({ hidden: [], widths: { col_name: 300 } })
  expect(second).toMatchObject({ type: 'calendar', config: { hidden: ['col_type'], widths: {}, date: 'col_date' } })
  await change({ op: 'move', viewId: gallery, after: null })
  await change({ op: 'move', viewId: 'view_table', after: calendar })
  await change({ op: 'rename', viewId: calendar, name: '月曆' })
  expect(await names()).toEqual(['照片', '月曆', '表格'])
  await change({ op: 'delete', viewId: 'view_table' })
  await change({ op: 'delete', viewId: gallery })
  expect(await change({ op: 'delete', viewId: calendar })).toMatchObject({
    error: { code: 'not_allowed', message: '這是最後一個版面，不能刪除' },
  })
  expect(issues(await set(gallery, { hidden: [] }))).toBe('找不到這個版面，它可能已經被刪除')
  expect(await names()).toEqual(['月曆'])
  w.close()
})

test('a view is laid out by columns of the right type, for as long as they are that', async () => {
  const { w, views, add, set, schema, undo } = await setup()
  expect((await schema({ op: 'add', name: '回程', type: 'date' })).ok).toBe(true)
  const id = await add('時間軸', 'timeline')
  const laid = async () => {
    const config = (await views()).find((v) => v.id === id)?.config
    return [config?.date, config?.end]
  }
  const [start, end] = await laid()
  expect(start).toBe('col_date')
  expect(end).toStartWith('col_')
  expect((await set(id, { end: null })).ok).toBe(true)
  expect(await laid()).toEqual(['col_date', undefined])
  expect(issues(await set(id, { end: 'col_nothing' }))).toContain('col_nothing')
  await schema({ op: 'delete', column: '日期' })
  expect(await laid()).toEqual([undefined, undefined])
  expect((await undo()).ok).toBe(true)
  expect(await laid()).toEqual(['col_date', undefined])
  w.close()
})

test('undoing brings a deleted view back, and never leaves a database without one', async () => {
  const { w, ann, projectId, names, change, add, set, undo, views } = await setup()
  const id = await add('行程', 'calendar')
  await set(id, { hidden: ['col_type'] })
  await change({ op: 'delete', viewId: id })
  expect((await undo()).ok).toBe(true)
  expect((await views())[1]?.config.hidden).toEqual(['col_type'])
  await change({ op: 'delete', viewId: id })
  await add('清單', 'table')
  await change({ op: 'delete', viewId: 'view_table' })
  expect(await names()).toEqual(['清單'])
  // The addition of the only view left, undone after the first one was deleted.
  const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
  const undone = await w.invoke(ann.session, 'history.undo', { projectId, changeId: changes[1]?.id })
  expect(undone).toMatchObject({
    ok: false,
    error: { code: 'undo_conflict', conflicts: [{ rule: '這是最後一個版面，不能刪除' }] },
  })
  expect(await names()).toEqual(['清單'])
  w.close()
})

test('making a database is undone together with its only view', async () => {
  const { w, nodeId, projectId, ann, undo } = await setup()
  expect((await undo()).ok).toBe(true)
  const read = await w.invoke(ann.session, 'database.rows', { projectId, nodeId })
  expect(read.ok ? 'ok' : read.error.code).toBe('not_found')
  w.close()
})

test('an export follows the view it names, and an agent told of no view gets the first', async () => {
  const { w, act, ann, projectId, nodeId, add, set } = await setup()
  await act('database.write_rows', {
    nodeId,
    rows: [{ cells: { 名稱: '清水寺', 日期: '2026-04-01' } }, { cells: { 名稱: '嵐山' } }],
  })
  const id = await add('有日期的', 'table')
  await set(id, { filters: [{ column: 'col_date', op: 'not_empty' }], hidden: ['col_type'] })
  const size = async (input: object) => {
    const r = await w.ok<{ size: number }>(ann.session, 'export.run', { projectId, nodeId, format: 'csv', ...input })
    return r.size
  }
  const [all, first, second] = [
    await size({}),
    await size({ currentView: true }),
    await size({ currentView: true, viewId: id }),
  ]
  expect(first).toBe(all)
  expect(second).toBeLessThan(first)
  w.close()
})

const told = (r: Outcome<unknown>) => (r.ok ? 'ok' : issues(r))

test('a view is set up in one call, by the names of columns and options', async () => {
  const { w, ann, projectId, act, must, nodeId, views, schema } = await setup()
  const added = await schema(
    { op: 'add', name: '回程', type: 'date' },
    { op: 'add', name: '付款', type: 'select', options: ['已付款', '未付款'] },
    { op: 'add', name: '訂好了', type: 'bool' },
  )
  expect(added.ok).toBe(true)
  const make = (name: string, type: ViewType, config: object) =>
    must<{ viewId: string }>('database.change_view', { nodeId, change: { op: 'add', name, type }, config })
  await make('回程月曆', 'calendar', { date: '回程' })
  await make('沒付的', 'table', {
    filters: [
      { column: '付款', op: 'eq', value: '未付款' },
      { column: '訂好了', op: 'eq', value: false },
    ],
    sorts: [{ column: '日期', desc: false }],
    summaries: { 名稱: 'count' },
  })
  const [, calendar, unpaid] = await views()
  const { columns } = await w.ok<{ columns: { id: string; name: string; options: { id: string }[] }[] }>(
    ann.session,
    'database.rows',
    { projectId, nodeId },
  )
  const column = (name: string) => columns.find((c) => c.name === name)
  expect(calendar?.config.date).toBe(column('回程')?.id)
  expect(unpaid?.config).toMatchObject({
    filters: [
      { column: column('付款')?.id, op: 'eq', value: column('付款')?.options[1]?.id },
      { column: column('訂好了')?.id, op: 'empty' },
    ],
    sorts: [{ column: 'col_date', desc: false }],
    summaries: { col_name: 'count' },
  })

  // What the screen would only pass over is refused, and nothing is made.
  const refused = async (config: object) =>
    told(await act('database.change_view', { nodeId, change: { op: 'add', name: '壞的', type: 'calendar' }, config }))
  expect(await refused({ date: '名稱' })).toContain('不是日期欄')
  expect(await refused({ cover: '名稱' })).toContain('不是檔案欄')
  expect(await refused({ filters: [{ column: '付款', op: 'eq', value: '欠著' }] })).toContain('已付款')
  expect(await refused({ filters: [{ column: '日期', op: 'gte' }] })).toContain('value')
  expect(
    await act('database.change_view', {
      nodeId,
      change: { op: 'set' },
      config: { summaries: { 名稱: 'sum' } },
    }),
  ).toMatchObject({ error: { issues: [{ path: 'config.summaries', message: expect.stringContaining('總和') }] } })
  expect(await refused({ widths: { 名稱: 100, col_name: 200 } })).toContain('寫了兩次')
  expect(await refused({ hidden: ['沒這欄'] })).toContain('沒這欄')
  expect((await views()).length).toBe(3)

  const change = async (input: object) => told(await act('database.change_view', { nodeId, ...input }))
  expect(await change({ change: { op: 'set' } })).toContain('config')
  expect(await change({ change: { op: 'rename', viewId: 'view_table', name: 'x' }, config: {} })).toContain('config')
})

test('an agent makes a calendar and embeds it in a document, over MCP from start to end', async () => {
  const { w, ann, projectId } = await setup()
  const mcp = await w.mcp(w.agentSession(w.agent(ann, '小波')))
  const call = async <T>(tool: string, input: Record<string, unknown>) => {
    const r = await mcp.call(tool, { projectId, ...input })
    if (r.isError) throw new Error(r.text)
    return JSON.parse(r.text) as { value: T; change: { rev: number; changeId: string } }
  }
  let basis = (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const write = async <T>(tool: string, input: Record<string, unknown>) => {
    const r = await call<T>(tool, {
      basis,
      reason: '排行程',
      ...input,
    })
    basis = r.change.rev
    return r
  }
  const { id: nodeId } = (
    await write<{ id: string }>('create_node', {
      parentId: null,
      kind: 'database',
      title: '旅行',
    })
  ).value
  const change = { op: 'add', name: '行程月曆', type: 'calendar' }
  const made = await write<{ viewId: string }>('change_view', { nodeId, change, config: { date: '日期' } })
  type Listed = { databases: { nodeId: string; tables: { views: unknown[] }[] }[] }
  const list = async () =>
    (await call<Listed>('list_tables', {})).value.databases.find((d) => d.nodeId === nodeId)?.tables[0]?.views
  const calendar = { viewId: made.value.viewId, name: '行程月曆', type: 'calendar' }
  expect(await list()).toEqual([expect.objectContaining({ name: '表格', type: 'table' }), calendar])
  const docId = (await write<{ id: string }>('create_node', { parentId: null, kind: 'doc', title: '計畫' })).value.id
  const embed = `aina://database/${nodeId}?view=${made.value.viewId}`
  await write('insert_doc', { nodeId: docId, afterBlockId: null, markdown: `![](${embed})` })
  const read = async () => (await call<{ markdown: string }>('read_doc', { nodeId: docId })).value.markdown
  expect(await read()).toContain(`![旅行・行程月曆](${embed})`)

  // The order is the screen's: what is moved to the front is the default.
  await write('change_view', { nodeId, change: { op: 'move', viewId: made.value.viewId, after: null } })
  expect((await list())?.[0]).toEqual(calendar)
  const gone = await write('change_view', { nodeId, change: { op: 'delete', viewId: made.value.viewId } })
  expect(await read()).toContain(`![旅行](${embed})`)
  const { changes } = (await call<{ changes: { id: string; reason: string }[] }>('list_changes', {})).value
  expect(changes.find((c) => c.id === gone.change.changeId)?.reason).toBe('排行程')
  await call('undo', { changeId: gone.change.changeId, reason: '收回' })
  basis = (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  expect(await read()).toContain(`![旅行・行程月曆](${embed})`)
  // Nothing of a deleted table is read, the names of its views included.
  await write('change_tables', { nodeId, ops: [{ op: 'add', name: '別的' }] })
  await write('change_tables', { nodeId, ops: [{ op: 'delete', table: '資料表 1' }] })
  expect(await read()).toContain(`![旅行](${embed})`)
  await mcp.close()
  w.close()
})

test('the views of a database kept from an agent are not there for it, by name either', async () => {
  const { w, ann, projectId, nodeId, add, act } = await setup()
  const secret = '薪資月曆'
  const viewId = await add(secret, 'calendar')
  const agent = w.agentSession(w.agent(ann, '小波'))
  const { id: docId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis,
    parentId: null,
    kind: 'doc',
    title: '計畫',
  })
  const markdown = `![](aina://database/${nodeId}?view=${viewId})`
  const inserted = await act('doc.insert_blocks', { nodeId: docId, afterBlockId: null, markdown })
  expect(inserted.ok).toBe(true)
  const embedded = () => w.ok<{ markdown: string }>(agent, 'doc.read', { projectId, nodeId: docId })
  expect((await embedded()).markdown).toContain(`![景點・${secret}]`)

  w.hide(ann, projectId, nodeId)
  expect((await embedded()).markdown.trim()).toBe(markdown)
  const reason = { reason: '試試' }
  const change = (c: object, at = nodeId) => act('database.change_view', { nodeId: at, change: c, ...reason }, agent)
  const said = [
    await change({ op: 'rename', viewId, name: '改' }),
    await change({ op: 'delete', viewId }),
    await w.ok(agent, 'database.tables', { projectId }),
    await w.ok(agent, 'history.list_changes', { projectId }),
    await w.ok(agent, 'search.query', { query: '薪資' }),
  ]
  expect(said[0]).toEqual(await change({ op: 'rename', viewId, name: '改' }, w.unknownNodeId()))
  expect(said[0]).toMatchObject({ error: { code: 'not_found' } })
  expect(JSON.stringify(said)).not.toContain('薪資月')
  w.close()
})

test('only who may edit changes a view, and the history says who did and why', async () => {
  const { w, ann, projectId, nodeId, act, views } = await setup()
  const eve = w.user('阿寶')
  w.grant(eve, projectId, 'view', ann)
  const change = { op: 'add', name: '偷加', type: 'table' }
  expect(await act('database.change_view', { nodeId, change }, eve.session)).toMatchObject({
    error: { code: 'forbidden' },
  })
  expect((await views()).length).toBe(1)
  const agent = w.agentSession(w.agent(ann, '小波'))
  expect((await act('database.change_view', { nodeId, change }, agent)).ok).toBe(false)
  expect((await act('database.change_view', { nodeId, change, reason: '整理' }, agent)).ok).toBe(true)
  const { changes } = await w.ok<{ changes: { reason: string }[] }>(ann.session, 'history.read_changes', { projectId })
  expect(changes[0]).toMatchObject({ reason: '整理' })
  expect(JSON.stringify(changes[0])).toContain('新增版面「偷加」')
  w.close()
})

test('the list of tables says what views each has, in the order they are on screen, which a doc showing one reads', async () => {
  const { w, ann, projectId, nodeId, add, change } = await setup()
  const calendar = await add('行程', 'calendar')
  await change({ op: 'move', viewId: calendar, after: null })
  const { tables } = await w.ok<{ tables: { views: unknown }[] }>(ann.session, 'database.table_names', {
    projectId,
    nodeId,
  })
  expect(tables.map((t) => t.views)).toEqual([
    [
      { id: calendar, name: '行程', type: 'calendar' },
      { id: 'view_table', name: '表格', type: 'table' },
    ],
  ])
  w.close()
})
