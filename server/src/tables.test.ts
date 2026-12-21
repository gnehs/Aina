import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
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
