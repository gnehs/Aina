import { afterEach, describe, expect, test } from 'bun:test'
import type { Outcome } from '../../core/errors'
import { type SheetWorld, sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'
import { openEngine } from './engine'
import { type JsonObject, limits, mutationKinds, scopeOf, type WireMutation } from './wire'

afterEach(cleanupTempDirs)

const tab = 'sheet1'
type Loose = { id: string; params: Record<string, unknown> } & Record<string, unknown>
const wire = (m: Loose) => m as unknown as WireMutation
const cell = (row: number, col: number, value: JsonObject | null): Loose => ({
  id: 'sheet.mutation.set-range-values',
  params: { subUnitId: tab, cellValue: { [row]: { [col]: value } } },
  cells: [[tab, row, col, value]],
})
const range = (startRow: number, endRow: number, startColumn: number, endColumn: number) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
})
type Range = ReturnType<typeof range>
const merge = (ranges: Range[], merges: Range[] = ranges): Loose => ({
  id: 'sheet.mutation.add-worksheet-merge',
  params: { subUnitId: tab, ranges },
  merges,
})
const freeze = { name: '工作表1', settings: {} }

const code = (o: Outcome<unknown> | null) => (o === null || o.ok ? 'ok' : o.error.code)
const issue = (o: Outcome<unknown>) => (o.ok ? '' : JSON.stringify(o.error))

/** Sends mutations as made on the newest version. */
const send = async (s: SheetWorld, ...ms: Loose[]) => s.apply(ms.map(wire), await s.basis())

type Loaded = {
  sheetOrder: string[]
  sheets: Record<string, { rowCount: number; mergeData: Range[]; cellData: Record<string, unknown> }>
}
const sheetOf = async (s: SheetWorld) => {
  const book = (await s.load()).workbook as unknown as Loaded
  const sheet = book.sheets[tab]
  if (!sheet) throw new Error('no tab')
  return sheet
}

describe('a forged mutation', () => {
  test('cannot name a tab after something every object already has', async () => {
    const s = await sheetWorld()
    for (const id of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      const r = await send(s, {
        id: 'sheet.mutation.insert-sheet',
        params: { sheet: { id, name: id, rowCount: 5, columnCount: 5 } },
        cells: [],
        rows: [],
        cols: [],
        merges: [],
        tab: { name: id, settings: {} },
        order: [tab, id],
      })
      expect(code(r)).toBe('invalid')
    }
    s.w.close()
  })

  test('cannot move rows with a range that ends before it starts', async () => {
    const s = await sheetWorld()
    const r = await send(s, {
      id: 'sheet.mutation.move-rows',
      params: { subUnitId: tab, sourceRange: range(999, 0, 0, 0), targetRange: range(0, 0, 0, 0) },
      merges: [],
      tab: freeze,
    })
    expect(code(r)).toBe('invalid')
    expect((await sheetOf(s)).rowCount).toBe(1000)
    s.w.close()
  })

  test('cannot leave merges that overlap, end before they start, or cover one cell', async () => {
    const s = await sheetWorld()
    expect(code(await send(s, merge([range(0, 3, 0, 3), range(1, 2, 1, 2)])))).toBe('not_allowed')
    expect(code(await send(s, merge([range(3, 0, 0, 3)])))).toBe('invalid')
    expect(code(await send(s, merge([range(5, 5, 5, 5)])))).toBe('not_allowed')
    expect(code(await send(s, merge([range(0, 1, 0, 1)])))).toBe('ok')
    expect(code(await send(s, merge([range(1, 2, 1, 2)], [range(0, 1, 0, 1), range(1, 2, 1, 2)])))).toBe('not_allowed')
    expect((await sheetOf(s)).mergeData).toEqual([range(0, 1, 0, 1)])
    s.w.close()
  })

  test('must bring all of its readback and nothing outside its range', async () => {
    const s = await sheetWorld()
    const { cells: _cells, ...withoutCells } = cell(0, 0, { v: 1 })
    expect(code(await send(s, withoutCells))).toBe('invalid')
    expect(code(await send(s, { ...cell(0, 0, { v: 1 }), merges: [range(0, 3, 0, 3)] }))).toBe('invalid')
    expect(code(await send(s, { ...cell(0, 0, { v: 1 }), tab: { name: 'x', settings: {} } }))).toBe('invalid')
    expect(code(await send(s, { ...cell(0, 0, { v: 1 }), cells: [[tab, 9, 9, { v: 1 }]] }))).toBe('invalid')
    expect(code(await send(s, { ...cell(0, 0, { v: 1 }), rows: [[0, { hd: 1 }]] }))).toBe('invalid')
    const other = [
      [tab, 0, 0, { v: 1 }],
      [tab, 0, 1, { v: 1 }],
    ]
    expect(code(await send(s, { ...cell(0, 0, { v: 1 }), cells: other }))).toBe('invalid')
    expect((await sheetOf(s)).cellData).toEqual({})
    s.w.close()
  })

  test('changing one setting of a tab cannot rename it, and the last tab stays in view', async () => {
    const s = await sheetWorld()
    const hide = { id: 'sheet.mutation.set-worksheet-hidden', params: { subUnitId: tab } }
    expect(code(await send(s, { ...hide, tab: { name: 'x', settings: { hidden: 1 } } }))).toBe('not_allowed')
    expect(code(await send(s, { ...hide, tab: { name: 'x', settings: { hidden: 0 } } }))).toBe('ok')
    expect(JSON.stringify((await s.load()).workbook.sheets)).not.toContain('"name":"x"')
    s.w.close()
  })

  test('cannot make a sheet larger than the limits', async () => {
    const s = await sheetWorld()
    const rows = (rowCount: number) => ({
      id: 'sheet.mutation.set-worksheet-row-count',
      params: { subUnitId: tab, rowCount },
      merges: [],
      tab: freeze,
    })
    expect(code(await send(s, rows(limits.rows)))).toBe('ok')
    expect(code(await send(s, rows(limits.rows + 1)))).toBe('invalid')
    expect(
      code(
        await send(s, {
          id: 'sheet.mutation.insert-row',
          params: { subUnitId: tab, range: range(0, 0, 0, 0) },
          rows: [[0, null]],
          cells: [],
          merges: [],
          tab: freeze,
        }),
      ),
    ).toBe('invalid')
    s.w.close()
  }, 20_000)

  test('naming more cells than one request may touch is refused before they are counted out', async () => {
    const s = await sheetWorld()
    const started = performance.now()
    for (const r of [
      range(0, limits.rows - 1, 0, limits.columns - 1),
      range(0, 1e15, 0, 1),
      range(0, Infinity, 0, 1),
    ]) {
      const params = { subUnitId: tab, range: r, order: {} }
      expect(scopeOf('sheet.mutation.reorder-range', params as unknown as JsonObject)).toBeNull()
      expect(code(await send(s, { id: 'sheet.mutation.reorder-range', params, cells: [] }))).toBe('invalid')
    }
    expect(performance.now() - started).toBeLessThan(500)
    s.w.close()
  })

  test('cannot carry a formula or a cell past the limits', async () => {
    const s = await sheetWorld()
    expect(code(await send(s, cell(0, 0, { f: `=${'1+'.repeat(limits.formulaLength / 2)}1` })))).toBe('invalid')
    let deep: JsonObject = { a: 1 }
    for (let i = 0; i < 5000; i++) deep = { a: deep }
    expect(code(await send(s, cell(0, 0, { v: 1, s: deep })))).toBe('invalid')
    s.w.close()
  })
})

test('undoing cannot bring back a merge over one made since', async () => {
  const s = await sheetWorld()
  await send(s, merge([range(0, 3, 0, 3)]))
  const gone = await send(s, {
    id: 'sheet.mutation.remove-worksheet-merge',
    params: { subUnitId: tab, ranges: [range(0, 3, 0, 3)] },
    merges: [],
  })
  expect(code(await send(s, merge([range(2, 5, 2, 5)])))).toBe('ok')
  const changeId = gone.ok ? gone.change?.changeId : undefined
  const undone = await s.w.invoke(s.ann.session, 'history.undo', { projectId: s.project, changeId })
  expect(code(undone)).toBe('undo_conflict')
  expect((await sheetOf(s)).mergeData).toEqual([range(2, 5, 2, 5)])
  s.w.close()
})

describe('two people at once', () => {
  test('merging in different places works; merging over each other does not', async () => {
    const s = await sheetWorld()
    const start = await s.basis()
    expect(code(await s.apply([wire(merge([range(0, 1, 0, 1)]))], start))).toBe('ok')
    expect(code(await s.apply([wire(merge([range(4, 5, 7, 8)]))], start))).toBe('ok')
    expect((await sheetOf(s)).mergeData).toEqual([range(0, 1, 0, 1), range(4, 5, 7, 8)])
    expect(code(await s.apply([wire(merge([range(1, 2, 1, 2)]))], start))).not.toBe('ok')
    expect((await sheetOf(s)).mergeData).toHaveLength(2)
    s.w.close()
  })

  test('removing a merge leaves the ones made elsewhere since', async () => {
    const s = await sheetWorld()
    await send(s, merge([range(0, 1, 0, 1)]))
    const start = await s.basis()
    expect(code(await s.apply([wire(merge([range(4, 5, 7, 8)], [range(0, 1, 0, 1), range(4, 5, 7, 8)]))], start))).toBe(
      'ok',
    )
    const unmerge = {
      id: 'sheet.mutation.remove-worksheet-merge',
      params: { subUnitId: tab, ranges: [range(0, 1, 0, 1)] },
      merges: [],
    }
    expect(code(await s.apply([wire(unmerge)], start))).toBe('ok')
    expect((await sheetOf(s)).mergeData).toEqual([range(4, 5, 7, 8)])
    s.w.close()
  })

  test('a second tab with the same name is refused, with the name in the reason', async () => {
    const s = await sheetWorld()
    const a = await s.open()
    const b = await s.open()
    const made = async (w: typeof a, name: string) => w.engine.record(() => w.engine.book.insertSheet(name))
    const [first, second] = [await made(a, '預算'), await made(b, '預算')]
    a.engine.dispose()
    b.engine.dispose()
    expect(code(await s.apply(first, a.basis))).toBe('ok')
    const r = await s.apply(second, b.basis)
    expect(code(r)).toBe('not_allowed')
    expect(issue(r)).toContain('預算')
    s.w.close()
  })

  test('deleting the row a new validation ends on is refused, not left with a validation on nothing', async () => {
    const s = await sheetWorld()
    const b = await s.open()
    const set = await s.step((book, api) =>
      book
        .getActiveSheet()
        .getRange('A1:A10')
        .setDataValidation(api.newDataValidation().requireValueInList(['a', 'b']).build()),
    )
    expect(code(set.outcome)).toBe('ok')
    const m = await b.engine.record(() => b.engine.book.getActiveSheet().deleteRows(9, 1))
    b.engine.dispose()
    expect(code(await s.apply(m, b.basis))).toBe('conflict')
    // Made again on what is there now, Univer shortens the validation itself.
    expect(code((await s.step((book) => book.getActiveSheet().deleteRows(9, 1))).outcome)).toBe('ok')
    const rules = JSON.stringify((await s.load()).workbook.resources)
    expect(rules).toContain('\\"endRow\\":8')
    s.w.close()
  })
})

/** Mulberry32: the same sequence every run. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('whatever a client sends is refused, or leaves a sheet that still loads and calculates', async () => {
  const next = random(20260925)
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T
  const maybe = (p: number) => next() < p
  const ids = Object.keys(mutationKinds)
  const place = () => (maybe(0.9) ? int(12) : pick([-1, 999, 1000, 1e15, 1.5, Number.NaN, '3', null]))
  const tabId = () => (maybe(0.85) ? pick([tab, tab, 'b']) : pick(['__proto__', 'constructor', '', 'nope', 5]))
  const someRange = () => {
    const [r, c] = [int(10), int(10)]
    return maybe(0.75)
      ? range(r, r + int(3), c, c + int(3))
      : { startRow: place(), endRow: place(), startColumn: place(), endColumn: place() }
  }
  const rangesOf = () => Array.from({ length: 1 + int(3) }, someRange)
  const content = () =>
    pick<unknown>([
      { v: 1, t: 2 },
      { v: '文字', t: 1 },
      { f: '=A1+B2' },
      { f: '=SUM(A:A)' },
      { f: '=b!A1' },
      { f: '=(((' },
      { f: '=', v: 1 },
      { v: 1, s: { bg: 'x', n: 1, bd: 5 } },
      { v: 1, s: 'missing' },
      { p: { body: {} } },
      { p: { x: 1 } },
      { p: { body: { dataStream: '粗體\r\n' } } },
      { p: { body: { dataStream: 5 } } },
      { si: 'gone' },
      { v: { a: 1 } },
      null,
      5,
      [],
    ])
  const matrix = () => ({ [String(place())]: { [String(place())]: content() } })
  const dim = () => pick<unknown>([{ h: 30 }, { w: 30 }, { hd: 1 }, { h: -5 }, { hd: 'x' }, null, 7])
  const settings = () =>
    pick<unknown>([
      {},
      { hidden: 1 },
      { hidden: 0 },
      { freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 } },
      { freeze: 5 },
      { freeze: { xSplit: -1, ySplit: 1e9, startRow: -4, startColumn: 1e9 } },
      { tabColor: 9 },
      { defaultRowHeight: -3 },
      { showGridlines: 'x' },
    ])
  const paramsOf = (): Record<string, unknown> => {
    const id = tabId()
    return {
      unitId: 'x',
      subUnitId: id,
      sheetId: id,
      cellValue: matrix(),
      range: someRange(),
      ranges: rangesOf(),
      sourceRange: someRange(),
      targetRange: someRange(),
      fromRange: someRange(),
      toRange: someRange(),
      from: { subUnitId: tabId(), value: {} },
      to: { subUnitId: tabId(), value: {} },
      rowCount: maybe(0.8) ? 5 + int(30) : place(),
      columnCount: maybe(0.8) ? 5 + int(30) : place(),
      sheet: { id: pick(['b', 'c', '__proto__']), name: pick(['b', 'c', '']), rowCount: place(), columnCount: place() },
      name: pick(['b', 'c', '', '工作表1']),
      order: pick([0, 1, -1, {}]),
      values: { '0': { ranges: rangesOf() } },
      rowData: { [String(place())]: dim() },
      columnData: { [String(place())]: dim() },
      rowsAutoHeightInfo: [{ row: place(), autoHeight: 20 }],
      row: place(),
      col: place(),
      noteId: pick(['n1', 'n2', '__proto__']),
      note: pick<unknown>([{ id: 'n1', note: 'hi' }, { id: 'n2', note: 'x', width: 1, height: 1 }, { note: 5 }, {}]),
      newPosition: { row: place(), col: place() },
      ruleId: pick(['r1', 'r2', '__proto__']),
      rule: pick<unknown>([
        { uid: 'r1', type: 'list', formula1: 'a,b', ranges: rangesOf() },
        { uid: 'r2', type: 'custom', formula1: '=((', ranges: rangesOf() },
        { uid: 'r1', type: 5, ranges: rangesOf() },
        { uid: '__proto__', type: 'list', ranges: rangesOf() },
        { uid: 'r2', ranges: 7 },
      ]),
      payload: {
        type: int(5),
        payload: pick<unknown>([rangesOf(), { type: 'list', formula1: 'x' }, { ranges: [] }, 5]),
      },
    }
  }
  /** Mostly the readback the params ask for, so that the checks behind it are reached too. */
  const readback = (id: string, p: Record<string, unknown>) => {
    const scope = scopeOf(id, p as unknown as JsonObject)
    if (!scope || maybe(0.1)) return { cells: [[tabId(), place(), place(), content()]], merges: rangesOf() }
    return {
      ...(scope.cells && { cells: scope.cells.map(([t, r, c]) => [t, r, c, content()]) }),
      ...(scope.rows && { rows: scope.rows.map((r) => [r, dim()]) }),
      ...(scope.cols && { cols: scope.cols.map((c) => [c, dim()]) }),
      ...(scope.whole && { cells: [[scope.tab, 0, 0, content()]], rows: [], cols: [] }),
      ...(scope.merges && { merges: rangesOf().slice(0, int(3)) }),
      ...(scope.settings && { tab: { name: pick(['b', 'c', '工作表1']), settings: settings() } }),
      ...(scope.order && { order: pick([[tab, 'b'], ['b', tab], ['__proto__'], []]) }),
    }
  }

  const s = await sheetWorld()
  const seen = { ok: 0, refused: 0 }
  const accepted = new Set<string>()
  for (let i = 0; i < 4000; i++) {
    const batch = Array.from({ length: 1 + int(2) }, () => {
      const id = pick(ids)
      const params = paramsOf()
      return wire({ id, params, ...readback(id, params) })
    })
    const r = await s.apply(batch, await s.basis())
    if (!r.ok) {
      expect(['invalid', 'not_allowed', 'conflict']).toContain(r.error.code)
      seen.refused += 1
      continue
    }
    seen.ok += 1
    for (const m of batch) accepted.add(m.id)
    if (seen.ok % 5 !== 0) continue
    const { workbook } = await s.load()
    const engine = openEngine(workbook)
    try {
      await engine.recalc()
      expect(engine.book.getSheets()).toHaveLength(workbook.sheetOrder.length)
      engine.book.save()
    } catch (e) {
      throw new Error(`after ${JSON.stringify(batch).slice(0, 1500)}: ${String(e)}`)
    } finally {
      engine.dispose()
    }
  }
  expect(seen.ok).toBeGreaterThan(300)
  expect(seen.refused).toBeGreaterThan(300)
  expect(accepted.size).toBeGreaterThan(20)
  s.w.close()
}, 120_000)
