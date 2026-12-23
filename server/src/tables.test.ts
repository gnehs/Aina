import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { z } from 'zod'
import type { NodeId } from './core/ids'
import { defineTable, eraseTable } from './core/table'
import { loadMigrations, migrate, srcRoot } from './migrations/migrate'
import { derivedTables, trackedTables } from './registry'
import { openDb } from './store/sqlite'
import { cleanupTempDirs, tempDir } from './testing/tmp'

afterEach(cleanupTempDirs)

test('every tracked table declared in code matches the table its migrations create', () => {
  const db = openDb(join(tempDir(), 'data.db'))
  migrate(db, loadMigrations(srcRoot, 'project'), () => db.path)
  const mismatches: unknown[] = []
  for (const t of [...trackedTables, ...derivedTables]) {
    const info = db.all<{ name: string; pk: number }>(`SELECT name, pk FROM pragma_table_info('${t.name}')`)
    const actual = {
      columns: info.map((c) => c.name).sort(),
      key: info
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name),
    }
    const declared = { columns: [...t.columns, ...(t.derived ? [] : ['_rev'])].sort(), key: [...t.key] }
    if (JSON.stringify(actual) !== JSON.stringify(declared)) mismatches.push({ table: t.name, declared, actual })
  }
  expect(mismatches).toEqual([])
  db.close()
})

/**
 * Someone with a view link reads the rows of these pages as they are stored. A table is only right in here
 * when none of its columns can name a node, a row or a file elsewhere; one that can has a `shown`.
 */
test('the tables whose rows are read as they are stored are these and no more', () => {
  expect([...trackedTables, ...derivedTables].filter((t) => t.asStored).map((t) => t.name)).toEqual([
    '_aina_nodes',
    '_aina_sheet_tabs',
    '_aina_sheet_layout',
    '_aina_sheet_cells',
    '_aina_sheet_merges',
    '_aina_sheet_dims',
    '_aina_sheet_notes',
    '_aina_sheet_validations',
    '_aina_db_tables',
    '_aina_imports',
    '_aina_apps',
    '_aina_sheet_calc',
    '_aina_sheet_calc_state',
    '_aina_sheet_ids',
    '_aina_sheet_screens',
  ])
})

test('a table with rows on nodes does not compile until it says what of them a reader may have', () => {
  const columns = { node_id: z.string(), target: z.string() }
  const common = { name: 'made_up', key: ['node_id'], columns, node: (r: { node_id: string }) => r.node_id as NodeId }
  // @ts-expect-error `shown` is missing
  expect(eraseTable(defineTable({ ...common, key: ['node_id'] })).asStored).toBe(false)
  expect(eraseTable(defineTable({ ...common, key: ['node_id'], shown: 'asStored' })).asStored).toBe(true)
})
