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
    act('database.set_view', { nodeId, config, ...(viewId ? { viewId } : {}) })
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
