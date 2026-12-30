import type { Change, NodeId } from '../../domain'
import { nodeById } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, shownAddress } from '../format'
import { marked } from '../slot'
import { type Entry, plainBlock, rangesOf } from './changes'

type Row = Change['rows'][number]['after']
type TableDetail = Omit<Extract<NonNullable<Change['detail']>, { change: 'database' }>, 'change'>
type SheetDetail = Extract<NonNullable<Change['detail']>, { change: 'sheet' }>

/** The words of a block, and for something embedded, which page it is. */
export const wordsOf = (row: Row): string | null => {
  const block = plainBlock(row)
  if (!block) return null
  return block.embeds ? text.history.blockEmbed(nodeById(block.embeds)?.title ?? null) : block.text
}
/** A database row by what is readable in it: its words and numbers, without the ids of options. */
const cellsOf = (row: Row) => {
  if (!row || typeof row.cells !== 'string') return null
  const values = Object.values(JSON.parse(row.cells) as Record<string, unknown>)
  const readable = values.filter((v) => typeof v === 'number' || (typeof v === 'string' && !v.startsWith('opt_')))
  return text.joins.list(readable.slice(0, 3).map(String)).slice(0, 60)
}
export const titleOf = (row: Row) => {
  if (row && typeof row.title === 'string') return row.title
  // A database's columns and views go by their name.
  if (row && typeof row.name === 'string') return row.name
  return cellsOf(row) ?? wordsOf(row)
}

export const isDocChange = (c: Change) => c.rows.some((r) => r.table === '_aina_doc_blocks')
/** The app that a change of whom it is open to, or of what it may reach, is about. */
export const reachOf = (detail: Change['detail']): string | null =>
  detail && 'node' in detail && describeReach(detail) !== null ? detail.node : null
export const nodeOf = (c: Change) => {
  const id = c.rows.find((r) => r.node)?.node ?? reachOf(c.detail)
  return id ? nodeById(id) : undefined
}

/** `titled` is how the app's name is put into the line. */
export function describeReach(detail: Change['detail'], titled = (title: string) => title): string | null {
  const d = text.history.describe
  switch (detail?.change) {
    case 'app_reach':
      return d.appReach({
        ...detail,
        title: titled(detail.title),
        opened: detail.opened.map(shownAddress),
        closed: detail.closed.map(shownAddress),
      })
    case 'app_access':
      return d.appAccess({ ...detail, title: titled(detail.title) })
    case 'app_sites':
      return d.appSites({ ...detail, title: titled(detail.title) })
    case 'app_connections':
      return d.appConnections({ ...detail, title: titled(detail.title) })
    default:
      return null
  }
}

export function describeTerminal(detail: Change['detail']): string | null {
  const d = text.history.describe.terminal
  switch (detail?.change) {
    case 'terminal_command':
      return d.command(detail)
    case 'terminal_shell':
      return d.shell(detail.open)
    case 'terminal_paused':
      return d.paused(detail.name, detail.paused)
    case 'terminal_reach':
      return d.reach(detail.what, detail.allowed)
    case 'agent_tool':
      return detail.tool === 'terminal' ? text.history.describe.agentTool('terminal', detail.allowed) : null
    default:
      return null
  }
}

export function describeAutomation(detail: Change['detail']): string | null {
  const d = text.history.describe.automation
  switch (detail?.change) {
    case 'trigger':
      return d.trigger(detail.name, detail.did)
    case 'automation_paused':
      return d.paused(detail.paused)
    case 'automation_site':
      return d.site(detail.site, detail.allowed)
    case 'wake_consent':
      return d.consent(detail.name, detail.agent, detail.allowed)
    case 'secret':
      return d.secret(detail.name, detail.did, detail.kind ?? 'key')
    default:
      return null
  }
}

/** What an undo took back is in the same list, as long as it is not too long ago. */
export type Reading = {
  /** The page whose history this is, which then does not have to be named. */
  readonly page?: NodeId | undefined
  readonly byId?: ReadonlyMap<string, Change>
  /** A page to mark in the line, by its title: see atMark. */
  readonly mark?: string | undefined
}

export function describeEntry(e: Entry, reading: Reading): string {
  if (e.kind === 'one') return describe(e.change, reading)
  const [first] = e.changes
  if (e.kind === 'reason') return first.reason ?? ''
  const folders = new Set(e.changes.map((c) => String(fileIn(c)?.folder ?? '')))
  return text.history.describe.filesAdded(e.changes.length, folders.size === 1 ? ([...folders][0] ?? null) : null)
}

/** One line per change, in words a person reads; built from the rows' before and after values. */
export function describe(c: Change, { page, byId, mark }: Reading = {}): string {
  const d = text.history.describe
  const titled = (title: string) => (title === mark ? marked(title) : title)
  const ran = describeTerminal(c.detail) ?? describeAutomation(c.detail)
  if (ran !== null) return ran
  if (c.detail?.change === 'renamed') return d.projectRenamed(c.detail.from, c.detail.to)
  if (c.detail?.change === 'icon') return d.projectIcon
  if (c.detail?.change === 'apps_auto_publish') return d.appsAutoPublish(c.detail.on)
  if (c.detail?.change === 'agent_tool') return d.agentTool(c.detail.tool, c.detail.allowed)
  const reach = describeReach(c.detail, titled)
  if (reach !== null) return reach
  if (c.detail?.change === 'imported') return d.imported(c.detail.name, c.detail.amount, c.detail.kind)
  if (c.detail?.change === 'restored')
    return d.restoredFrom(titled(c.detail.title), c.detail.name, absoluteTime(c.detail.at))
  const node = nodeOf(c)
  const within = node && node.id !== page ? titled(node.title) : null
  const at = d.where(within, null)
  if (c.action === 'history.undo') {
    const [only] = c.undoes.length === 1 ? c.undoes : []
    const taken = only === undefined ? undefined : byId?.get(only)
    // An undo of an undo of an undo says how many, not all of it.
    return taken ? d.undoOf(describe(taken, { page })) : at + d.undo(c.undoes.length)
  }
  // The document of a row is made and named beside writes to the row, so its node is picked out by its table.
  const own = c.rows.find((r) => r.table === '_aina_nodes')
  if (c.action === 'database.add_doc') return d.addDoc(titled(titleOf(own?.after ?? null) ?? text.history.untitledRow))
  if (isDocChange(c)) {
    const added = c.rows.filter((r) => !r.before && r.after).length
    const removed = c.rows.filter((r) => r.before && !r.after).length
    const changed = c.rows.filter((r) => r.before && r.after && r.before.md !== r.after.md).length
    return at + d.docBlocks(added, changed, removed)
  }
  const first = c.rows[0]
  const title = titled(titleOf(first?.after ?? null) ?? titleOf(first?.before ?? null) ?? text.history.untitledRow)
  if (c.action.startsWith('files.')) return describeFiles(c)
  switch (c.action) {
    case 'tree.create_node':
      return d.create(title)
    case 'tree.rename_node': {
      const to = titled(titleOf(own?.after ?? null) ?? title)
      return d.rename(titled(titleOf(own?.before ?? null) ?? to), to)
    }
    case 'tree.move_node':
      return d.move(title)
    case 'tree.delete_node':
      return d.delete(title) + (c.detail?.change === 'hidden_along' ? d.hiddenAlong(c.detail.nodes) : '')
    case 'tree.restore_node':
      return d.restore(title)
    case 'tree.set_icon':
      return d.icon(title)
    case 'apps.push':
      return c.detail?.change === 'app_pushed' ? d.appPushed(c.detail.message) : d.rows(c.rows.length)
    case 'apps.publish':
      return c.detail?.change === 'app_published'
        ? d.appPublished(titled(node?.title ?? text.history.untitledRow), {
            ...c.detail,
            opened: c.detail.opened?.map(shownAddress) ?? [],
          })
        : d.rows(c.rows.length)
    case 'sheet.apply':
    case 'sheet.edit_range':
    case 'sheet.edit_structure':
      return at + (c.detail?.change === 'sheet' ? describeSheet(c.detail) : d.rows(c.rows.length))
    default:
      if (c.detail?.change === 'database') return tableIn(c.detail, node?.title, within)
      if (c.detail?.change === 'database_tables') {
        const { structure, tables, tableCount } = c.detail
        const [only] = tables
        if (only && tableCount === 1 && !structure.length) return tableIn(only, node?.title, within)
        const more = tableCount > tables.length ? [d.moreTables(tableCount - tables.length)] : []
        return at + d.several([...structure, ...tables.map((x) => tableIn(x, node?.title, null)), ...more])
      }
      return at + d.rows(c.rows.length)
  }
}

/** A table that goes by the name of its database is not named again. */
function tableIn(change: TableDetail, database: string | undefined, within: string | null): string {
  const { table, structure, cells, cellCount, added, addedCount, removed, removedCount } = change
  const d = text.history.describe
  const parts = [...structure]
  if (addedCount) parts.push(d.rowsAdded(added, addedCount))
  if (removedCount) parts.push(d.rowsRemoved(removed, removedCount))
  if (cellCount) parts.push(d.cells([...new Set(cells.map((c) => c.row))], cellCount))
  return d.where(within, table && table !== database ? table : null) + (d.several(parts) || d.rowsMoved)
}

const fileIn = (c: Change) => c.rows.find((r) => r.table === '_aina_files')?.after

/** A file's versions are rows of their own; what happened is told by the files they belong to. */
function describeFiles(c: Change): string {
  const d = text.history.describe
  const files = c.rows.filter((r) => r.table === '_aina_files')
  const [first] = files
  const name = titleOf(first?.after ?? null) ?? text.history.untitledRow
  const what = files.length === 1 ? d.fileOne(name) : d.fileMany(files.length)
  switch (c.action) {
    case 'files.start_own_upload':
      return d.appFolderMade(String(c.rows[0]?.after?.folder ?? ''))
    case 'files.upload': {
      const version = first?.after?.version
      return typeof version === 'number' && version > 1 ? d.fileVersion(name, version) : d.fileAdded(name)
    }
    case 'files.restore_version':
      return d.fileVersionRestored(name)
    case 'files.rename':
      return d.rename(titleOf(first?.before ?? null) ?? name, name)
    case 'files.move':
      return d.filesMoved(what, String(first?.after?.folder ?? ''))
    case 'files.move_folder':
      return d.folderMoved(files.length)
    case 'files.tag':
      return d.filesTagged(what)
    case 'files.delete':
      return d.filesDeleted(what)
    case 'files.restore':
      return d.filesRestored(what)
    default:
      return d.rows(c.rows.length)
  }
}

/** Only old history has these: a sheet write's structure changes in words, and the A1 addresses of its cells. */
function describeSheet({ structure, cells, cellCount }: SheetDetail): string {
  const d = text.history.describe
  // Formula references rewritten by a row insert are not news; name cells only for plain edits.
  if (structure.length || !cells.length) return d.several(structure) || d.sheetOther
  let left = 3
  const places = rangesOf(cells).flatMap(({ tab, ranges }) => {
    const said = ranges.slice(0, left)
    left -= said.length
    return said.length ? [d.sheetCells(tab, said, said.length === ranges.length)] : []
  })
  return d.several(places) + (cellCount > 1 ? d.sheetMany(cellCount) : '')
}
