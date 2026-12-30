/**
 * The project's databases as SQL tables, for agents: every table of every database, joined freely. An
 * agent gets a copy of what it may see (sql/query.ts), so SQL here only ever reads, and writing stays
 * with write_rows, which keeps the version check, the record and undo.
 */
import { defineAction, type ReadView } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import {
  foldName,
  mentions,
  mostDatabases,
  qualifies,
  type SqlAnswer,
  type SqlTable,
  type SqlTables,
  type SqlValue,
  select,
} from '../../sql/query'
import { firstTableId } from './ids'
import { loadTable } from './links'
import { countRows, type DbTable, loadColumns, loadTables, loadViews, type StoredColumn } from './load'
import { type CellValue, type Column, type ColumnType, idsOf, isBlank, limits, namedValue, refOf } from './model'

const t = text.database.sql
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`

/** What a query returns at most, in rows and in characters of JSON. */
const most = { rows: 500, chars: 500_000 }

/** How a table is written in SQL. */
type Table = {
  readonly table: DbTable
  readonly title: string
  /** The database's name, for "database"."table". */
  readonly database: string
  readonly name: string
  /** No other table a caller sees has the name, so it says enough by itself. */
  readonly unique: boolean
  /** Its database, where that has no other table: the database's name means this one. */
  readonly alone: boolean
  /** What to write in a statement. */
  readonly sql: string
  readonly columns: readonly { readonly name: string; readonly column: StoredColumn }[]
}

const rowIdName = '_row_id'
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`

/** What no name may be: nothing, one SQLite keeps for itself, or one that looks like an id. */
const reserved = (name: string) => name === '' || name.includes('\0') || /^(?:sqlite_|nd_|tbl_)/.test(foldName(name))

/** A database goes by its title. Without a title of its own it goes by title and id, or by the id alone. */
function databaseNames(nodes: readonly NodeRow[]): (node: NodeRow) => string {
  const used = counted(nodes.map((n) => n.title.trim()))
  return ({ id, title }) => {
    const name = title.trim()
    if (reserved(name) || ['main', 'temp'].includes(foldName(name))) return id
    if (used.get(foldName(name)) === 1) return name
    const long = `${name} (${id})`
    return used.has(foldName(long)) ? id : long
  }
}

function counted(names: readonly string[]): ReadonlyMap<string, number> {
  const used = new Map<string, number>()
  for (const n of names) used.set(foldName(n), (used.get(foldName(n)) ?? 0) + 1)
  return used
}

function columnNames(columns: readonly StoredColumn[]): Table['columns'] {
  const used = new Set([rowIdName, ...columns.map((c) => foldName(c.name))])
  const given = new Set([rowIdName])
  return columns.map((column) => {
    let name = column.name.replaceAll('\0', ' ')
    if (given.has(foldName(name))) name = `${name} (${column.id})`
    while (given.has(foldName(name)) || (name !== column.name && used.has(foldName(name)))) name += '_'
    given.add(foldName(name))
    return { name, column }
  })
}

function tablesOf(view: ReadView): Table[] {
  const nodes = view.nodes().filter((n) => n.kind === 'database')
  const nameOf = databaseNames(nodes)
  const found = nodes.flatMap((n) => {
    const tables = loadTables(view, n.id as NodeId)
    // A web page that knows only the database means the table it started with, as everywhere else.
    const main = view.throughApp() ? firstTableId(n.id as NodeId) : null
    return tables.map((table) => ({
      table,
      title: n.title,
      database: nameOf(n),
      name: reserved(table.name) ? table.id : table.name,
      alone: tables.length === 1 || table.id === main,
    }))
  })
  const used = counted(found.map((t) => t.name))
  return found.map((t) => {
    const unique = used.get(foldName(t.name)) === 1
    const alone = t.alone && (foldName(t.database) === foldName(t.name) ? unique : !used.has(foldName(t.database)))
    const sql = alone ? quoted(t.database) : unique ? quoted(t.name) : `${quoted(t.database)}.${quoted(t.name)}`
    return { ...t, unique, alone, sql, columns: columnNames(loadColumns(view, t.table)) }
  })
}

/** The tables a statement can be about: those whose name, or a name that means them, is in it. */
function readBy(sql: string, tables: readonly Table[]) {
  // Only these have to be a database of their own, of which SQLite takes few. `景點.名稱` is a table and its column.
  const databases = new Set(tables.filter((t) => qualifies(sql, t.database, [t.name])).map((t) => t.database))
  const read = tables.filter(
    (t) =>
      mentions(sql, t.table.id) ||
      ((t.unique || databases.has(t.database)) && mentions(sql, t.name)) ||
      (t.alone && mentions(sql, t.database, t.table.nodeId)),
  )
  const attached = new Set(read.filter((t) => databases.has(t.database)).map((t) => t.database))
  const ambiguous = new Map(
    tables.filter((t) => !t.unique && mentions(sql, t.name)).map((t) => [foldName(t.name), t.name]),
  )
  return { read, attached, ambiguous: [...ambiguous.values()] }
}

/** Numbers are REAL, so dividing two whole amounts does not drop the rest. */
const sqlTypes: { readonly [T in ColumnType]: SqlTable['columns'][number]['type'] } = {
  text: 'TEXT',
  number: 'REAL',
  date: 'TEXT',
  bool: 'INTEGER',
  select: 'TEXT',
  multi: 'TEXT',
  url: 'TEXT',
  file: 'TEXT',
  relation: 'TEXT',
}

function sqlValue(value: CellValue | undefined, column: Column): SqlValue {
  if (column.type === 'bool') return value === true ? 1 : 0
  if (value === undefined || isBlank(value, column)) return null
  // Row ids, which are what the other table's _row_id is joined with.
  if (column.type === 'relation') return JSON.stringify(idsOf(value).filter((id) => refOf(column, id)))
  if (column.type === 'file') return JSON.stringify(idsOf(value).flatMap((id) => refOf(column, id)?.name ?? []))
  const named = namedValue(value, column)
  if (typeof named === 'object') return JSON.stringify(named)
  return typeof named === 'boolean' ? Number(named) : named
}

/** The tables with their rows: together no more than one full table holds. */
function copyOf(view: ReadView, { read, attached, ambiguous }: ReturnType<typeof readBy>): SqlTables {
  let size = 0
  const tables = read.map(({ table, database, name, unique, alone, columns }): SqlTable => {
    const loaded = loadTable(view, table)
    const linked = new Map(loaded.columns.map((c) => [c.id, c]))
    const rows = loaded.rows.map((r) => {
      const row = [r.id, ...columns.map(({ column }) => sqlValue(r.cells[column.id], linked.get(column.id) ?? column))]
      for (const v of row) size += typeof v === 'string' ? v.length : 1
      return row
    })
    if (size > limits.size) fail.invalid([{ path: 'sql', message: t.tooBig }])
    const within = attached.has(database)
    // Under a name it shares, a table is only in its own database.
    const own = within || unique ? name : table.id
    return {
      name: own,
      database: within ? database : null,
      // A database whose title cannot be a name goes by its id, which is then here twice.
      aliases: [...new Set([table.id, ...(alone ? [table.nodeId, database] : [])])].filter(
        (n) => foldName(n) !== foldName(own),
      ),
      columns: [
        { name: rowIdName, type: 'TEXT' as const },
        ...columns.map(({ name, column }) => ({ name, type: sqlTypes[column.type] })),
      ],
      rows,
    }
  })
  return { tables, ambiguous }
}

/** Enough to correct a name with, without repeating a large project in every error. */
function known(tables: readonly Table[], read: readonly Table[]): string {
  const shown = read.length ? read : tables
  const list = shown.slice(0, 20).map((x) => t.table(x.sql, text.joins.list(x.columns.slice(0, 40).map((c) => c.name))))
  return list.length ? t.known(list, 2000) : t.none
}

function refuse(r: Extract<SqlAnswer, { ok: false }>, tables: readonly Table[], read: readonly Table[]): never {
  if (r.why === 'busy') return fail.notAllowed(t.busy)
  if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
  const because = (message: string) => fail.invalid([{ path: 'sql', message }])
  if (r.why === 'sql')
    return because(t.failed(r.message, known(tables, r.message.includes('no such table') ? [] : read)))
  if (r.why !== 'ambiguous') return because(t.refused[r.why])
  const same = tables.filter((x) => foldName(x.name) === foldName(r.name)).slice(0, 20)
  return because(t.ambiguous(r.name, text.joins.list(same.map((x) => x.sql))))
}

export const listTables = defineAction({
  name: 'database.tables',
  summary: text.database.actions.tables,
  mcp: { tool: 'list_tables' },
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run(view) {
    const tables = tablesOf(view)
    const sqlOf = new Map<string, string>(tables.map((x) => [x.table.id, x.sql]))
    const relation = tables.flatMap((from) =>
      from.columns.flatMap(({ name, column }) => {
        const to = column.type === 'relation' && sqlOf.get(column.target ?? '')
        return to ? [t.join(from.sql, quoted(name), to)] : []
      }),
    )[0]
    const databases = new Map<NodeId, Table[]>()
    for (const x of tables) databases.set(x.table.nodeId, [...(databases.get(x.table.nodeId) ?? []), x])
    return {
      basis: view.basis(),
      databases: [...databases].map(([nodeId, own]) => ({
        database: own[0]?.title ?? '',
        nodeId,
        tables: own.map(({ table, sql, columns }) => ({
          table: table.name,
          tableId: table.id,
          sql,
          rows: countRows(view, table),
          // Not for an app's page, which has no use for how a table is looked at (decision 64).
          ...(view.throughApp()
            ? {}
            : { views: loadViews(view, table).map((v) => ({ viewId: v.view_id, name: v.name, type: v.type })) }),
          columns: columns.map(({ name, column: { type, options, target, required } }) => ({
            name,
            type,
            ...(options.length ? { options: options.slice(0, 50).map((o) => o.name) } : {}),
            ...(required ? { required } : {}),
            // As in `sql`. null: deleted, or nothing the caller may see.
            ...(type === 'relation' ? { linksTo: sqlOf.get(target ?? '') ?? null } : {}),
          })),
        })),
      })),
      ...(relation ? { join: relation } : {}),
    }
  },
})

export const querySql = defineAction({
  name: 'database.sql',
  summary: text.database.actions.sql,
  mcp: { tool: 'query_sql' },
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    projectId: ProjectIdSchema,
    sql: z.string().min(1).max(20_000),
    limit: z.number().int().min(1).max(most.rows).default(100),
  }),
  example: { projectId: exampleProject, sql: 'SELECT name FROM sqlite_schema', limit: 100 },
  async run(view, { sql, limit }, { payer }) {
    const basis = view.basis()
    const tables = tablesOf(view)
    const asked = readBy(sql, tables)
    if (asked.attached.size > mostDatabases) {
      fail.invalid([{ path: 'sql', message: t.tooManyDatabases(mostDatabases) }])
    }
    const r = await select(payer, sql, copyOf(view, asked), { rows: limit, chars: most.chars })
    if (r.ok) {
      return {
        basis,
        columns: r.columns,
        rows: r.rows,
        total: r.total,
        more: r.rows.length < r.total,
        tables: asked.read.map(({ table, title, sql }) => ({
          database: title,
          nodeId: table.nodeId,
          table: table.name,
          tableId: table.id,
          sql,
        })),
      }
    }
    return refuse(r, tables, asked.read)
  },
})
