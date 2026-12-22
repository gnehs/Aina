/**
 * The project's databases as SQL tables, for agents. One database node is one table; the project is what
 * they are joined in. An agent gets a copy of what it may see (sql/query.ts), so SQL here only ever reads,
 * and writing stays with write_rows, which keeps the version check, the record and undo.
 */
import { defineAction, type ReadView } from '../../actions/define'
import { principalOf } from '../../core/actor'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { foldName, mentions, type SqlTable, type SqlValue, select } from '../../sql/query'
import { loadTable } from './links'
import { loadColumns, type StoredColumn } from './load'
import { type CellValue, type Column, type ColumnType, idsOf, isBlank, limits, namedValue, refOf } from './model'
import { dbRowsTable } from './tables'

const t = text.database.sql
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`

/** What a query returns at most, in rows and in characters of JSON. */
const most = { rows: 500, chars: 500_000 }

type Table = {
  readonly nodeId: NodeId
  readonly name: string
  readonly columns: readonly { readonly name: string; readonly column: StoredColumn }[]
}

const rowIdName = '_row_id'

/** A database goes by its title. Without a title of its own it goes by title and id, or by the id alone. */
function tableNames(nodes: readonly NodeRow[]): (node: NodeRow) => string {
  const used = new Map<string, number>()
  for (const n of nodes) used.set(foldName(n.title.trim()), (used.get(foldName(n.title.trim())) ?? 0) + 1)
  return ({ id, title }) => {
    const name = title.trim()
    const reserved = name === '' || name.includes('\0') || foldName(name).startsWith('sqlite_')
    if (reserved || foldName(name).startsWith(idPrefix.node)) return id
    if (used.get(foldName(name)) === 1) return name
    const long = `${name} (${id})`
    return used.has(foldName(long)) ? id : long
  }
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
  const nameOf = tableNames(nodes)
  return nodes.map((n) => {
    const nodeId = n.id as NodeId
    return { nodeId, name: nameOf(n), columns: columnNames(loadColumns(view, nodeId)) }
  })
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

/** The tables the statement can be about, with their rows: together no more than one full database holds. */
function copyOf(view: ReadView, tables: readonly Table[]): SqlTable[] {
  let size = 0
  return tables.map(({ nodeId, name, columns }) => {
    const table = loadTable(view, nodeId)
    const linked = new Map(table.columns.map((c) => [c.id, c]))
    const rows = table.rows.map((r) => {
      const row = [r.id, ...columns.map(({ column }) => sqlValue(r.cells[column.id], linked.get(column.id) ?? column))]
      for (const v of row) size += typeof v === 'string' ? v.length : 1
      return row
    })
    if (size > limits.size) fail.invalid([{ path: 'sql', message: t.tooBig }])
    return {
      name,
      alias: nodeId,
      columns: [
        { name: rowIdName, type: 'TEXT' as const },
        ...columns.map(({ name, column }) => ({ name, type: sqlTypes[column.type] })),
      ],
      rows,
    }
  })
}

/** Enough to correct a name with, without repeating a large project in every error. */
function known(tables: readonly Table[], read: readonly Table[]): string {
  const shown = read.length ? read : tables
  const list = shown.slice(0, 20).map((x) =>
    t.table(
      x.name,
      x.columns
        .slice(0, 40)
        .map((c) => c.name)
        .join('、'),
    ),
  )
  return list.length ? t.known(list.join('；').slice(0, 2000)) : t.none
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
    const nameOf = new Map<string, string>(tables.map((x) => [x.nodeId, x.name]))
    const relation = tables.flatMap((from) =>
      from.columns.flatMap(({ name, column }) => {
        const to = column.type === 'relation' && nameOf.get(column.target ?? '')
        return to ? [t.join(from.name, name, to)] : []
      }),
    )[0]
    return {
      basis: view.basis(),
      tables: tables.map(({ nodeId, name, columns }) => ({
        table: name,
        nodeId,
        rows: view.countOf(dbRowsTable, nodeId),
        columns: columns.map(({ name, column: { type, options, target } }) => ({
          name,
          type,
          ...(options.length ? { options: options.slice(0, 50).map((o) => o.name) } : {}),
          // null: deleted, or nothing the caller may see.
          ...(type === 'relation' ? { linksTo: nameOf.get(target ?? '') ?? null } : {}),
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
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({
    projectId: ProjectIdSchema,
    sql: z.string().min(1).max(20_000),
    limit: z.number().int().min(1).max(most.rows).default(100),
  }),
  example: { projectId: exampleProject, sql: 'SELECT name FROM sqlite_schema', limit: 100 },
  async run(ctx, { sql, limit }) {
    const basis = ctx.view.basis()
    const tables = tablesOf(ctx.view)
    const read = tables.filter((x) => mentions(sql, x.name, x.nodeId))
    const owner = principalOf(ctx.handle.session.actor)
    const r = await select(owner, sql, copyOf(ctx.view, read), { rows: limit, chars: most.chars })
    if (r.ok) {
      return {
        basis,
        columns: r.columns,
        rows: r.rows,
        total: r.total,
        more: r.rows.length < r.total,
        tables: read.map(({ name, nodeId }) => ({ table: name, nodeId })),
      }
    }
    if (r.why === 'busy') return fail.notAllowed(t.busy)
    const message =
      r.why === 'sql'
        ? t.failed(r.message, known(tables, r.message.includes('no such table') ? [] : read))
        : t.refused[r.why]
    return fail.invalid([{ path: 'sql', message }])
  },
})
