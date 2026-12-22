/**
 * What the ids in relation and file columns stand for, for one reader. Only the relation column stores
 * them; the other side is worked out here, so the two can never disagree, and a row that is deleted
 * and restored has its links again. A database the reader may not see and one that is deleted give the
 * same answer: no title and no rows.
 */
import type { ReadView } from '../../actions/define'
import { fileRefs } from '../../actions/file-refs'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { text } from '../../core/text'
import { inverseId } from './ids'
import { databaseNode, type LoadedRow, loadColumns, loadRows } from './load'
import {
  type Cells,
  type Column,
  cellText,
  fold,
  idIn,
  idsOf,
  isLink,
  type Links,
  linkColumns,
  type Ref,
} from './model'
import { byPos } from './positions'
import { cellsOf, dbColumnsTable, dbRowsTable, toColumn } from './tables'

/** How far a name is followed when a table's first column is itself a relation. Two tables can point at each other. */
const DEEP = 2
/** Above this many ids, reading the whole table is quicker than one row at a time. */
const FEW = 300

/** The database a relation points at, if the reader can see it. */
function targetOf(view: ReadView, column: Column) {
  const node = column.target ? view.findNode(column.target as NodeId) : null
  return node?.kind === 'database' ? { id: node.id as NodeId, title: node.title } : null
}

/** The rows of a table by what is in its first column. null: all of them. */
export function rowRefs(view: ReadView, nodeId: NodeId, ids: ReadonlySet<string> | null, depth = 0): Ref[] {
  const [title] = loadColumns(view, nodeId)
  const stored =
    ids && ids.size <= FEW
      ? [...ids].flatMap((row_id) => view.get(dbRowsTable, { node_id: nodeId, row_id }) ?? [])
      : view.list(dbRowsTable, { node_id: nodeId }).filter((r) => !ids || ids.has(r.row_id))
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

/** `Column.database`; undefined for a file column whose files the reader can see. */
const databaseOf = (view: ReadView, column: Column): string | null | undefined =>
  column.type === 'relation' ? (targetOf(view, column)?.title ?? null) : view.wholeProject() ? undefined : null
const outOfSight = (view: ReadView, column: Column) => (databaseOf(view, column) === null ? { database: null } : {})

/** The column with what the ids in these rows stand for. */
export const withRefs = <C extends Column>(view: ReadView, column: C, rows: readonly { readonly cells: Cells }[]): C =>
  isLink(column) ? { ...column, ...outOfSight(view, column), refs: refsFor(view, column, rows) } : column

function refsFor(view: ReadView, column: Column, rows: readonly { readonly cells: Cells }[], depth = 0): Ref[] {
  const ids = idsIn(column.id, rows)
  if (column.type === 'file') return fileRefs(view, ids)
  const target = targetOf(view, column)
  return target ? rowRefs(view, target.id, ids, depth) : []
}

type Inverse = { readonly column: Column; readonly source: NodeId; readonly from: string }

/** The relation columns of tables the reader can see that point at this one. */
function inversesOf(view: ReadView, nodeId: NodeId, own: readonly Column[]): Inverse[] {
  const taken = new Set(own.map((c) => c.name))
  const found: Inverse[] = []
  for (const r of view.list(dbColumnsTable, { type: 'relation' })) {
    const c = toColumn(r)
    const source = view.findNode(r.node_id as NodeId)
    if (c.target !== nodeId || !source) continue
    let name = `${source.title}・${c.name}`
    for (let n = 2; taken.has(name); n++) name = `${source.title}・${c.name} ${n}`
    taken.add(name)
    const column: Column = {
      id: inverseId(source.id as NodeId, c.id),
      name,
      type: 'relation',
      options: [],
      target: source.id,
      database: source.title,
      inverseOf: { column: c.id, name: c.name },
    }
    found.push({ column, source: source.id as NodeId, from: c.id })
  }
  return found
}

export function linksOf(
  view: ReadView,
  nodeId: NodeId,
  columns: readonly Column[],
  rows: readonly { readonly id: string; readonly cells: Cells }[],
): Links {
  const databases: Record<string, string | null> = {}
  const refs: Record<string, readonly Ref[]> = {}
  for (const c of columns.filter(isLink)) {
    const database = databaseOf(view, c)
    if (database !== undefined) databases[c.id] = database
    refs[c.id] = refsFor(view, c, rows)
  }
  const inverseCells: Record<string, Record<string, string[]>> = {}
  const pointing = inversesOf(view, nodeId, columns)
  const here = new Set(pointing.length ? rows.map((r) => r.id) : [])
  const inverse = pointing.map(({ column, source, from }) => {
    const used = new Set<string>()
    const linking = view
      .list(dbRowsTable, { node_id: source })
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
  return { databases, refs, inverse, inverseCells }
}

/** A table as this reader sees it: its own columns, then the ones other tables' relations add. */
export function loadTable(view: ReadView, nodeId: NodeId) {
  const own = loadColumns(view, nodeId)
  const stored = loadRows(view, nodeId)
  const links = linksOf(view, nodeId, own, stored)
  const rows = links.inverse.length
    ? stored.map((r): LoadedRow => ({ ...r, cells: { ...r.cells, ...links.inverseCells[r.id] } }))
    : stored
  return { columns: linkColumns(own, links), rows }
}

/**
 * Whether what `linksOf` says may have changed since `since`, without working it out: which tables are
 * involved and what they are called, and whether any of them was written to.
 */
export function linksState(view: ReadView, nodeId: NodeId, columns: readonly Column[]) {
  const nodes = new Set<NodeId>()
  let files = false
  const follow = (c: Column, depth: number): string | null => {
    if (c.type === 'file') files = true
    if (c.type !== 'relation') return null
    const target = targetOf(view, c)
    if (!target) return null
    nodes.add(target.id)
    const [title] = depth < DEEP ? loadColumns(view, target.id) : []
    if (title && isLink(title)) follow(title, depth + 1)
    return target.title
  }
  const own = columns.filter(isLink).map((c) => [c.id, follow(c, 0)])
  const inverse = inversesOf(view, nodeId, columns).map(({ column }) => {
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

/** Looks up what a caller wrote in relation and file cells of one table, reading each target once. */
export function linkReader(view: ReadView) {
  const all = new Map<string, readonly Ref[]>()
  const everything = (column: Column, target: NodeId | null) => {
    const known = all.get(column.id) ?? (target ? rowRefs(view, target, null) : fileRefs(view, null))
    all.set(column.id, known)
    return known
  }
  return {
    /** The column with the refs that reading `raw` into it needs; null: any name may be asked for. */
    for<C extends Column>(column: C, raw: unknown = null): C {
      if (!isLink(column)) return column
      if (databaseOf(view, column) === null) return { ...column, database: null, refs: [] }
      const target = column.type === 'relation' ? targetOf(view, column) : null
      const names = Array.isArray(raw) ? raw : [raw]
      const ids = names.map((n) => (typeof n === 'string' ? idIn(n) : null))
      const known = ids.filter((id) => id !== null)
      const refs =
        known.length < ids.length
          ? everything(column, target?.id ?? null)
          : target
            ? rowRefs(view, target.id, new Set(known))
            : fileRefs(view, new Set(known))
      return { ...column, ...(target ? { database: target.title } : {}), refs }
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
  if (found && !others.length) return found.id as NodeId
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
