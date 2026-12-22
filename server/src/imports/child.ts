/** The child process that opens files other people made (read.ts). Nothing here can reach a database. */

import { text } from '../core/text'
import { readGiven } from '../isolate/files'
import { serve } from '../isolate/serve'
import type { Column } from '../kinds/database/model'
import { limits } from '../kinds/database/model'
import './exceljs-later'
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
  type WantedTable,
} from './shape'
import { buildRows, type Grid, type Laid, layOut, sampleRows, valueText } from './table'
import { readRows, readText } from './text-file'
import { textTab } from './text-tab'
import { openBook } from './xlsx'

async function answer<T>(work: (lost: ReturnType<typeof losses>) => T | Promise<T>): Promise<Answer<T>> {
  const lost = losses()
  try {
    return { ok: true, value: await work(lost), lost: lost.list() }
  } catch (e) {
    if (e instanceof Unreadable) return { ok: false, message: e.message }
    throw e
  }
}

const bytesOf = (source: Source) => readGiven(source.path)

type Opened = Pick<TableHead, 'encoding' | 'tabs' | 'tab'> & { readonly grid: Grid }

/** Everything of a file that can be a table, and how to open one. */
type Book = {
  readonly tabs: TableHead['tabs']
  /** The ones a person would mean without saying: those they see that hold something, or else the first. */
  readonly usual: readonly string[]
  /** Without a name, the first of `usual`. */
  readonly open: (tab: string | undefined, lost: Losses) => Opened
}

async function bookOf(source: Source, lost: Losses): Promise<Book> {
  if (source.format === 'csv') {
    const { text: s, encoding } = readText(bytesOf(source), source.encoding)
    return { tabs: [], usual: [''], open: () => ({ encoding, tabs: [], tab: '', grid: readRows(s) }) }
  }
  const book = await openBook(bytesOf(source))
  // A hidden tab is often a list the others use.
  const seen = book.sheets.filter((s) => s.ws.state === 'visible' && s.ws.actualRowCount > 0)
  const first = seen[0] ?? book.sheets.find((s) => s.ws.state === 'visible') ?? book.sheets[0]
  const usual = seen.length ? seen.map((s) => s.ws.name) : first ? [first.ws.name] : []
  const tabs = book.sheets.map(({ ws }) => ({
    name: ws.name,
    rows: ws.actualRowCount,
    columns: ws.actualColumnCount,
    usual: usual.includes(ws.name),
  }))
  partsLost(book, lost)
  return {
    tabs,
    usual,
    open(tab, lost) {
      const chosen = tab === undefined ? first : book.sheets.find((s) => s.ws.name === tab)
      if (!chosen) throw new Unreadable(text.imports.unreadable.tab(book.sheets.map((s) => s.ws.name)))
      return { encoding: null, tabs, tab: chosen.ws.name, grid: toGrid(chosen, lost) }
    },
  }
}

const openTable = async (source: Source, tab: string | undefined, lost: Losses): Promise<Opened> =>
  (await bookOf(source, lost)).open(tab, lost)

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

  /** `wanted` null: the usual ones. Together they are no more than one full table, which is what a write can take. */
  tables: ({
    source,
    wanted,
  }: {
    readonly source: Source
    readonly wanted: readonly WantedTable[] | null
  }): Promise<Answer<(ReadTable & { readonly name: string | null })[]>> =>
    answer(async (lost) => {
      const book = await bookOf(source, lost)
      const asked: readonly WantedTable[] = wanted ?? book.usual.map((tab) => ({ tab }))
      if (asked.length > limits.tables) {
        throw new Unreadable(text.imports.unreadable.tooManyTables(asked.length, limits.tables))
      }
      let total = 0
      return asked.map((options) => {
        const here = asked.length > 1 ? lost.within(options.tab ?? '') : lost
        const opened = book.open(options.tab, here)
        const laid = layOut(opened.grid, options, here)
        total += laid.data.length
        if (total > limits.rows) throw new Unreadable(text.imports.unreadable.tooManyRowsInAll(limits.rows))
        return { ...headOf(opened, laid), ...buildRows(laid, here), name: options.name ?? null }
      })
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
      if (source.format === 'csv') return [textTab(readRows(readText(bytesOf(source), source.encoding).text))]
      return toTabs(await openBook(bytesOf(source)), lost)
    }),

  document: (source: Source): Promise<Answer<DocSource>> =>
    answer(async (lost) => {
      const bytes = bytesOf(source)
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

await serve(jobs)
