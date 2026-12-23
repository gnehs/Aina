import { FUniver } from '@univerjs/core/facade'
import { FWorkbook, FWorksheet } from '@univerjs/sheets/facade'
import { openEngine } from '../kinds/sheet/engine'

/** The one cell being typed in, as on a page: Univer has a single cell editor. */
let entry: { row: number; col: number; value: string } | null = null

/** What Univer's UI packages add to these objects and the sheet editor uses. */
class WorkbookOnScreen extends FWorkbook {
  isCellEditing() {
    return entry !== null
  }
  async endEditingAsync(save: boolean) {
    const typed = entry
    entry = null
    if (typed && save) this.getActiveSheet().getRange(typed.row, typed.col).setValue(typed.value)
    return true
  }
}
class WorksheetOnScreen extends FWorksheet {
  getScrollState() {
    return { sheetViewStartRow: 0, sheetViewStartColumn: 0, offsetX: 0, offsetY: 0 }
  }
  scrollToCell() {
    return this
  }
}
class UniverOnScreen extends FUniver {
  setPermissionDialogVisible() {}
}

/**
 * Stands in for `createUniver` of @univerjs/presets where there is no browser: the real Univer model,
 * commands and events, with a cell editor that a test types into by hand.
 */
export function headlessUniver() {
  FUniver.extend(UniverOnScreen)
  FWorkbook.extend(WorkbookOnScreen)
  FWorksheet.extend(WorksheetOnScreen)
  entry = null
  const engine = openEngine({
    id: 'empty',
    name: '',
    sheetOrder: ['s'],
    sheets: { s: { id: 's' } },
    styles: {},
  } as never)
  engine.api.disposeUnit(engine.book.getId())
  return {
    univerAPI: engine.api,
    univer: { dispose: () => engine.dispose() },
    /** Starts typing in a cell and does not press Enter. */
    type(row: number, col: number, value: string) {
      entry = { row, col, value }
    },
  }
}
