import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { localDay } from './schedule'

afterEach(cleanupTempDirs)

type Point = { id: string; kind: string; cause: string; at: string }
const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

async function setup() {
  let t = new Date('2026-12-01T03:00:00Z').getTime()
  const w = createWorld(undefined, { now: () => new Date(t) })
  const advance = (ms: number) => {
    t += ms
  }
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const node = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '原本',
  })
  const edit = async (title: string) => {
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
    await w.ok(ann.session, 'tree.rename_node', { projectId, basis, nodeId: node.id, title })
  }
  const points = async () =>
    (await w.ok<{ points: Point[] }>(ann.session, 'timemachine.list_restore_points', { projectId })).points
  const tick = () => w.aina.pointSchedule.tick()
  return { w, ann, projectId, advance, edit, points, tick, now: () => t }
}

test('a project that has not changed since its last point gets no new point', async () => {
  const { w, advance, points, tick } = await setup()
  expect(tick().created.length).toBe(1)
  for (let i = 0; i < 5; i++) {
    advance(2 * hour)
    expect(tick().created).toEqual([])
  }
  expect((await points()).length).toBe(1)
  w.close()
})

test('a changing project gets at most one automatic point an hour', async () => {
  const { w, advance, edit, points, tick } = await setup()
  tick()
  for (let i = 0; i < 6; i++) {
    advance(20 * minute)
    await edit(`第 ${i} 版`)
    tick()
  }
  expect((await points()).map((p) => p.cause)).toEqual(['hourly', 'hourly', 'hourly'])
  w.close()
})

test('expired automatic points are deleted by the schedule; manual points stay', async () => {
  const { w, ann, projectId, advance, edit, points, tick, now } = await setup()
  await w.ok(ann.session, 'timemachine.create_restore_point', { projectId, name: '手動' })
  for (let i = 0; i < 3 * 24; i++) {
    await edit(`第 ${i} 版`)
    tick()
    advance(hour)
  }
  const kept = await points()
  const hourly = kept.filter((p) => p.cause === 'hourly')
  const older = hourly.filter((p) => now() - hour - new Date(p.at).getTime() >= 2 * day)
  // 72 hourly points over 3 days: the last 2 days are kept whole, older ones keep one per local day.
  expect(hourly.length - older.length).toBe(48)
  expect(older.length).toBeGreaterThan(0)
  expect(new Set(older.map((p) => localDay(new Date(p.at)))).size).toBe(older.length)
  expect(kept.filter((p) => p.cause === 'manual').length).toBe(1)

  advance(31 * day)
  tick()
  expect((await points()).map((p) => p.cause)).toEqual(['manual'])
  w.close()
}, 30_000)

test('after a restart the schedule carries on from what log.db holds', async () => {
  const { w, advance, edit, points, tick } = await setup()
  tick()
  advance(30 * minute)
  await edit('重啟前')
  w.reopen()
  expect(tick().created).toEqual([])
  advance(31 * minute)
  expect(tick().created.length).toBe(1)
  w.reopen()
  advance(2 * hour)
  expect(tick().created).toEqual([])
  expect((await points()).length).toBe(2)
  w.close()
})
