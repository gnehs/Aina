import {
  CommandType,
  Disposable,
  ICommandService,
  IUniverInstanceService,
  LocaleType,
  mergeLocales,
  Univer,
  type Workbook,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverDataValidationPlugin } from '@univerjs/data-validation'
import { FormulaCalculationTriggerService, UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import sheetsZhTW from '@univerjs/sheets/locale/zh-TW'
import { UniverSheetsDataValidationPlugin } from '@univerjs/sheets-data-validation'
import dvZhTW from '@univerjs/sheets-data-validation/locale/zh-TW'
import { ImageFormulaCellInterceptorController, UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import formulaZhTW from '@univerjs/sheets-formula/locale/zh-TW'
import { UniverSheetsNotePlugin } from '@univerjs/sheets-note'
import noteZhTW from '@univerjs/sheets-note/locale/zh-TW'
import '@univerjs/sheets/facade'
import '@univerjs/engine-formula/facade'
import '@univerjs/sheets-formula/facade'
import '@univerjs/sheets-data-validation/facade'
import '@univerjs/sheets-note/facade'
import type { WorkbookJson } from './snapshot'
import { type CellJson, capture, compact, portOf, type WireMutation } from './wire'

/**
 * Holds formula calculation until `recalc` asks for it. Univer otherwise starts calculating as soon as a
 * workbook opens or a cell changes, so recording an edit would wait for every formula in the sheet and
 * be lost with them when they never finish.
 */
class HeldCalculation extends FormulaCalculationTriggerService {
  private released = false
  override start() {
    if (this.released) super.start()
  }
  release() {
    this.released = true
    super.start()
  }
}

/**
 * The formula plugin without the controller that loads an IMAGE() formula's picture. It is the only one
 * of Univer's 520 functions that reaches for the browser (`new Image()`) or the network: the server must
 * not fetch addresses other people write into cells. The cell keeps Univer's own value for IMAGE, "".
 */
class HeadlessFormulas extends UniverSheetsFormulaPlugin {
  override onStarting() {
    super.onStarting()
    this._injector.replace([ImageFormulaCellInterceptorController, { useValue: new Disposable() as never }])
  }
}

/**
 * A headless Univer (decision 15-6 §4): no UI or rendering plugins, the same formula engine and the same
 * mutations as the browser. Formulas are other people's programs, so the server runs this only in an
 * isolate (engine-child.ts, layers.ts restrictedSymbols); tests open it directly.
 */
export function openEngine(workbook: WorkbookJson) {
  const univer = new Univer({
    locale: LocaleType.ZH_TW,
    locales: { [LocaleType.ZH_TW]: mergeLocales(sheetsZhTW, formulaZhTW, dvZhTW, noteZhTW) },
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(HeadlessFormulas)
  univer.registerPlugin(UniverDataValidationPlugin)
  univer.registerPlugin(UniverSheetsDataValidationPlugin)
  univer.registerPlugin(UniverSheetsNotePlugin)
  const injector = univer.__getInjector()
  injector.replace([FormulaCalculationTriggerService, { useClass: HeldCalculation }])
  const api = FUniver.newAPI(univer)
  const book = api.createWorkbook(workbook as never)
  const model = injector.get(IUniverInstanceService).getUnit<Workbook>(book.getId())
  if (!model) throw new Error('engine: workbook did not load')
  const port = portOf(model as never)
  const commands = injector.get(ICommandService)

  return {
    api,
    book,
    port,
    /**
     * Runs `act` and returns the mutations it caused, captured exactly as the browser captures them.
     * Waits until no new mutation arrives for a moment: some follow-ups (note positions, formula
     * reference rewrites) come after the command's promise.
     */
    async record(act: () => unknown): Promise<WireMutation[]> {
      const out: WireMutation[] = []
      const sub = commands.onCommandExecuted((cmd, options) => {
        if (cmd.type !== CommandType.MUTATION) return
        const m = capture(cmd.id, cmd.params, options?.onlyLocal === true, port)
        if (m) out.push(m)
      })
      try {
        const r = act()
        if (r instanceof Promise) await r
        let seen = -1
        while (seen !== out.length) {
          seen = out.length
          await new Promise((resolve) => setTimeout(resolve, 15))
        }
      } finally {
        sub.dispose()
      }
      return out
    },
    /** Recomputes every formula, however long it takes, and returns each formula cell's value by position. */
    async recalc(): Promise<Map<string, [row: number, col: number, value: CellJson | null][]>> {
      const out = new Map<string, [number, number, CellJson | null][]>()
      const formulaCells = () => {
        const cells = new Map<string, [number, number][]>()
        for (const tab of port.order()) {
          const list: [number, number][] = []
          for (const [r, c, cell] of port.cells(tab))
            if (typeof cell.f === 'string' || typeof cell.si === 'string') list.push([r, c])
          cells.set(tab, list)
        }
        return cells
      }
      const before = formulaCells()
      if ([...before.values()].some((l) => l.length)) {
        const formula = api.getFormula()
        const applied = formula.onCalculationResultApplied()
        const held = injector.get(FormulaCalculationTriggerService)
        if (held instanceof HeldCalculation) held.release()
        formula.executeCalculation()
        await applied
      }
      for (const [tab, list] of before) {
        out.set(
          tab,
          list.map(([r, c]) => {
            const cell = port.cell(tab, r, c)
            const value = compact({ v: cell?.v, t: cell?.t })
            return [r, c, (value ?? null) as CellJson | null]
          }),
        )
      }
      return out
    },
    dispose() {
      univer.dispose()
    },
  }
}

export type Engine = ReturnType<typeof openEngine>
