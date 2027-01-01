/**
 * What passes from the server to the exporting child: a spool file of JSON lines, a head and then the
 * content in chunks, so neither side ever holds one huge string. The child hands the finished file back
 * piece by piece (isolate/files.ts) and answers only with what did not fit.
 */
import type { Language } from '../core/languages'
import type { Lost } from '../imports/shape'
import type { Column } from '../kinds/database/model'
import type { DocBlock } from '../kinds/doc/blocks'

export type { Lost }

export const exportFormats = ['xlsx', 'csv', 'docx', 'md', 'pdf'] as const
export type ExportFormat = (typeof exportFormats)[number]

export type ImageSource = {
  readonly path: string
  readonly name: string
  readonly mime: string
  readonly size: number
  /** For a PDF: the picture the page asks for as `/p/<number>`. Absent: it cannot be shown. */
  readonly number?: number
}

export type PrintFamily = 'tc' | 'sc' | 'jp'
/** Which fonts draw a PDF in each language, the first one first (docs/decisions/87). */
export const printOrder: Readonly<Record<Language, readonly PrintFamily[]>> = {
  'zh-TW': ['tc', 'jp', 'sc'],
  'zh-CN': ['sc', 'tc', 'jp'],
  ja: ['jp', 'tc', 'sc'],
  en: ['tc', 'jp', 'sc'],
}
/** One piece of one of them: a file, and the characters it draws (`unicode-range`). */
export type PrintFace = { readonly family: PrintFamily; readonly weight: 400 | 700; readonly range: string }

export type TableHead = {
  readonly name: string
  readonly columns: readonly Column[]
  readonly widths: Readonly<Record<string, number>>
  readonly rows: number
}

export type Head =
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
/** One item per row or block, in order. */
export type Item = Readonly<Record<string, unknown>> | { readonly block: DocBlock; readonly md: string }

export type ExportJob = {
  readonly spool: string
  readonly format: ExportFormat
  /** Where Aina is opened, to complete links that only work inside it. */
  readonly siteUrl: string
  /** Of whoever asked, for the page a PDF is printed from. */
  readonly language: Language
  /** For a PDF: the pieces of fonts aina can send to the browser. */
  readonly faces?: readonly PrintFace[]
}
export type ExportResult = {
  readonly extension: string
  readonly mime: string
  readonly lost: readonly Lost[]
  /** For a PDF: which of `faces` the page asks for, by their place in that list. */
  readonly fonts?: readonly number[]
}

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
