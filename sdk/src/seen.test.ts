/** What a page has seen and so may overwrite: the SDK as an app gets it, against a real server. */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  checkout,
  createNode,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
  visitor,
} from '../../server/src/testing/apps'
import { filesClient } from '../../server/src/testing/files'
import { cleanupTempDirs } from '../../server/src/testing/tmp'

setDefaultTimeout(30_000)

let s: ServedWorld
let sdk: typeof import('./index')
let ids: { trips: string; budget: string }
/** 小安, in Aina herself. */
let person: ReturnType<typeof filesClient>
let upload: (name: string) => Promise<string>
const real = globalThis.fetch

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  const ann = w.user('小安')
  const project = await w.createProject(ann, '京都')
  const agent = w.agent(ann, '寫的')
  const make = (kind: string, title: string) => createNode(w, ann.session, project, kind, title)
  const [trips, budget, app] = [await make('database', '行程'), await make('sheet', '預算'), await make('app', '甲')]
  ids = { trips, budget }
  const { folder } = await overview(w, ann.session, project, app)
  const repo = await checkout(s, project, w.agentToken(agent))
  repo.write({
    [`${folder}/aina.json`]: ainaJson({ write: [trips, budget] }),
    [`${folder}/src/main.tsx`]: 'document.title = "甲"',
  })
  expect((await repo.push()).out).toContain('建置成功')
  const { versions } = await overview(w, ann.session, project, app)
  await publish(w, ann, project, app, versions[0]?.buildId ?? null)
  const { live } = await overview(w, ann.session, project, app)
  const page = await visitor(s, w.login(ann.id)).open(live?.url ?? '')
  person = filesClient(w, ann, project, s.site)
  upload = async (name) => {
    const started = await page.api('files.start_own_upload', { name, size: 1 })
    const { value } = (await started.json()) as { value: { uploadId: string } }
    const sent = await page.ask(`uploads/${value.uploadId}?offset=0`, { method: 'PUT', body: '1' })
    return ((await sent.json()) as { value: { id: string } }).value.id
  }
  // All host.ts takes from the page it is in.
  Object.assign(globalThis, {
    document: { querySelector: () => ({ content: JSON.stringify(page.meta) }), visibilityState: 'visible' },
    fetch: (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      if (!headers.has('origin')) headers.set('origin', 'null')
      return real(new URL(path, s.site), { ...init, headers })
    },
  })
  sdk = await import('./index')
})
afterAll(async () => {
  Object.assign(globalThis, { document: undefined, fetch: real })
  await s.close()
  cleanupTempDirs()
})

const outcome = (work: Promise<unknown>) =>
  work.then(
    () => 'written',
    (e: { code: string }) => e.code,
  )

test('looking at the files is not having seen who changed a row', async () => {
  const table = sdk.database(ids.trips)
  const rowId = await table.insert({ 名稱: '清水寺' })
  await table.query()
  const theirs = (name: string) =>
    person.write('database.write_rows', { nodeId: ids.trips, rows: [{ rowId, cells: { 名稱: name } }] })
  await theirs('嵐山')
  await sdk.files.list()
  expect(await outcome(table.update(rowId, { 名稱: '蓋掉' }))).toBe('conflict')

  await table.query()
  const id = await upload('一.txt')
  await sdk.files.list()
  await theirs('錦市場')
  await sdk.files.rename(id, '二.txt')
  await sdk.files.remove(id)
  expect(await outcome(table.update(rowId, { 名稱: '蓋掉' }))).toBe('conflict')
  expect((await table.query()).rows[0]?.cells.名稱).toBe('錦市場')
  expect(await outcome(table.update(rowId, { 名稱: '重讀之後' }))).toBe('written')
})

test('a file someone changed since it was listed is refused, whatever else was read', async () => {
  const [a, b] = [await upload('甲.txt'), await upload('乙.txt')]
  await sdk.files.list()
  await person.write('files.rename', { fileId: a, name: '人改的.txt' })
  await sdk.database(ids.trips).query()
  expect(await outcome(sdk.files.rename(a, '蓋掉.txt'))).toBe('conflict')
  expect(await outcome(sdk.files.remove([a, b]))).toBe('conflict')
  expect((await sdk.files.list()).files.map((f) => f.name).sort()).toEqual(['乙.txt', '人改的.txt'].sort())
  // What the page itself did since does not stand in its way, one after another or all at once.
  await Promise.all([sdk.files.rename(a, '甲二.txt'), sdk.files.rename(b, '乙二.txt'), sdk.files.rename(a, '甲三.txt')])
  await sdk.files.remove([a, b])
  expect((await sdk.files.list()).total).toBe(0)
})

test('cells of one sheet written at once, and again, do not stand in each other’s way', async () => {
  const { budget } = ids
  const tab = '工作表1'
  await sdk.readSheet(budget, tab, 'A1:B2')
  await Promise.all([sdk.writeSheet(budget, tab, 'A1', [[1]]), sdk.writeSheet(budget, tab, 'B1', [[2]])])
  await sdk.writeSheet(budget, tab, 'A1', [[3]])
  await sdk.writeSheet(budget, tab, 'B1', [[4]])
  expect((await sdk.readSheet(budget, tab, 'A1:B1')).values).toEqual([[3, 4]])

  const theirs = (range: string, value: number) =>
    person.write('sheet.edit_range', { nodeId: budget, tab, range, values: [[value]] })
  // Someone changes a cell that has nothing to do with it: the page may go on without reading again.
  await theirs('D9', 9)
  for (const n of [5, 6, 7]) await sdk.writeSheet(budget, tab, 'A1', [[n]])
  // And one of those it wrote itself: now it may not.
  await theirs('A1', 100)
  expect(await outcome(sdk.writeSheet(budget, tab, 'A1', [[8]]))).toBe('conflict')
  await sdk.writeSheet(budget, tab, 'B1', [[8]])
  expect((await sdk.readSheet(budget, tab, 'A1:B1')).values).toEqual([[100, 8]])
  await sdk.writeSheet(budget, tab, 'A1', [[9]])
})
