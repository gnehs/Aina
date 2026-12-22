/** The child process that opens files other people made (read.ts). Nothing here can reach a database. */

import { text } from '../core/text'
import { serve } from '../isolate/serve'
import type { Column } from '../kinds/database/model'
import { partsLost, toGrid, toTabs } from './book'
import { readDocText, readDocx } from './document'
import { type MappedRow, type Mapping, mapRows } from './mapping'
import {
  type Answer,
  type BookTab,
  type DocSource,
  type Losses,
  losses,
  type ReadTable,
  type Source,
  type TableHead,
  type TableOptions,
  Unreadable,
} from './shape'
import { buildRows, type Grid, type Laid, layOut, sampleRows, valueText } from './table'
import { readRows, readText } from './text-file'
import { textTab } from './text-tab'
import { openBook } from './xlsx'

async function answer<T>(work: (lost: Losses) => T | Promise<T>): Promise<Answer<T>> {
  const lost = losses()
  try {
    return { ok: true, value: await work(lost), lost: lost.list() }
  } catch (e) {
    if (e instanceof Unreadable) return { ok: false, message: e.message }
    throw e
  }
}

const bytesOf = (source: Source) => Bun.file(source.path).bytes()

type Opened = Pick<TableHead, 'encoding' | 'tabs' | 'tab'> & { readonly grid: Grid }

async function openTable(source: Source, tab: string | undefined, lost: Losses): Promise<Opened> {
  if (source.format === 'csv') {
    const { text: s, encoding } = readText(await bytesOf(source), source.encoding)
    return { encoding, tabs: [], tab: '', grid: readRows(s) }
  }
  const book = await openBook(await bytesOf(source))
  // The first one people see; a file's first tab may be a hidden list its others use.
  const shown = book.sheets.find((s) => s.ws.state === 'visible') ?? book.sheets[0]
  const chosen = tab === undefined ? shown : book.sheets.find((s) => s.ws.name === tab)
  if (!chosen) throw new Unreadable(text.imports.unreadable.tab(book.sheets.map((s) => s.ws.name)))
  partsLost(book, lost)
  return {
    encoding: null,
    tabs: book.sheets.map(({ ws }) => ({ name: ws.name, rows: ws.actualRowCount, columns: ws.actualColumnCount })),
    tab: chosen.ws.name,
    grid: toGrid(chosen, lost),
  }
}

const headOf = ({ encoding, tabs, tab }: Opened, laid: Laid): TableHead => ({
  encoding,
  tabs,
  tab,
  headerRow: laid.headerRow,
  columns: laid.columns,
  total: laid.data.length,
})

type TableInput = { readonly source: Source; readonly options: TableOptions }

const jobs = {
  /** What the table looks like: its columns, and the first rows as they stand in the file. */
  peek: ({ source, options }: TableInput): Promise<Answer<TableHead & { readonly sample: string[][] }>> =>
    answer(async (lost) => {
      const opened = await openTable(source, options.tab, lost)
      const laid = layOut(opened.grid, options, lost)
      buildRows(laid, lost)
      const sample = laid.data
        .slice(0, sampleRows)
        .map((r) => laid.columns.map((c) => valueText(r.values[c.source - 1]).slice(0, 200)))
      return { ...headOf(opened, laid), sample }
    }),

  table: ({ source, options }: TableInput): Promise<Answer<ReadTable>> =>
    answer(async (lost) => {
      const opened = await openTable(source, options.tab, lost)
      const laid = layOut(opened.grid, options, lost)
      return { ...headOf(opened, laid), ...buildRows(laid, lost) }
    }),

  /** The rows for a database that is already there, each value read as the column it goes into. */
  rows: ({
    source,
    options,
    columns,
    mapping,
  }: TableInput & { readonly columns: readonly Column[]; readonly mapping: Mapping | null }): Promise<
    Answer<TableHead & { readonly mapping: Mapping; readonly rows: readonly MappedRow[]; readonly sample: string[][] }>
  > =>
    answer(async (lost) => {
      const opened = await openTable(source, options.tab, lost)
      const laid = layOut(opened.grid, { ...options, columns: undefined }, lost)
      const mapped = mapRows(laid, columns, mapping, lost)
      const sample = laid.data
        .slice(0, sampleRows)
        .map((r) => laid.columns.map((c) => valueText(r.values[c.source - 1]).slice(0, 200)))
      return { ...headOf(opened, laid), ...mapped, sample }
    }),

  book: (source: Source): Promise<Answer<BookTab[]>> =>
    answer(async (lost) => {
      if (source.format === 'csv') return [textTab(readRows(readText(await bytesOf(source), source.encoding).text))]
      return toTabs(await openBook(await bytesOf(source)), lost)
    }),

  document: (source: Source): Promise<Answer<DocSource>> =>
    answer(async (lost) => {
      const bytes = await bytesOf(source)
      switch (source.format) {
        case 'docx':
          return readDocx(bytes, lost)
        case 'markdown':
        case 'html':
        case 'text':
          return readDocText(bytes, source.format, source.encoding, lost)
        default:
          throw new Error(`no document in ${source.format}`)
      }
    }),
}
export type ImportJobs = typeof jobs

serve(jobs)
