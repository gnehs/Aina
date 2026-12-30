/** What a page has seen and so may overwrite: the SDK as an app gets it, against a real server. */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type OpenPage, openPage } from './testing'

setDefaultTimeout(30_000)

let page: OpenPage
let sdk: OpenPage['sdk']
let ids: { trips: string; budget: string }
/** 小安, in Aina herself. */
let person: OpenPage['person']
let upload: OpenPage['upload']

beforeAll(async () => {
  page = await openPage(async (make) => ({
    trips: await make('database', '行程'),
    budget: await make('sheet', '預算'),
  }))
  sdk = page.sdk
  person = page.person
  upload = page.upload
  ids = { trips: page.ids.trips ?? '', budget: page.ids.budget ?? '' }
})
afterAll(() => page.close())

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
