/** The spreadsheet's isolate: every formula and every agent edit runs here, never in the server (calc.ts). */
import { serve } from '../../isolate/serve'
import type { Rect } from './a1'
import { openEngine } from './engine'
import type { Axis } from './layout'
import type { WorkbookJson } from './snapshot'
import type { CellJson, WireMutation } from './wire'

/** One agent edit, already checked against the sheet it was made for. */
export type Edit =
  | { readonly kind: 'values'; readonly rect: Rect; readonly values: readonly (readonly EditValue[])[] }
  | { readonly kind: 'insert' | 'delete'; readonly axis: Axis; readonly at: number; readonly count: number }
export type EditValue = { readonly f: string } | { readonly v: string | number | boolean | null }

/** Each formula cell's value by position, per tab. A list of pairs: tab ids are other people's strings. */
export type Computed = [tab: string, cells: [row: number, col: number, value: CellJson | null][]][]

type Engine = ReturnType<typeof openEngine>

async function act(engine: Engine, tab: string, edit: Edit) {
  const sheet = engine.book.getSheetBySheetId(tab)
  if (!sheet) throw new Error('the tab is not in the workbook')
  if (edit.kind === 'values') {
    const { r0, c0, r1, c1 } = edit.rect
    const cells = edit.values.map((row) =>
      row.map((v) => ('f' in v ? { f: v.f, v: null, p: null, si: null } : { v: v.v, f: null, p: null, si: null })),
    )
    await sheet.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1).setValues(cells as never)
    return
  }
  const { at, count } = edit
  if (edit.axis === 'row')
    await (edit.kind === 'insert' ? sheet.insertRowsBefore(at, count) : sheet.deleteRows(at, count))
  else await (edit.kind === 'insert' ? sheet.insertColumnsBefore(at, count) : sheet.deleteColumns(at, count))
}

async function withEngine<T>(workbook: WorkbookJson, use: (engine: Engine) => Promise<T>): Promise<T> {
  const engine = openEngine(workbook)
  try {
    return await use(engine)
  } finally {
    engine.dispose()
  }
}

export const jobs = {
  recalc: (workbook: WorkbookJson): Promise<Computed> =>
    withEngine(workbook, async (engine) => [...(await engine.recalc())]),

  /** The mutations go out before calculating, so an edit is not lost with a calculation that never ends. */
  edit: (
    input: { readonly workbook: WorkbookJson; readonly tab: string; readonly edit: Edit },
    emit: (mutations: WireMutation[]) => void,
  ): Promise<{ mutations: WireMutation[]; computed: Computed }> =>
    withEngine(input.workbook, async (engine) => {
      const mutations = await engine.record(() => act(engine, input.tab, input.edit))
      emit(mutations)
      return { mutations, computed: [...(await engine.recalc())] }
    }),
}

await serve(jobs)
