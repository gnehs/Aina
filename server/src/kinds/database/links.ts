/**
 * What the ids in relation and file columns stand for, for one reader. Only the relation column stores
 * them; the other side is worked out here, so the two can never disagree, and a row that is deleted
 * and restored has its links again. A table that is deleted, one whose database is, and one the reader may
 * not see give the same answer: no name and no rows.
 */
import type { ReadView } from '../../actions/define'
import { fileRefs } from '../../actions/file-refs'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { nodesTable } from '../../core/nodes'
import { text } from '../../core/text'
import { inverseId } from './ids'
import {
  type DbTable,
  databaseNode,
  findRow,
  findTable,
  type LoadedRow,
  listRows,
  loadColumns,
  loadRows,
  loadTables,
  tableIn,
} from './load'
import {
  type Cells,
  type Column,
  cellText,
  fold,
  idIn,
  idsOf,
  isLink,
  type Linked,
  type Links,
  linkColumns,
  type Ref,
  withCells,
} from './model'
import { byPos } from './positions'
import { cellsOf, dbColumnsTable, toColumn } from './tables'

/** How far a name is followed when a table's first column is itself a relation. Two tables can point at each other. */
const DEEP = 2
/** Above this many ids, reading the whole table is quicker than one row at a time. */
export const FEW = 300

/** The table a relation points at, if the reader can see it. */
const targetOf = (view: ReadView, column: Column): DbTable | null =>
  column.target ? findTable(view, column.target) : null

/** What a table is called from another one. A table that is all its database has goes by the database's title. */
export function linkedFrom(view: ReadView, from: NodeId, to: DbTable): Linked {
  const title = view.node(to.nodeId).title
  const alone = loadTables(view, to.nodeId).length === 1
  const label = alone || title === to.name ? title : to.nodeId === from ? to.name : `${title}・${to.name}`
  return { node: to.nodeId, database: title, table: to.name, label }
}

/** The rows of a table by what is in its first column. null: all of them. */
export function rowRefs(view: ReadView, table: DbTable, ids: ReadonlySet<string> | null, depth = 0): Ref[] {
  const [title] = loadColumns(view, table)
  const stored =
    ids && ids.size <= FEW
      ? [...ids].flatMap((id) => findRow(view, table, id) ?? [])
      : listRows(view, table).filter((r) => !ids || ids.has(r.row_id))
  if (!title) return []
  const rows = stored.map((r) => ({ id: r.row_id, cells: cellsOf(r) }))
  const named = isLink(title) ? { ...title, refs: depth < DEEP ? refsFor(view, title, rows, depth + 1) : [] } : title
  return rows.map((r) => ({ id: r.id, name: cellText(r.cells[title.id], named).slice(0, 200) }))
}

const idsIn = (columnId: string, rows: readonly { readonly cells: Cells }[]) => {
  const ids = new Set<string>()
  for (const { cells } of rows) for (const id of idsOf(cells[columnId] ?? [])) ids.add(id)
  return ids
}

/** What the ids of a relation stand for is out of the reader's sight. Of the files, they see all or an app's own. */
const outOfSight = (view: ReadView, column: Column): boolean =>
  column.type === 'relation' && targetOf(view, column) === null

/** The column with what the ids in these rows stand for. */
export const withRefs = <C extends Column>(view: ReadView, column: C, rows: readonly { readonly cells: Cells }[]): C =>
  isLink(column)
    ? { ...column, ...(outOfSight(view, column) ? { to: null } : {}), refs: refsFor(view, column, rows) }
    : column

function refsFor(view: ReadView, column: Column, rows: readonly { readonly cells: Cells }[], depth = 0): Ref[] {
  const ids = idsIn(column.id, rows)
  if (column.type === 'file') return fileRefs(view, ids)
  const target = targetOf(view, column)
  return target ? rowRefs(view, target, ids, depth) : []
}

type Inverse = { readonly column: Column; readonly source: DbTable; readonly from: string }

/** The relation columns of tables the reader can see that point at this one. */
function inversesOf(view: ReadView, table: DbTable, own: readonly Column[]): Inverse[] {
  const taken = new Set(own.map((c) => c.name))
  const found: Inverse[] = []
  for (const r of view.list(dbColumnsTable, { type: 'relation' })) {
    const c = toColumn(r)
    if (c.target !== table.id) continue
    const source = findTable(view, r.table_id)
    if (!source) continue
    const to = linkedFrom(view, table.nodeId, source)
    let name = `${to.label}・${c.name}`
    for (let n = 2; taken.has(name); n++) name = `${to.label}・${c.name} ${n}`
    taken.add(name)
    const column: Column = {
      id: inverseId(source.nodeId, c.id),
      name,
      type: 'relation',
      options: [],
      target: source.id,
      to,
      inverseOf: { column: c.id, name: c.name },
    }
    found.push({ column, source, from: c.id })
  }
  return found
}

export function linksOf(
  view: ReadView,
  table: DbTable,
  columns: readonly Column[],
  rows: readonly { readonly id: string; readonly cells: Cells }[],
): Links {
  const to: Record<string, Linked | null> = {}
  const refs: Record<string, readonly Ref[]> = {}
  for (const c of columns.filter(isLink)) {
    const target = targetOf(view, c)
    if (c.type === 'relation') to[c.id] = target && linkedFrom(view, table.nodeId, target)
    refs[c.id] = refsFor(view, c, rows)
  }
  const inverseCells: Record<string, Record<string, string[]>> = {}
  const pointing = inversesOf(view, table, columns)
  const here = new Set(pointing.length ? rows.map((r) => r.id) : [])
  const inverse = pointing.map(({ column, source, from }) => {
    const used = new Set<string>()
    const linking = listRows(view, source)
      .filter((r) => r.cells.includes(from))
      .sort((a, b) => byPos({ id: a.row_id, pos: a.pos }, { id: b.row_id, pos: b.pos }))
    for (const r of linking) {
      for (const id of idsOf(cellsOf(r)[from] ?? [])) {
        if (!here.has(id)) continue
        const cells = inverseCells[id] ?? {}
        inverseCells[id] = cells
        const linking = cells[column.id]
        if (linking) linking.push(r.row_id)
        else cells[column.id] = [r.row_id]
        used.add(r.row_id)
      }
    }
    return { ...column, refs: rowRefs(view, source, used) }
  })
  return { to, refs, inverse, inverseCells }
}

/**
 * An app may see only the files of its own folder, and is not told that a cell names others: neither by
 * its count nor by its not being empty.
 */
function withSeenFiles(view: ReadView, columns: readonly Column[], rows: LoadedRow[]): LoadedRow[] {
  const files = columns.filter((c) => c.type === 'file')
  if (view.wholeProject() || files.length === 0) return rows
  const seen = files.map((c) => [c.id, new Set(fileRefs(view, idsIn(c.id, rows)).map((r) => r.id))] as const)
  return rows.map((r) => {
    const patch: Record<string, readonly string[] | null> = {}
    for (const [id, there] of seen) {
      const value = r.cells[id]
      const left = value === undefined ? [] : idsOf(value).filter((x) => there.has(x))
      if (value !== undefined) patch[id] = left.length ? left : null
    }
    return { ...r, cells: withCells(r.cells, patch) }
  })
}

/**
 * A table as this reader sees it: its own columns, then the ones other tables' relations add. With `ids`
 * only those rows, and what the columns know of names is only what these rows link to.
 */
export function loadTable(view: ReadView, table: DbTable, ids?: Iterable<string>) {
  const own = loadColumns(view, table)
  const stored = withSeenFiles(view, own, loadRows(view, table, ids))
  const links = linksOf(view, table, own, stored)
  const rows = links.inverse.length
    ? stored.map((r): LoadedRow => ({ ...r, cells: { ...r.cells, ...links.inverseCells[r.id] } }))
    : stored
  return { columns: linkColumns(own, links), rows }
}

/**
 * Whether what `linksOf` says may have changed since `since`, without working it out: which tables are
 * involved and what they are called, and whether any of them was written to.
 */
export function linksState(view: ReadView, table: DbTable, columns: readonly Column[]) {
  const nodes = new Set<NodeId>()
  let files = false
  const follow = (c: Column, depth: number): string | null => {
    if (c.type === 'file') files = true
    if (c.type !== 'relation') return null
    const target = targetOf(view, c)
    if (!target) return null
    nodes.add(target.nodeId)
    const [title] = depth < DEEP ? loadColumns(view, target) : []
    if (title && isLink(title)) follow(title, depth + 1)
    return linkedFrom(view, table.nodeId, target).label
  }
  const own = columns.filter(isLink).map((c) => [c.id, follow(c, 0)])
  const inverse = inversesOf(view, table, columns).map(({ column }) => {
    follow(column, 0)
    return [column.id, column.name]
  })
  return {
    any: own.length + inverse.length > 0,
    shape: Bun.hash(JSON.stringify([own, inverse])).toString(36),
    /** The clock of the last write to anything they are read from. Files belong to no node, so any write counts. */
    changedAt: files ? view.basis() : Math.max(0, ...[...nodes].map((id) => view.changedAt(id))),
  }
}

/** Looks up what a caller wrote in relation and file cells of one table, reading each target once. `from`: its database. */
export function linkReader(view: ReadView, from: NodeId) {
  const all = new Map<string, readonly Ref[]>()
  const everything = (column: Column, target: DbTable | null) => {
    const known = all.get(column.id) ?? (target ? rowRefs(view, target, null) : fileRefs(view, null))
    all.set(column.id, known)
    return known
  }
  return {
    /** The column with the refs that reading `raw` into it needs; null: any name may be asked for. */
    for<C extends Column>(column: C, raw: unknown = null): C {
      if (!isLink(column)) return column
      if (outOfSight(view, column)) return { ...column, to: null, refs: [] }
      const target = column.type === 'relation' ? targetOf(view, column) : null
      const names = Array.isArray(raw) ? raw : [raw]
      const ids = names.map((n) => (typeof n === 'string' ? idIn(n) : null))
      const known = ids.filter((id) => id !== null)
      const refs =
        known.length < ids.length
          ? everything(column, target)
          : target
            ? rowRefs(view, target, new Set(known))
            : fileRefs(view, new Set(known))
      return { ...column, ...(target ? { to: linkedFrom(view, from, target) } : {}), refs }
    },
  }
}

/** The database a caller means, by node id or by title. */
export function databaseNamed(view: ReadView, ref: string, path: string): NodeId {
  const t = text.database.issues
  const byId = view.findNode(ref as NodeId)
  if (byId) return databaseNode(view, ref as NodeId).id as NodeId
  const databases = view.nodes().filter((n) => n.kind === 'database')
  const [found, ...others] = databases.filter((n) => fold(n.title.trim()) === fold(ref.trim()))
  if (found && !others.length) {
    view.depend(nodesTable, { id: found.id })
    return found.id as NodeId
  }
  const message = found
    ? t.manyDatabases(
        ref,
        [found, ...others].map((n) => n.id),
      )
    : t.noDatabase(
        ref,
        databases.slice(0, 20).map((n) => n.title),
      )
  return fail.invalid([{ path, message }])
}

/**
 * The table a relation is to point at. `table` alone is one of the same database, or any by its id;
 * `database` alone is the only table that database has.
 */
export function relationTarget(
  view: ReadView,
  from: NodeId,
  { database, table }: { readonly database?: string | undefined; readonly table?: string | undefined },
  path: string,
): DbTable {
  const t = text.database.issues
  const byId = table === undefined ? null : findTable(view, table)
  const named = database === undefined ? null : databaseNamed(view, database, `${path}.database`)
  if (byId && (named === null || named === byId.nodeId)) return byId
  if (database === undefined && table === undefined)
    return fail.invalid([{ path: `${path}.table`, message: t.needsTable }])
  // An id of a table in another database than the one named is none of its tables.
  return tableIn(view, named ?? from, table, `${path}.table`)
}
