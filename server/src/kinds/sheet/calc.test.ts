/** Formulas are other people's programs: whatever they do, the server goes on and nothing is lost. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { Outcome } from '../../core/errors'
import { type SheetWorld, sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'
import type { CellJson, WireMutation } from './wire'

afterEach(cleanupTempDirs)

const set = (r: number, c: number, cell: CellJson): WireMutation => ({
  id: 'sheet.mutation.set-range-values',
  params: { subUnitId: 'sheet1', cellValue: { [r]: { [c]: cell } } },
  cells: [['sheet1', r, c, cell]],
})

type Read = {
  values: unknown[][]
  formulas?: (string | null)[][]
  calculation?: { status: string; message: string; unknown: string[] }
}
type Edited = { values: unknown[][]; calculation?: { status: string; message: string } }

async function shared() {
  const s = await sheetWorld()
  const writer = s.w.agentSession(s.w.agent(s.ann, '寫手'))
  const bo = s.w.user('小博')
  s.w.grant(bo, s.project, 'view', s.ann)
  const at = { projectId: s.project, nodeId: s.nodeId }
  return {
    s,
    read: (range: string) => s.w.ok<Read>(bo.session, 'sheet.read', { ...at, range }),
    edit: async (range: string, values: unknown[][]) =>
      s.w.invoke(writer, 'sheet.edit_range', { ...at, basis: await s.basis(), range, values, reason: '測試' }),
  }
}

const okValue = <T>(o: Outcome<unknown>): T => {
  if (!o.ok) throw new Error(JSON.stringify(o.error))
  return o.value as T
}

/** The longest the server went without answering anything else while `work` ran. */
async function longestBlock(work: Promise<unknown>) {
  let last = performance.now()
  let worst = 0
  const tick = setInterval(() => {
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
  }, 2)
  await work
  clearInterval(tick)
  return worst
}

const browserWrote = async (s: SheetWorld, ...cells: WireMutation[]) => okValue(await s.apply(cells, await s.basis()))

/**
 * Little to write, 4 GB to compute. Long texts pass the memory limit in well under a second, long before the
 * time limit even on a busy machine. Without a memory limit it would finish.
 */
const huge = '=SUM(MAKEARRAY(350,350,LAMBDA(r,c,REPT("x",32767))))'

/** Whether the time or the memory limit comes first depends on the machine. */
const stopped = expect.stringMatching(/^(timeout|crashed)$/)

/** K1:T1000 each add up the whole block they are in: about 15 s and 6 GB of work. */
function heavy(): WireMutation {
  const cells = Array.from({ length: 10_000 }, (_, i) => [Math.floor(i / 10), 10 + (i % 10)] as const)
  const cellValue: Record<number, Record<number, CellJson>> = {}
  for (const [r, c] of cells) cellValue[r] = { ...cellValue[r], [c]: { f: '=' } }
  return {
    id: 'sheet.mutation.set-range-values',
    params: { subUnitId: 'sheet1', cellValue },
    cells: cells.map(([r, c]) => ['sheet1', r, c, { f: `=SUM($A$1:$T$1000)*0+ROW()+${c}` }] as const),
  }
}

describe('formulas that need a browser or the network', () => {
  test('IMAGE is kept as it is: written by an agent, or read back after a person wrote it', async () => {
    const { s, read, edit } = await shared()
    expect(okValue<Edited>(await edit('A1:B1', [['=IMAGE("http://127.0.0.1:9/x.png")', '=1+1']])).values).toEqual([
      ['', 2],
    ])
    await browserWrote(s, set(1, 0, { f: '=IMAGE("http://127.0.0.1:9/y.png")' }))
    const r = await read('A1:B2')
    expect(r.formulas?.[1]?.[0]).toBe('=IMAGE("http://127.0.0.1:9/y.png")')
    expect(r.values).toEqual([
      ['', 2],
      ['', null],
    ])
    expect(r.calculation).toBeUndefined()
    s.w.close()
  })

  test('nothing reaches the network', async () => {
    const hits: string[] = []
    const trap = Bun.serve({ port: 0, fetch: (r) => new Response(String(hits.push(r.url))) })
    const url = `http://127.0.0.1:${trap.port}/x`
    const { s, edit } = await shared()
    const r = okValue<Edited>(
      await edit('A1:A5', [
        [`=IMAGE("${url}")`],
        [`=WEBSERVICE("${url}")`],
        [`=IMPORTDATA("${url}")`],
        [`=HYPERLINK("${url}","x")`],
        [`=RTD("${url}")`],
      ]),
    )
    expect(r.values.map((v) => v[0])).toEqual(['', '#NAME?', '#NAME?', null, '#NAME?'])
    expect(hits).toEqual([])
    await trap.stop(true)
    s.w.close()
  })
})

test('formulas that take too long do not block the server, lose no write, and reads say what is unknown', async () => {
  const { s, read, edit } = await shared()
  okValue(await edit('A1:B1', [[2, '=A1*10']]))
  await browserWrote(s, heavy())
  const write = edit('C1', [['=A1+1']])
  expect(await longestBlock(write)).toBeLessThan(500)
  expect(okValue<Edited>(await write)).toMatchObject({ values: [[null]], calculation: { status: stopped } })

  // B1 keeps its last value; C1 never had one.
  const first = read('A1:C1')
  expect(await longestBlock(first)).toBeLessThan(500)
  expect(await first).toMatchObject({
    values: [[2, 20, null]],
    formulas: [[null, '=A1*10', '=A1+1']],
    calculation: { status: stopped, unknown: ['C1'] },
  })
  // The same version is not tried again for every reader.
  const t0 = performance.now()
  expect((await read('B1:C1')).calculation?.status).toEqual(stopped)
  expect(performance.now() - t0).toBeLessThan(1000)
  // A range without formulas needs no calculation at all.
  expect((await read('A1:A3')).calculation).toBeUndefined()
  s.w.close()
}, 60_000)

test('a formula that needs too much memory ends its own calculation and nothing else', async () => {
  const { s, read, edit } = await shared()
  const wrote = okValue<Edited>(await edit('A1:B1', [[huge, 3]]))
  expect(wrote).toMatchObject({ values: [[null, 3]], calculation: { status: 'crashed' } })
  expect(await read('A1:B1')).toMatchObject({
    values: [[null, 3]],
    calculation: { status: 'crashed', unknown: ['A1'] },
  })
  // Taking the formula out makes everything current again.
  expect(okValue<Edited>(await edit('A1', [['=B1*2']]))).toMatchObject({ values: [[6]] })
  expect((await read('A1:B1')).calculation).toBeUndefined()
  s.w.close()
}, 60_000)

describe('results are computed once per version', () => {
  test('readers of the same version share one calculation, and a later edit is seen', async () => {
    const { s, read } = await shared()
    const slow = '=SUM(MAKEARRAY(1000,1000,LAMBDA(r,c,1)))'
    await browserWrote(s, set(0, 0, { v: 1, t: 2 }), set(0, 1, { f: `${slow}+A1` }))
    const t0 = performance.now()
    const both = await Promise.all([read('B1'), read('B1')])
    const once = performance.now() - t0
    expect(both.map((r) => r.values)).toEqual([[[1_000_001]], [[1_000_001]]])
    const t1 = performance.now()
    await read('B1')
    expect(performance.now() - t1).toBeLessThan(once / 2)
    await browserWrote(s, set(0, 0, { v: 5, t: 2 }))
    expect((await read('B1')).values).toEqual([[1_000_005]])
    s.w.close()
  })

  test('an agent write that changes nothing does not mark old results as current', async () => {
    const { s, read, edit } = await shared()
    okValue(await edit('A1:B1', [[1, '=A1*10']]))
    okValue(await edit('A1', [[1]]))
    await browserWrote(s, set(0, 0, { v: 5, t: 2 }))
    expect((await read('A1:B1')).values).toEqual([[5, 50]])
    s.w.close()
  })
})
