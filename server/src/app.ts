import { mkdirSync } from 'node:fs'
import { createInvoke } from './actions/invoke'
import { createServices } from './actions/services'
import { type Authenticate, createHttpApp, type StaticHandler } from './adapters/http'
import { agentSessionFromToken } from './auth/session'
import { createGate } from './gate/gate'
import { loadMigrations, migrate, preMigrationCopier, srcRoot } from './migrations/migrate'
import { registry, resolveTable } from './registry'
import { createSnapshots } from './snapshots/engine'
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
  const snapshots = createSnapshots({
    // A copied data.db is itself the scratch file; it needs no pre-migration copy of its own.
    upgrade: (db) => migrate(db, migrations.project, () => db.path),
  })
  const services = createServices({ aina, stores, gate, snapshots, tables: resolveTable })
  const invoke = createInvoke({ aina, gate, services })

  /** Bearer tokens only, this round. Cookie sessions and OIDC plug in here, each ending in auth/session.ts. */
  const authenticate: Authenticate = (request, surface) => {
    const header = request.headers.get('authorization') ?? ''
    const token = header.match(/^Bearer\s+(\S+)$/i)?.[1]
    return token ? agentSessionFromToken(aina, token, { kind: surface }) : null
  }

  return {
    paths,
    aina,
    stores,
    gate,
    services,
    invoke,
    registry,
    http: (opts: { authenticate?: Authenticate; staticFiles?: StaticHandler[] } = {}) =>
      createHttpApp({
        registry,
        invoke,
        authenticate: opts.authenticate ?? authenticate,
        staticFiles: opts.staticFiles ?? [],
      }),
    close() {
      stores.closeAll()
      ainaFile.close()
    },
  }
}

export type Aina = ReturnType<typeof openAina>
