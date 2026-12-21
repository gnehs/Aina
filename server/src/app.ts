import { mkdirSync } from 'node:fs'
import { createGate } from './gate/gate'
import { loadMigrations, migrate, preMigrationCopier, srcRoot } from './migrations/migrate'
import { createAinaDb } from './store/aina-db'
import { dataPaths } from './store/paths'
import { createProjectStores } from './store/project-store'
import { openDb } from './store/sqlite'

/**
 * Assembly: aina.db → project stores → gate. Everything that needs a connection gets it injected here.
 * Opening runs pending migrations (with the pre-migration copy) and moves any events or outbox rows a
 * crash left behind.
 */
export function openAina(dataDir: string) {
  const paths = dataPaths(dataDir)
  mkdirSync(paths.root, { recursive: true })
  const ainaFile = openDb(paths.ainaDb)
  migrate(ainaFile, loadMigrations(srcRoot, 'aina'), preMigrationCopier(paths.preMigration, 'aina'))
  const aina = createAinaDb(ainaFile)
  const migrations = { project: loadMigrations(srcRoot, 'project'), log: loadMigrations(srcRoot, 'log') }
  const stores = createProjectStores({
    paths,
    aina,
    migrate: (db, kind, label) => {
      migrate(db, migrations[kind], preMigrationCopier(paths.preMigration, label))
    },
  })
  stores.drainEvents()
  const gate = createGate({ aina, stores })

  return {
    paths,
    aina,
    stores,
    gate,
    close() {
      stores.closeAll()
      ainaFile.close()
    },
  }
}

export type Aina = ReturnType<typeof openAina>
