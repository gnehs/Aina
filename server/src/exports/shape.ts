/**
 * What passes from the server to the exporting child: a spool file of JSON lines, a head and then the
 * content in chunks, so neither side ever holds one huge string. The child hands the finished file back
 * piece by piece (isolate/files.ts) and answers only with what did not fit.
 */
import type { Lost } from '../imports/shape'
import type { Column } from '../kinds/database/model'
import type { DocBlock } from '../kinds/doc/blocks'
import type { CellJson, JsonObject, Range } from '../kinds/sheet/wire'

export type { Lost }

export const exportFormats = ['xlsx', 'csv', 'docx', 'md'] as const
export type ExportFormat = (typeof exportFormats)[number]

export type SheetTab = {
  readonly name: string
  readonly settings: JsonObject
  readonly merges: readonly Range[]
  readonly rowData: Readonly<Record<number, JsonObject>>
  readonly colData: Readonly<Record<number, JsonObject>>
  readonly notes: readonly { readonly row: number; readonly col: number; readonly note: JsonObject }[]
  readonly rules: readonly JsonObject[]
}
export type SheetCell = readonly [tab: number, row: number, col: number, cell: CellJson]

export type ImageSource = { readonly path: string; readonly name: string; readonly mime: string }

export type TableHead = {
  readonly name: string
  readonly columns: readonly Column[]
  readonly widths: Readonly<Record<string, number>>
  readonly rows: number
}

export type Head =
  | { readonly kind: 'sheet'; readonly tabs: readonly SheetTab[] }
  | {
      readonly kind: 'database'
      /** In the order of the items, `rows` of which are each one's. */
      readonly tables: readonly TableHead[]
    }
  | {
      readonly kind: 'doc'
      readonly title: string
      /** By block id; absent for a picture whose file is gone. */
      readonly images: Readonly<Record<string, ImageSource>>
      /** What the node of an embed is called for this reader, by the block's id. */
      readonly titles: Readonly<Record<string, string>>
    }
/** One item per cell, row or block, in order. */
export type Item = SheetCell | Readonly<Record<string, unknown>> | { readonly block: DocBlock; readonly md: string }

export type ExportJob = {
  readonly spool: string
  readonly format: ExportFormat
  /** Where Aina is opened, to complete links that only work inside it. */
  readonly siteUrl: string
}
export type ExportResult = { readonly extension: string; readonly mime: string; readonly lost: readonly Lost[] }

export type Spooled = { readonly head: Head; readonly items: Item[] }

export function readSpool(bytes: Buffer): Spooled {
  const lines = bytes.toString('utf8').split('\n')
  const head = JSON.parse(lines[0] ?? 'null') as Head
  const items: Item[] = []
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (line) for (const item of JSON.parse(line) as Item[]) items.push(item)
  }
  return { head, items }
}

/** XML 1.0 has no place for most control characters or half a surrogate pair; either makes a file unopenable. */
export const xmlSafe = (s: string): string =>
  s.toWellFormed().replace(/(?![\t\n\r\u007f-\u009f])\p{Cc}|[\uFFFE\uFFFF]/gu, '')
