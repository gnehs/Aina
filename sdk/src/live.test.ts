/** What a page keeps up to date and how little it asks for that: the SDK as an app gets it, against a real server. */

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createElement } from 'react'
// @ts-expect-error Only web/ has the types of react-dom.
import { renderToString } from 'react-dom/server'
import { type OpenPage, openPage } from './testing'
import type { AinaError, Cells, QueryOptions, QueryResult } from './types'

setDefaultTimeout(20_000)

let page: OpenPage
let sdk: OpenPage['sdk']
let trips: string
let places: string
/** 小安 in Aina herself, or anybody else. */
let theirs: (nodeId: string, rows: { rowId?: string; cells: Cells }[]) => Promise<void>

beforeAll(async () => {
  page = await openPage(async (make) => ({
    trips: await make('database', '行程'),
    places: await make('database', '地點'),
  }))
  sdk = page.sdk
  trips = page.ids.trips ?? ''
  places = page.ids.places ?? ''
  theirs = async (nodeId, rows) => void (await page.person.write('database.write_rows', { nodeId, rows }))
  await page.person.write('database.change_schema', {
    nodeId: trips,
    ops: [
      { op: 'add', name: '完成', type: 'bool' },
      { op: 'add', name: '數量', type: 'number' },
      { op: 'add', name: '地點', type: 'relation', database: places },
    ],
  })
})
afterAll(() => page.close())

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  page.way.before = page.way.after = null
})

const until = async (is: () => boolean, what = String(is)) => {
  const from = Date.now()
  while (!is()) {
    if (Date.now() - from > 8000) throw new Error(`never: ${what}`)
    await Bun.sleep(5)
  }
}
/** Long enough for what was going to be asked anyway, and shorter than the time between two looks. */
const quiet = () => Bun.sleep(150)
const asked = (what: string) => page.asked.filter((a) => a === what).length
const queries = () => asked('api/database.query')
const looks = () => asked('api/apps.versions')

/** One part of a page that shows a question. */
function show(options: QueryOptions = {}, nodeId = trips) {
  const seen: QueryResult[] = []
  const errors: AinaError[] = []
  const stop = sdk.database(nodeId).watch(
    options,
    (r) => seen.push(r),
    (e) => errors.push(e),
  )
  stops.push(stop)
  return {
    seen,
    errors,
    stop,
    last: () => seen.at(-1),
    names: () => seen.at(-1)?.rows.map((r) => String(r.cells.名稱)) ?? [],
    async ready() {
      await until(() => seen.length > 0, 'an answer')
      return this
    },
  }
}
/** What a part of a page has to show before anything it asks could be answered. */
const Total = ({ of }: { of: QueryOptions }) =>
  createElement('p', null, sdk.useRows(trips, of).data?.total ?? 'nothing')
/** Every test asks something nobody asked before it. */
let n = 0
const fresh = (): QueryOptions => ({ limit: 500 - n++ })

describe('a question', () => {
  test('that several parts of a page have is asked once, and each has its own copy of the answer', async () => {
    await theirs(trips, [{ cells: { 名稱: '甲' } }, { cells: { 名稱: '乙' } }])
    page.asked.length = 0
    const options = fresh()
    const [one, two] = [show(options), show(options)]
    await Promise.all([one.ready(), two.ready()])
    expect(queries()).toBe(1)
    const before = two.names()
    one.last()?.rows.reverse()
    one.last()?.rows.pop()
    expect(two.names()).toEqual(before)
    const three = await show(options).ready()
    expect(three.names()).toEqual(before)
    expect(queries()).toBe(1)
  })

  test('is shown at once when it comes back, and what changed meanwhile right after', async () => {
    const options = fresh()
    const first = await show(options).ready()
    first.stop()
    expect(renderToString(createElement(Total, { of: options }))).toBe(`<p>${first.last()?.total}</p>`)
    await theirs(trips, [{ cells: { 名稱: '不在時加的' } }])
    page.asked.length = 0
    const back = await show(options).ready()
    expect(back.seen[0]).toEqual(first.last() as QueryResult)
    await until(() => back.names().includes('不在時加的'))
    expect([looks(), queries()]).toEqual([1, 1])

    back.stop()
    page.asked.length = 0
    await show(options).ready()
    await until(() => looks() === 1)
    await quiet()
    expect(queries()).toBe(0)
  })

  test('nobody shows any more is forgotten once it is out of date', async () => {
    const [gone, here] = [fresh(), fresh()]
    const left = await show(gone).ready()
    await show(here).ready()
    left.stop()
    await theirs(trips, [{ cells: { 名稱: '又一個' } }])
    page.asked.length = 0
    page.show(true)
    await until(() => queries() === 1)
    await quiet()
    expect(queries()).toBe(1)
    const again = show(gone)
    await quiet()
    expect(again.names()).toContain('又一個')
    expect(again.seen.length).toBe(1)
  })
})

describe('a page that is left open', () => {
  test('asks one thing every two seconds, and nothing when it is out of sight', async () => {
    const [a, b, c] = [show(fresh()), show(fresh()), show(fresh(), places)]
    let told = 0
    // One that could be no node is no reason for the rest to go without.
    stops.push(sdk.watch([trips, 'typo'], () => told++))
    await Promise.all([a.ready(), b.ready(), c.ready()])
    await quiet()
    page.asked.length = 0
    await until(() => page.asked.length > 0)
    await quiet()
    expect(page.asked).toEqual(['api/apps.versions'])
    page.show(false)
    page.asked.length = 0
    await Bun.sleep(2200)
    expect(page.asked).toEqual([])
    page.show(true)
    await until(() => looks() === 1)
    await quiet()
    expect(page.asked).toEqual(['api/apps.versions'])
    expect([told, a.seen.length, a.errors]).toEqual([0, 1, []])
    for (const stop of stops.splice(0)) stop()
    page.asked.length = 0
    await Bun.sleep(2200)
    expect(page.asked).toEqual([])
  })

  test('hears of what changed before its first look, and of every later change once', async () => {
    let told = 0
    page.way.after = async (what) => {
      if (what !== 'api/database.query') return
      page.way.after = null
      await theirs(trips, [{ cells: { 名稱: '一轉眼' } }])
    }
    const part = await show(fresh()).ready()
    expect(part.names()).not.toContain('一轉眼')
    page.show(true)
    await until(() => part.names().includes('一轉眼'))

    page.asked.length = 0
    stops.push(sdk.watch([trips], () => told++))
    await until(() => looks() === 1)
    await quiet()
    expect(told).toBe(0)
    await theirs(trips, [{ cells: { 名稱: '後來的' } }])
    for (let i = 0; i < 3; i++) {
      page.show(true)
      await quiet()
    }
    expect(told).toBe(1)
    expect(part.seen.length).toBe(3)
  })

  test('says that it is out of touch, and stops saying so by itself', async () => {
    const options = fresh()
    const part = await show(options).ready()
    page.way.before = () => Promise.reject(new TypeError('no answer'))
    page.show(true)
    await until(() => part.errors.length === 1)
    page.show(true)
    await quiet()
    expect(part.errors.map((e) => e.code)).toEqual(['offline'])
    const late = show(fresh())
    await until(() => late.errors.length === 1)
    page.way.before = null
    page.show(true)
    await until(() => part.seen.length === 2 && late.seen.length === 1)
    expect(part.seen[1]).toEqual(part.seen[0] as QueryResult)
  })

  test('is told when a database is deleted, and shows it again when it is back', async () => {
    const part = await show(fresh(), places).ready()
    await page.person.write('tree.delete_node', { nodeId: places })
    page.show(true)
    await until(() => part.errors.length === 1)
    expect(part.errors[0]?.code).toBe('not_found')
    page.asked.length = 0
    for (let i = 0; i < 3; i++) {
      page.show(true)
      await quiet()
    }
    expect(queries()).toBe(0)
    await page.person.write('tree.restore_node', { nodeId: places })
    page.show(true)
    await until(() => part.seen.length === 2)
  })

  test('goes on when a database it only links to is deleted, and names what is in it again when that is back', async () => {
    await theirs(places, [{ cells: { 名稱: '京都車站' } }])
    await theirs(trips, [{ cells: { 名稱: '出發', 地點: ['京都車站'] } }])
    const part = await show({ ...fresh(), filter: [{ column: '名稱', op: 'eq', value: '出發' }] }).ready()
    const linked = () => sdk.links(part.last()?.rows[0]?.cells.地點).map((l) => l.name)
    expect(linked()).toEqual(['京都車站'])
    for (const [action, names] of [
      ['tree.delete_node', []],
      ['tree.restore_node', ['京都車站']],
    ] as const) {
      await page.person.write(action, { nodeId: places })
      page.show(true)
      await until(() => linked().join() === names.join())
    }
    expect(part.errors).toEqual([])
  })
})
