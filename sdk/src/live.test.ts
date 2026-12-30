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
  theirs = async (nodeId, rows) =>
    void (await page.person.write('database.write_rows', { nodeId, ...(nodeId === trips && { table: '行程' }), rows }))
  await page.person.write('database.change_schema', {
    nodeId: trips,
    ops: [
      { op: 'add', name: '完成', type: 'bool' },
      { op: 'add', name: '數量', type: 'number' },
      { op: 'add', name: '地點', type: 'relation', database: places },
      { op: 'add', name: '網址', type: 'url' },
      { op: 'add', name: '狀態', type: 'select', options: ['想去', '去過'] },
      { op: 'add', name: '標籤', type: 'multi', options: ['古蹟', '吃的'] },
      { op: 'add', name: '照片', type: 'file' },
    ],
  })
  await page.person.write('database.change_tables', {
    nodeId: trips,
    ops: [
      { op: 'rename', table: '資料表 1', name: '行程' },
      { op: 'add', name: '備忘' },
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
/** What a hook has to say before anything it asks could be answered. */
const Once = ({ use }: { use: () => unknown }) => String(use())
const atFirst = (use: () => unknown): string => renderToString(createElement(Once, { use }))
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
    expect(atFirst(() => sdk.useRows(trips, options).data?.total)).toBe(String(first.last()?.total))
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

/** Holds up every request of that kind until it is let go: before the server has it, or its answer. */
function hold(what: string, when: 'before' | 'after' = 'before') {
  const { promise, resolve } = Promise.withResolvers<void>()
  let held = 0
  page.way[when] = (asked) => {
    if (asked !== what) return
    held++
    return promise
  }
  return {
    held: () => held,
    release() {
      page.way[when] = null
      resolve()
    },
  }
}
const writing = 'api/database.write_rows'
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => 'written',
    (e: AinaError) => e.code,
  )
const rowOf = async (rowId: string) => (await sdk.database(trips).query({ rowIds: [rowId] })).rows[0]?.cells

describe('what the page writes', () => {
  const table = () => sdk.database(trips)
  const cellsIn = (part: ReturnType<typeof show>, rowId: string) =>
    part.last()?.rows.find((r) => r.rowId === rowId)?.cells

  test('is shown before the answer, and read once after it however it is asked for', async () => {
    const rowId = await table().insert({ 名稱: '打勾' })
    const options = fresh()
    const part = await show(options).ready()
    let refresh = () => {}
    atFirst(() => {
      refresh = sdk.useRows(trips, options).refresh
    })
    const way = hold(writing)
    page.asked.length = 0
    const done = table()
      .update(rowId, { 完成: true, 數量: 3 })
      .then(() => refresh())
    await until(() => cellsIn(part, rowId)?.完成 === true)
    expect([way.held(), cellsIn(part, rowId)]).toEqual([1, { 名稱: '打勾', 完成: true, 數量: 3 }])
    way.release()
    await done
    await quiet()
    expect(page.asked).toEqual([writing, 'api/database.query'])
    // Told of it once: what was read says the same as what was shown.
    expect(part.seen.length).toBe(2)
    page.asked.length = 0
    page.show(true)
    await quiet()
    expect(page.asked).toEqual(['api/apps.versions'])
  })

  test('goes back to what it was when it is refused, and what someone else wrote stays', async () => {
    const rowId = await table().insert({ 名稱: '清水寺' })
    const part = await show(fresh()).ready()
    await theirs(trips, [{ rowId, cells: { 名稱: '嵐山' } }])
    const done = outcome(table().update(rowId, { 名稱: '蓋掉' }))
    await until(() => cellsIn(part, rowId)?.名稱 === '蓋掉')
    expect(await done).toBe('conflict')
    expect(cellsIn(part, rowId)?.名稱).toBe('清水寺')
    // Read again right away and not at the next look, so that whoever pressed sees why before pressing once more.
    const way = hold('api/apps.versions')
    await until(() => cellsIn(part, rowId)?.名稱 === '嵐山')
    way.release()
    expect((await rowOf(rowId))?.名稱).toBe('嵐山')
  })

  test('does not overwrite what someone else changed while an older answer is shown again', async () => {
    const rowId = await table().insert({ 名稱: '清水寺', 數量: 1 })
    const options = fresh()
    const first = await show(options).ready()
    first.stop()
    await theirs(trips, [{ rowId, cells: { 名稱: '嵐山', 數量: 10 } }])
    // The page has seen everything up to now, but not this.
    await sdk.database(places).query()
    const way = hold('api/apps.versions', 'after')
    const back = await show(options).ready()
    expect(cellsIn(back, rowId)?.名稱).toBe('清水寺')
    expect(await outcome(table().update(rowId, { 名稱: '蓋掉' }))).toBe('conflict')
    // Counting goes on from what is there.
    await table().change(rowId, (c) => ({ 數量: Number(c.數量) + 1 }))
    way.release()
    expect(await rowOf(rowId)).toEqual({ 名稱: '嵐山', 數量: 11 })
  })

  test('nor what someone changed while it waited for its turn', async () => {
    const rowId = await table().insert({ 名稱: '清水寺', 數量: 1 })
    await table().query({ rowIds: [rowId] })
    const way = hold(writing, 'after')
    const one = outcome(table().update(rowId, { 數量: 2 }))
    const two = outcome(table().update(rowId, { 名稱: '蓋掉' }))
    await until(() => way.held() === 1)
    await theirs(trips, [{ rowId, cells: { 名稱: '嵐山' } }])
    await sdk.database(places).query()
    way.release()
    expect([await one, await two]).toEqual(['written', 'conflict'])
    expect(await rowOf(rowId)).toEqual({ 名稱: '嵐山', 數量: 2 })
  })

  test('all lands, in the order it was asked for, also while others write something else', async () => {
    const rowId = await table().insert({ 名稱: '一' })
    const part = await show(fresh()).ready()
    page.way.before = async (what) => {
      if (what === writing) await theirs(places, [{ cells: { 名稱: '別的' } }])
    }
    const all = ['二', '三', '四'].map((名稱) => outcome(table().update(rowId, { 名稱 })))
    await until(() => cellsIn(part, rowId)?.名稱 === '四')
    expect(await Promise.all(all)).toEqual(['written', 'written', 'written'])
    page.way.before = null
    await quiet()
    // Never back to one of those before.
    expect(part.seen.map((r) => r.rows.find((x) => x.rowId === rowId)?.cells.名稱)).toEqual(['一', '二', '三', '四'])
    expect((await rowOf(rowId))?.名稱).toBe('四')
    const added = await table().insert({ 名稱: '新的' })
    expect(await outcome(table().update(added, { 名稱: '剛加就改' }))).toBe('written')
  })

  test('is one row from the first moment when it is new, and none any more when it is taken away', async () => {
    const [part, sorted, filtered, paged] = await Promise.all([
      show(fresh()).ready(),
      show({ ...fresh(), sort: [{ column: '名稱', direction: 'desc' }] }).ready(),
      show({ ...fresh(), filter: [{ column: '名稱', op: 'contains', value: '新來的' }] }).ready(),
      show({ limit: 1 }).ready(),
    ])
    const before = part.last()?.total ?? 0
    const way = hold(writing)
    const done = table().insert({ 名稱: '新來的', 完成: false })
    await until(() => part.names().at(-1) === '新來的')
    const shown = part.last()?.rows.at(-1)
    expect(shown?.cells).toEqual({ 名稱: '新來的' })
    expect([part, sorted, paged].map((p) => p.last()?.total)).toEqual([before + 1, before + 1, before + 1])
    expect([sorted.names().includes('新來的'), filtered.names(), paged.last()?.rows.length]).toEqual([false, [], 1])
    way.release()
    const rowId = await done
    await until(() => filtered.names().length === 1 && sorted.names().includes('新來的'))
    expect(rowId).toBe(shown?.rowId ?? '')
    expect(part.seen.length).toBe(2)
    expect(part.names().filter((x) => x === '新來的').length).toBe(1)

    const again = hold(writing)
    const gone = table().remove(rowId)
    await until(() => [part, sorted, filtered].every((p) => !p.names().includes('新來的')))
    expect(filtered.last()?.total).toBe(0)
    again.release()
    await gone
    await quiet()
    expect([part.last()?.total, part.seen.length]).toEqual([before, 3])
  })

  test('is shown only as it will be read, whatever it is', async () => {
    await theirs(places, [{ cells: { 名稱: '鴨川' } }])
    const part = await show(fresh()).ready()
    const tries: Cells[] = [
      ...['字', ' 前後 ', '', '  '].map((v) => ({ 名稱: v })),
      ...[1, 0, -0, 1.5, '12', null].map((v) => ({ 數量: v })),
      ...[true, false, null, '是'].map((v) => ({ 完成: v })),
      ...['2026-04-01', '2026-04-01T09:30', '2026/4/1', ''].map((v) => ({ 日期: v })),
      ...['https://example.com/a?b=1', 'example.com', ' https://example.com '].map((v) => ({ 網址: v })),
      ...['想去', ' 去過 ', ''].map((v) => ({ 狀態: v })),
      ...[['吃的', '古蹟', '吃的'], ['古蹟'], [], '吃的'].map((v) => ({ 標籤: v })),
      { 地點: ['鴨川'] },
      { 日期: '2026-04-02', 名稱: '順序不同', 完成: true },
    ]
    for (const cells of tries) {
      const seen = part.seen.length
      const way = hold(writing)
      const done = table().insert(cells)
      await until(() => part.seen.length > seen)
      const shown = part.last()?.rows.at(-1)
      way.release()
      const rowId = await done
      const read = await rowOf(rowId)
      expect(rowId).toBe(shown?.rowId ?? '')
      for (const [name, value] of Object.entries(shown?.cells ?? {}))
        expect([cells, read?.[name]]).toEqual([cells, value])
      // And back to nothing in place, from what it is.
      const cleared = Object.fromEntries(Object.keys(cells).map((name) => [name, null]))
      await table().update(rowId, cleared)
      await until(() => Object.keys(cellsIn(part, rowId) ?? { x: 1 }).length === 0)
    }
  })

  test('to several tables is shown in each, and what it cannot have changed is not read again', async () => {
    const memos = { database: trips, table: '備忘' }
    const main = await show(fresh()).ready()
    const seen: QueryResult[] = []
    const options = fresh()
    stops.push(
      table()
        .table('備忘')
        .watch(options, (r) => seen.push(r)),
    )
    await until(() => seen.length === 1)
    page.show(true)
    await quiet()
    page.asked.length = 0
    await table().writeTables([{ table: '備忘', rows: [{ cells: { 名稱: '帶傘' } }] }])
    await quiet()
    expect(seen.at(-1)?.rows.map((r) => r.cells.名稱)).toEqual(['帶傘'])
    expect(atFirst(() => sdk.useRows(memos, options).data?.total)).toBe('1')
    // The first table links to another, which may lead anywhere. Its own notes link to nothing.
    page.asked.length = 0
    await table().insert({ 名稱: '只有這張' })
    await quiet()
    expect(page.asked).toEqual([writing, 'api/database.query'])
    expect([seen.length, main.names().at(-1)]).toEqual([2, '只有這張'])
    page.asked.length = 0
    page.show(true)
    await quiet()
    expect(page.asked).toEqual(['api/apps.versions'])
  })

  test('from what is there now asks nothing it knows, and counts right whoever counts along', async () => {
    const rowId = await table().insert({ 名稱: '次數', 數量: 1 })
    const part = await show(fresh()).ready()
    await quiet()
    const more = () => table().change(rowId, (c) => ({ 數量: Number(c.數量) + 1 }))
    page.asked.length = 0
    const one = more()
    await until(() => cellsIn(part, rowId)?.數量 === 2)
    await one
    expect(page.asked).toEqual([writing])
    // Its own write is known of, so what follows is no conflict, though others wrote something in between.
    await theirs(places, [{ cells: { 名稱: '別的' } }])
    await quiet()
    await more()
    expect(await outcome(table().update(rowId, { 完成: true }))).toBe('written')
    await Promise.all([more(), more(), more()])
    expect(await rowOf(rowId)).toEqual({ 名稱: '次數', 完成: true, 數量: 6 })
    await quiet()
    await theirs(trips, [{ rowId, cells: { 數量: 100 } }])
    await more()
    expect((await rowOf(rowId))?.數量).toBe(101)
    // Both to the same number.
    await quiet()
    page.show(true)
    await until(() => cellsIn(part, rowId)?.數量 === 101)
    const way = hold(writing)
    const last = more()
    await until(() => way.held() === 1)
    await theirs(trips, [{ rowId, cells: { 數量: 102 } }])
    way.release()
    await last
    expect((await rowOf(rowId))?.數量).toBe(103)
    // Whether there is anything to do is not told by what may be out of date.
    await quiet()
    await theirs(trips, [{ rowId, cells: { 完成: null } }])
    await table().change(rowId, (c) => (c.完成 ? null : { 完成: true }))
    expect((await rowOf(rowId))?.完成).toBe(true)
  })

  test('is told of once by watch(), at once, and what is out of sight is not kept', async () => {
    const left = fresh()
    ;(await show(left).ready()).stop()
    let told = 0
    stops.push(sdk.watch([trips], () => told++))
    await until(() => looks() > 0)
    await quiet()
    await table().insert({ 名稱: '自己寫的' })
    expect(told).toBe(1)
    for (let i = 0; i < 2; i++) {
      page.show(true)
      await quiet()
    }
    expect(told).toBe(1)
    expect(atFirst(() => sdk.useRows(trips, left).data)).toBe('null')
  })
})

describe('files the page renames or removes', () => {
  const shown = () =>
    atFirst(() =>
      sdk
        .useFiles()
        .data?.files.map((f) => f.name)
        .sort()
        .join(),
    )

  test('are shown so at once, and put back when that is refused', async () => {
    const [a, b] = [await page.upload('甲.txt'), await page.upload('乙.txt')]
    expect(shown()).toBe('undefined')
    const { filesOf, lists } = await import('./files')
    stops.push(lists.subscribe(filesOf({}), { has: null, onData: () => undefined, onError: () => undefined }))
    await until(() => shown() === '乙.txt,甲.txt')
    const way = hold('api/files.rename')
    const done = sdk.files.rename(a, '丙.txt')
    await until(() => shown().includes('丙.txt'))
    way.release()
    await done
    await quiet()
    expect(shown()).toContain('丙.txt')

    await page.person.write('files.rename', { fileId: b, name: '人改的.txt' })
    const refused = outcome(sdk.files.remove([a, b]))
    await until(() => shown() === '')
    expect(await refused).toBe('conflict')
    expect(shown()).toContain('乙.txt')
    page.show(true)
    await until(() => shown().includes('人改的.txt'))
    await sdk.files.remove([a, b])
    expect(shown()).toBe('')
  })
})
