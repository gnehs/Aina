import { CellValueType, type DependencyOverride, getNumfmtParseValueFilter, numfmt } from '@univerjs/core'
import { type ISheetClipboardHook, ISheetClipboardService, SheetClipboardService } from '@univerjs/preset-sheets-core'
import { exactOf, readablePaste } from './pasted-html'

/** Gives cells the value the clipboard named, before Univer guesses one from their text. */
const exactValues: ISheetClipboardHook = {
  id: 'aina.exact-values',
  // Lowest first, whatever the type's comment says: this must come before the default hook, at 0.
  priority: -1,
  onPasteCells(_from, _to, data) {
    data.forValue((_row, _col, cell) => {
      const exact = typeof cell?.v === 'string' ? exactOf(cell.v) : null
      if (!exact) return
      const format = (pattern: string) => {
        cell.s = { ...(typeof cell.s === 'object' ? cell.s : null), n: { pattern } }
      }
      if ('number' in exact) {
        cell.v = exact.number
        cell.t = CellValueType.NUMBER
        if (exact.format && numfmt.isValidFormat(exact.format)) format(exact.format)
      } else {
        cell.v = exact.text
        cell.t = CellValueType.STRING
        if (getNumfmtParseValueFilter(exact.text)) format('@')
      }
    })
    return { undos: [], redos: [] }
  },
}

/** Univer's clipboard, with pasted HTML rewritten before Univer reads it. */
class PasteService extends SheetClipboardService {
  constructor(...dependencies: ConstructorParameters<typeof SheetClipboardService>) {
    super(...dependencies)
    this.disposeWithMe(this.addClipboardHook(exactValues))
  }

  /** From the menu, where the page asks the browser for the clipboard. */
  override paste(...[item, ...rest]: Parameters<SheetClipboardService['paste']>) {
    const readable: ClipboardItem = {
      types: item.types,
      presentationStyle: item.presentationStyle,
      getType: async (type) => {
        const blob = await item.getType(type)
        return type === 'text/html' ? new Blob([readablePaste(await blob.text())], { type }) : blob
      },
    }
    return super.paste(readable, ...rest)
  }

  /** From the keyboard, with what the paste event brought. */
  override legacyPaste(...[html, ...rest]: Parameters<SheetClipboardService['legacyPaste']>) {
    return super.legacyPaste(html && readablePaste(html), ...rest)
  }
}

export const pasteOverride: DependencyOverride = [[ISheetClipboardService, { useClass: PasteService }]]
