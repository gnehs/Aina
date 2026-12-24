/**
 * Reads one node as its reader sees it and spools it for the child. Everything is read through the
 * view, so what a caller cannot see is not in the file. The reading is synchronous; writing it out
 * gives way to other requests between chunks.
 */
import { open } from 'node:fs/promises'
import type { Handle, ReadView } from '../actions/define'
import { titleWithPart } from '../actions/kinds'
import type { ProjectServices } from '../actions/services'
import { fail } from '../core/errors'
import type { NodeId, UserId } from '../core/ids'
import type { NodeRow } from '../core/nodes'
import { FileIdSchema } from '../core/schema'
import { text } from '../core/text'
import type { Losses } from '../imports/shape'
import { loadTable } from '../kinds/database/links'
import { listRows, loadTables, loadView, tableIn } from '../kinds/database/load'
import { filterRows, fitConfig, limits, sortRows } from '../kinds/database/model'
import { viewConfigOf } from '../kinds/database/tables'
import { parseFileUrl } from '../kinds/doc/blocks'
import { loadDoc } from '../kinds/doc/document'
import { locateFile } from '../kinds/files/library'
import { fillValues } from '../kinds/sheet/calc'
import { loadSheet } from '../kinds/sheet/snapshot'
import type { ExportFormat, Head, ImageSource, Item, SheetCell, SheetTab, TableHead } from './shape'

const t = text.exports

export const formatsOf = {
  sheet: ['xlsx', 'csv'],
  database: ['xlsx', 'csv'],
  doc: ['docx', 'md'],
} as const satisfies Record<string, readonly ExportFormat[]>

export type Wanted = {
  readonly nodeId: NodeId
  readonly format: ExportFormat
  readonly tab?: string | undefined
  /** Of a database, by name or id. */
  readonly table?: string | undefined
  readonly currentView?: boolean | undefined
  /** Which view `currentView` means; the first when left out. */
  readonly viewId?: string | undefined
}

export type Collected = {
  readonly head: Head
  readonly items: readonly Item[]
  /** The file's name without its extension. */
  readonly name: string
}

/** More pictures than this in one document are left out. */
const maxImageBytes = 200 * 1024 * 1024
const perChunk = 1000

type Source = {
  readonly view: ReadView
  readonly handle: Handle
  readonly files: ProjectServices['files']
  readonly owner: UserId
  readonly lost: Losses
}

export async function collect(from: Source, wanted: Wanted): Promise<Collected> {
  const node = from.view.node(wanted.nodeId)
  const kind = node.kind
  if (kind !== 'sheet' && kind !== 'database' && kind !== 'doc') {
    return fail.invalid([{ path: 'nodeId', message: t.issues.kind }])
  }
  const possible: readonly ExportFormat[] = formatsOf[kind]
  if (!possible.includes(wanted.format)) {
    fail.invalid([{ path: 'format', message: t.issues.format(text.joins.list(possible)) }])
  }
  if (wanted.tab !== undefined && !(kind === 'sheet' && wanted.format === 'csv')) {
    fail.invalid([{ path: 'tab', message: t.issues.tabOnlyInCsv }])
  }
  if ((wanted.currentView || wanted.viewId !== undefined) && kind !== 'database') {
    fail.invalid([{ path: 'currentView', message: t.issues.viewOnlyInTables }])
  }
  if (wanted.table !== undefined && kind !== 'database') {
    fail.invalid([{ path: 'table', message: t.issues.tableOnlyInDatabase }])
  }
  return { sheet, database, doc }[kind](from, node, wanted)
}

async function sheet({ view, owner, lost }: Source, node: NodeRow, wanted: Wanted): Promise<Collected> {
  const model = loadSheet(view, node.id as NodeId)
  const csv = wanted.format === 'csv'
  const chosen =
    wanted.tab === undefined
      ? (model.tabs.find((tab) => tab.settings.hidden !== 1) ?? model.tabs[0])
      : model.tabs.find((tab) => tab.name === wanted.tab)
  if (csv && !chosen)
    fail.invalid([{ path: 'tab', message: t.issues.noTab(text.joins.list(model.tabs.map((x) => x.name))) }])
  const tabs = csv && chosen ? [chosen] : model.tabs
  const formulas = tabs.some((tab) => [...tab.cells.values()].some((c) => c.f !== undefined || c.si !== undefined))
  if (formulas && (await fillValues(model, owner))) lost.add(t.lost.notCalculated)
  if (csv) {
    lost.add(t.lost.csvLooks)
    const others = model.tabs.length - 1
    if (others) lost.add(t.lost.otherTabs, undefined, others)
  }
  const items: SheetCell[] = []
  for (const [i, tab] of tabs.entries()) {
    for (const [at, cell] of tab.cells) {
      const comma = at.indexOf(',')
      items.push([i, Number(at.slice(0, comma)), Number(at.slice(comma + 1)), cell])
    }
  }
  const head: Head = {
    kind: 'sheet',
    tabs: tabs.map(
      ({ name, settings, merges, rowData, colData, notes, rules }): SheetTab => ({
        name,
        settings,
        merges,
        rowData,
        colData,
        notes,
        rules,
      }),
    ),
  }
  const name = csv && model.tabs.length > 1 && chosen ? `${node.title} - ${chosen.name}` : node.title
  return { head, items, name }
}

async function database({ view, lost }: Source, node: NodeRow, wanted: Wanted): Promise<Collected> {
  const nodeId = node.id as NodeId
  const all = loadTables(view, nodeId)
  // A view is of one table, so with several it has to be said which.
  const one = wanted.table !== undefined || wanted.currentView || wanted.viewId !== undefined
  const chosen = one ? [tableIn(view, nodeId, wanted.table)] : wanted.format === 'csv' ? all.slice(0, 1) : all
  if (wanted.format === 'csv' && !one && all.length > 1) lost.add(t.lost.otherTables, undefined, all.length - 1)
  let size = 0
  const items: Item[] = []
  const tables = chosen.map((table): TableHead => {
    if (chosen.length > 1) {
      for (const r of listRows(view, table)) size += r.cells.length
      if (size > limits.size) fail.notAllowed(t.issues.tooBigTogether)
    }
    const loaded = loadTable(view, table)
    const config = fitConfig(viewConfigOf(loadView(view, table, wanted.viewId)), loaded.columns)
    let rows: readonly (typeof loaded.rows)[number][] = loaded.rows
    // What other tables say about these rows is in those tables.
    let columns = loaded.columns.filter((c) => !c.inverseOf)
    if (wanted.currentView) {
      rows = sortRows(filterRows(rows, loaded.columns, config.filters, config.match), loaded.columns, config.sorts)
      columns = columns.filter((c) => !config.hidden.includes(c.id))
    }
    if (wanted.format === 'xlsx' && columns.some((c) => c.options.length)) lost.add(t.lost.optionColors)
    for (const r of rows) items.push(r.cells)
    return { name: table.name, columns, widths: config.widths, rows: rows.length }
  })
  const [only] = tables
  const partial = all.length > 1 && tables.length === 1 && only
  return { head: { kind: 'database', tables }, items, name: partial ? `${node.title} - ${only.name}` : node.title }
}

async function doc({ view, handle, files, lost }: Source, node: NodeRow): Promise<Collected> {
  const images: Record<string, ImageSource> = {}
  const titles: Record<string, string> = {}
  const seen = new Set<string>()
  let bytes = 0
  const items = loadDoc(view, node.id as NodeId).map(({ block, row }) => {
    if (block.type === 'embed') {
      const title = titleWithPart(view, block.props.target as NodeId, block.props.view)
      if (title !== null) titles[block.id] = title
    }
    if (block.type === 'image') {
      const at = parseFileUrl(block.props.url)
      const fileId = at && FileIdSchema.safeParse(at.fileId).data
      // The version the doc names, as on screen, whether or not the file has a newer one. A deleted file
      // has no picture to give; the child says it is missing.
      if (at && fileId && locateFile(view, fileId, at.version)) {
        const file = files.read(handle, { fileId, version: at.version }, { maxBytes: Number.MAX_SAFE_INTEGER })
        if (!seen.has(file.path)) bytes += file.size
        seen.add(file.path)
        if (bytes <= maxImageBytes) images[block.id] = { path: file.path, name: file.name, mime: file.mime }
        else lost.add(t.lost.tooManyImages)
      }
    }
    return { block, md: row.md }
  })
  return { head: { kind: 'doc', title: node.title, images, titles }, items, name: node.title }
}

/** The head on the first line, then the items a chunk to a line. */
export async function spool(path: string, { head, items }: Collected): Promise<void> {
  const file = await open(path, 'w')
  try {
    await file.write(`${JSON.stringify(head)}\n`)
    for (let i = 0; i < items.length; i += perChunk) {
      await file.write(`${JSON.stringify(items.slice(i, i + perChunk))}\n`)
      await new Promise((resolve) => setImmediate(resolve))
    }
  } finally {
    await file.close()
  }
}
