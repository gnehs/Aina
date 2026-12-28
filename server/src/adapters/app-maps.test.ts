/** The maps an app declares, as its pages reach them (docs/decisions/79). */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { NodeId, ProjectId } from '../core/ids'
import { ainaJson } from '../testing/aina-json'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
  visitor,
} from '../testing/apps'
import { fakeCutter, testSource, until } from '../testing/maps'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

setDefaultTimeout(30_000)

const fake = fakeCutter()
let s: ServedWorld
let ann: TestUser
let project: ProjectId
let app: NodeId
let repo: Checkout
beforeAll(async () => {
  s = serveWorld({ maps: { program: fake.program, source: testSource } })
  ann = s.world.user('小安', { admin: true })
  project = await s.world.createProject(ann, '旅行')
  app = await createNode(s.world, ann.session, project, 'app', '地圖')
  repo = await checkout(s, project, s.world.agentToken(s.world.agent(ann, '夥伴')))
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

const station = { bbox: [135.72, 34.95, 135.79, 35.02] }
const taipei = { bbox: [121.45, 24.95, 121.67, 25.21], maxzoom: 14 }

async function push(maps: object) {
  const { folder } = await overview(s.world, ann.session, project, app)
  repo.write({ [`${folder}/aina.json`]: ainaJson({ read: [], write: [], maps }) })
  return repo.push()
}
async function live(maps: object) {
  expect((await push(maps)).code).toBe(0)
  const [build] = (await overview(s.world, ann.session, project, app)).versions
  await publish(s.world, ann, project, app, build?.buildId ?? null)
}
async function open(who: TestUser | null) {
  const { live } = await overview(s.world, ann.session, project, app)
  const page = await visitor(s, who && s.world.login(who.id)).open(live?.url ?? '')
  expect(page.status).toBe(200)
  return page
}
type Page = Awaited<ReturnType<typeof open>>
const stateOf = async (page: Page, name: string) => {
  const res = await page.ask(`map-state/${name}`)
  return [res.status, await res.json()] as const
}
const ready = [200, { ok: true, value: { state: 'ready' } }] as const

test('a build prepares what it declares, and a page reads it in pieces', async () => {
  fake.tell()
  await live({ area: station })
  await until(() => fake.downloads().length === 1, 'the download')
  const page = await open(ann)
  await until(() => s.world.aina.maps.file(project, { bbox: [135.72, 34.95, 135.79, 35.02], maxzoom: 15 }) !== null)
  expect(await stateOf(page, 'area')).toEqual(ready)

  const whole = await s.fetch(page.mapUrl('area'), { headers: { origin: 'null' } })
  expect([whole.status, await whole.text()]).toEqual([200, 'PMTiles\x03the map'])
  expect(whole.headers.get('access-control-allow-origin')).toBe('*')
  const etag = whole.headers.get('etag') ?? ''
  const piece = await s.fetch(page.mapUrl('area'), { headers: { range: 'bytes=0-6', origin: 'null' } })
  expect([piece.status, await piece.text()]).toEqual([206, 'PMTiles'])
  expect(piece.headers.get('etag')).toBe(etag)
  expect(piece.headers.get('access-control-expose-headers')).toContain('etag')
  expect((await s.fetch(page.mapUrl('area'), { headers: { 'if-none-match': etag } })).status).toBe(304)
})

test('a name it did not declare, a forged address and a run-out one give nothing', async () => {
  const page = await open(ann)
  expect((await stateOf(page, 'other'))[0]).toBe(404)
  expect((await stateOf(page, 'constructor'))[0]).toBe(404)
  expect((await s.fetch(page.mapUrl('other'))).status).toBe(404)
  const good = page.mapUrl('area')
  expect((await s.fetch(good.replace(/\/area$/, '/area/more'))).status).toBe(404)
  const forged = good.replace(/\/(.)([^/]*)\/area$/, (_, a, rest) => `/${a === 'A' ? 'B' : 'A'}${rest}/area`)
  expect((await s.fetch(forged)).status).toBe(404)
  expect((await s.fetch(page.mapUrl('area', s.now() - 1000))).status).toBe(404)
})

test('someone with the link gets the map too', async () => {
  const { link } = await openTo(s.world, ann, project, app, 'link')
  s.advance(60_000)
  const page = await visitor(s, null).open(new URL(link ?? '').pathname)
  expect(await stateOf(page, 'area')).toEqual(ready)
  expect((await s.fetch(page.mapUrl('area'))).status).toBe(200)
})

test('a page that finds none has it made', async () => {
  const page = await open(ann)
  await s.world.ok(ann.session, 'admin.clear_map_cache', {})
  const before = fake.downloads().length
  expect((await s.fetch(page.mapUrl('area'))).status).toBe(404)
  await until(() => fake.downloads().length === before + 1, 'the download')
  await until(() => s.world.aina.maps.file(project, { bbox: [135.72, 34.95, 135.79, 35.02], maxzoom: 15 }) !== null)
  expect((await s.fetch(page.mapUrl('area'))).status).toBe(200)
})

test('what a live app declares is the last to make room', async () => {
  const set = (mb: string) =>
    s.world.ok(ann.session, 'admin.update_server_settings', { changes: { 'maps.cache_mb': mb } })
  const other = { bbox: [1, 1, 2, 2], maxzoom: 3 } as const
  fake.tell({ estimate: '600 kB', content: 'x'.repeat(600_000) })
  await s.world.ok(ann.session, 'admin.clear_map_cache', {})
  const declared = { bbox: [135.72, 34.95, 135.79, 35.02], maxzoom: 15 } as const
  await until(() => s.world.aina.maps.file(project, declared) !== null, 'the live one')
  // Used after it, so by age alone the live one would go.
  s.advance(61_000)
  await until(() => s.world.aina.maps.file(project, other) !== null, 'the other')
  await set('1')
  expect(await s.world.ok(ann.session, 'admin.map_cache', {})).toMatchObject({ maps: 1 })
  expect((await stateOf(await open(ann), 'area'))[1]).toEqual(ready[1])
  await set('5120')
})

test('the preview of a version has the maps that version declares', async () => {
  await s.world.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  expect((await push({ area: station, city: taipei })).code).toBe(0)
  const { versions } = await overview(s.world, ann.session, project, app)
  const preview = await visitor(s, s.world.login(ann.id)).open(versions[0]?.previewUrl ?? '')
  expect((await stateOf(preview, 'city'))[0]).toBe(200)
  expect((await stateOf(await open(ann), 'city'))[0]).toBe(404)
})

test('a wrong aina.json fails the build and says what to change', async () => {
  const out = async (maps: object) => (await push(maps)).out
  expect(await out({ area: { bbox: [34.95, 135.72, 35.02, 135.79] } })).toContain(
    'aina.json 的 maps.area：經度和緯度好像寫反了',
  )
  expect(await out({ 'a b': station })).toContain('不能當名稱')
  expect(await out(Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => [n, taipei])))).toContain('最多 5 塊')
  expect(await out({ area: station, city: taipei })).not.toContain('maps')
})
