/** What aina.db has about projects, read from its schema: so it also finds the table somebody forgot to declare. */
import type { ProjectId } from '../core/ids'
import { projectRows } from '../store/belongings'
import type { Db } from '../store/sqlite'

type Key = { readonly table: string; readonly from: string; readonly to: string | null; readonly on_delete: string }
type About = { readonly table: string; readonly goesWith: Key | null }

/** What stays on purpose: which projects were deleted (docs/decisions/36-delete-project.md). */
const stays = ['project_deletions']

/** Every table whose rows are about one project: it names one, or a row of another table that does. */
function aboutProjects(db: Db): About[] {
  const tables = db
    .all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map((t) => ({
      name: t.name,
      columns: db.all<{ name: string }>(`PRAGMA table_info(${t.name})`).map((c) => c.name),
      keys: db.all<Key>(`PRAGMA foreign_key_list(${t.name})`),
    }))
  const found = new Set(['projects', ...tables.filter((t) => t.columns.includes('project_id')).map((t) => t.name)])
  for (let before = 0; before !== found.size; ) {
    before = found.size
    for (const t of tables) if (t.keys.some((k) => found.has(k.table))) found.add(t.name)
  }
  return tables
    .filter((t) => found.has(t.name) && !stays.includes(t.name))
    .map((t) => ({
      table: t.name,
      goesWith: t.keys.find((k) => found.has(k.table) && k.table !== t.name && k.on_delete === 'CASCADE') ?? null,
    }))
}

/** Which rows of a table are one project's, directly or because they go with those of another. null: nobody says. */
function rowsOf(table: string, about: readonly About[], seen: readonly string[] = []): string | null {
  const own = projectRows.find((r) => r.table === table)
  if (own) return own.where
  const key = about.find((t) => t.table === table)?.goesWith
  if (!key || seen.includes(table)) return null
  const theirs = rowsOf(key.table, about, [...seen, table])
  return theirs && `${key.from} IN (SELECT ${key.to ?? 'rowid'} FROM ${key.table} WHERE ${theirs})`
}

/** Tables about projects whose rows would stay when one is deleted. */
export function undeclared(db: Db): string[] {
  const about = aboutProjects(db)
  return about.filter((t) => rowsOf(t.table, about) === null).map((t) => t.table)
}

/** Tables about projects that have nothing of this one, those that go along with another's rows too. */
export function emptyFor(db: Db, project: ProjectId): string[] {
  const about = aboutProjects(db)
  return about
    .filter(({ table }) => {
      const where = rowsOf(table, about)
      return !where || !db.get(`SELECT 1 AS x FROM ${table} WHERE ${where} LIMIT 1`, [project])
    })
    .map((t) => t.table)
}
