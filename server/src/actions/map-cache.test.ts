/** The one cache of maps (docs/decisions/79), with a program of the test's own and no network. */
import { afterAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileResponse } from '../adapters/files'
import type { ProjectId } from '../core/ids'
import type { MapArea } from '../core/maps'
import { fakeCutter, testSource, until } from '../testing/maps'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { type MapState, mapKey } from './map-cache'

setDefaultTimeout(30_000)

const day = 24 * 60 * 60_000
const fake = fakeCutter()
let ahead = 0
const open = (maps: { program?: string } = {}) =>
  createWorld(undefined, {
    now: () => new Date(Date.now() + ahead),
    maps: { program: fake.program, source: testSource, timing: { graceMs: 200 }, ...maps },
  })
beforeEach(() => fake.tell())
afterAll(cleanupTempDirs)

/** Every test asks for a place of its own. */
let places = 0
const area = (): MapArea => {
  places++
  return { bbox: [places, 0, places + 1, 1], maxzoom: 12 }
}
const one = 'p_one' as ProjectId
const two = 'p_two' as ProjectId
type World = ReturnType<typeof open>
const files = (w: World) => (existsSync(join(w.dir, 'cache/maps')) ? readdirSync(join(w.dir, 'cache/maps')) : [])
async function settled(w: World, project: ProjectId, want: MapArea): Promise<MapState> {
  let state = w.aina.maps.state(project, want)
  await until(() => {
    state = w.aina.maps.state(project, want)
    return state.state !== 'preparing'
  }, 'the map')
  return state
}
const body = (w: World, want: MapArea) => {
  const file = w.aina.maps.file(one, want)
  return file && readFileSync(file.path, 'utf8')
}

test('the same area in two projects is one file, downloaded once', async () => {
  const w = open()
  const want = area()
  const before = fake.downloads().length
  expect(w.aina.maps.state(one, want).state).toBe('preparing')
  expect(w.aina.maps.state(two, want).state).toBe('preparing')
  expect(await settled(w, two, want)).toEqual({ state: 'ready' })
  expect(fake.downloads().length - before).toBe(1)
  expect(files(w)).toHaveLength(1)
  expect(body(w, want)).toBe('PMTiles\x03the map')
  w.close()
})

test('says how far it is, and holds a project to two at once and the server to two', async () => {
  const w = open()
  fake.tell({ hold: true })
  const [a, b, c, d] = [area(), area(), area(), area()]
  const before = fake.downloads().length
  for (const want of [a, b, c]) w.aina.maps.state(one, want)
  expect(w.aina.maps.state(two, d)).toEqual({ state: 'preparing' })
  await until(() => fake.downloads().length - before === 2, 'two downloads')
  await until(() => 'progress' in w.aina.maps.state(one, a), 'the progress')
  expect(w.aina.maps.state(one, a)).toEqual({ state: 'preparing', progress: 0.1 })
  await Bun.sleep(100)
  expect(fake.downloads().length - before).toBe(2)
  fake.release()
  for (const want of [a, b, c, d]) expect(await settled(w, one, want)).toEqual({ state: 'ready' })
  w.close()
})

test('every way it cannot be made is said plainly, and a reload does not start it again', async () => {
  const w = open()
  for (const [does, message] of [
    [{ fail: 'dial tcp: lookup: no such host' }, '連不到地圖資料的網站，等一下再試'],
    [{ fail: 'magic number not detected' }, '下載到的地圖資料讀不出來，等一下再試'],
    [{ estimate: '1.5 GB' }, '這塊地圖約 1500 MB，上限是 1000 MB。把 bbox 改小或 maxzoom 改低'],
  ] as const) {
    fake.tell(does)
    const want = area()
    expect(await settled(w, one, want)).toEqual({ state: 'failed', message })
    const ran = fake.runs().length
    expect(w.aina.maps.state(one, want).state).toBe('failed')
    expect(fake.runs().length).toBe(ran)
  }
  expect(files(w)).toEqual([])
  w.close()
  const without = open({ program: 'no-such-pmtiles' })
  expect(await settled(without, one, area())).toEqual({
    state: 'failed',
    message: '這台 Aina 沒有切地圖的工具（pmtiles）',
  })
  without.close()
})

test('an old map is served while it is made again, and a read under way is not disturbed', async () => {
  const w = open()
  const want = area()
  await settled(w, one, want)
  const first = w.aina.maps.file(one, want)
  if (!first) throw new Error('no map')
  const reading = fileResponse(new Request('http://app.invalid/'), first, { inline: false, link: false })
  ahead += 31 * day
  fake.tell({ content: 'a newer map', hold: true })
  expect(w.aina.maps.state(one, want)).toEqual({ state: 'ready' })
  expect(body(w, want)).toBe('PMTiles\x03the map')
  fake.release()
  await until(() => w.aina.maps.file(one, want)?.sha256 !== first.sha256, 'the new map')
  expect(await reading.text()).toBe('PMTiles\x03the map')
  expect(body(w, want)).toBe('PMTiles\x03a newer map')
  await until(() => files(w).length === 1, 'the old file going')
  w.close()
})

test('a remake that fails keeps the old map and waits a day', async () => {
  const w = open()
  const want = area()
  await settled(w, one, want)
  ahead += 31 * day
  fake.tell({ fail: 'dial tcp: no such host' })
  const ran = fake.runs().length
  // Asked until it starts: the first making may still be tidying up, and one that asks then starts nothing.
  await until(() => {
    expect(w.aina.maps.state(one, want)).toEqual({ state: 'ready' })
    return fake.runs().length > ran
  }, 'the remake')
  await until(() => w.aina.aina.mapCache.get(mapKey(want))?.retryAt != null, 'the failure being noted')
  expect(w.aina.maps.state(one, want)).toEqual({ state: 'ready' })
  await Bun.sleep(100)
  expect(fake.runs().length).toBe(ran + 1)
  expect(body(w, want)).toBe('PMTiles\x03the map')
  ahead += day + 1
  w.aina.maps.state(one, want)
  await until(() => fake.runs().length === ran + 2, 'the next try')
  w.close()
})

test('switched off nothing is downloaded, and what is there still works', async () => {
  const w = open()
  const admin = w.user('管理員', { admin: true })
  const [kept, other] = [area(), area()]
  await settled(w, one, kept)
  await w.ok(admin.session, 'admin.update_server_settings', { changes: { 'maps.on': 'off' } })
  const ran = fake.runs().length
  expect(w.aina.maps.state(one, kept)).toEqual({ state: 'ready' })
  expect(w.aina.maps.state(one, other)).toEqual({ state: 'failed', message: '管理員關掉了內建地圖' })
  expect(w.aina.maps.file(one, other)).toBeNull()
  expect(fake.runs().length).toBe(ran)
  w.close()
})

test('a stop in the middle leaves nothing, and the map is made when it is wanted again', async () => {
  const w = open()
  const want = area()
  fake.tell({ hold: true })
  w.aina.maps.state(one, want)
  await until(() => files(w).some((f) => f.endsWith('.part')), 'the download')
  await w.aina.maps.stop()
  expect(files(w)).toEqual([])
  w.reopen()
  fake.tell()
  expect(await settled(w, one, want)).toEqual({ state: 'ready' })
  rmSync(join(w.dir, 'cache'), { recursive: true })
  expect(await settled(w, one, want)).toEqual({ state: 'ready' })
  expect(files(w)).toHaveLength(1)
  w.close()
})

test('over the limit, what has gone unused longest goes first', async () => {
  const w = open()
  const admin = w.user('管理員', { admin: true })
  await w.ok(admin.session, 'admin.update_server_settings', { changes: { 'maps.cache_mb': '1' } })
  fake.tell({ estimate: '400 kB', content: 'x'.repeat(400_000) })
  const [a, b, c] = [area(), area(), area()]
  await settled(w, one, a)
  ahead += 61_000
  await settled(w, one, b)
  ahead += 61_000
  // Used again, so `b` is now the one longest unused.
  w.aina.maps.state(one, a)
  ahead += 61_000
  await settled(w, one, c)
  expect(await w.ok(admin.session, 'admin.map_cache', {})).toMatchObject({ maps: 2 })
  expect(w.aina.maps.state(one, a)).toEqual({ state: 'ready' })
  expect(w.aina.maps.state(one, c)).toEqual({ state: 'ready' })
  fake.tell({ estimate: '2 MB' })
  expect(await settled(w, one, b)).toEqual({
    state: 'failed',
    message: '這塊地圖約 2 MB，上限是 1 MB。把 bbox 改小或 maxzoom 改低',
  })
  w.close()
})

test('only an admin sees how large the cache is, and empties it', async () => {
  const w = open()
  const admin = w.user('管理員', { admin: true })
  const someone = w.user('小博')
  await settled(w, one, area())
  const usage = await w.ok(admin.session, 'admin.map_cache', {})
  expect(usage).toEqual({ bytes: 15, maps: 1, maxBytes: 5120 * 1024 ** 2 })
  const refused = await w.invoke(someone.session, 'admin.clear_map_cache', {})
  expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(await w.ok(admin.session, 'admin.clear_map_cache', {})).toMatchObject({ bytes: 0, maps: 0 })
  await until(() => files(w).length === 0, 'the file going')
  w.close()
})
