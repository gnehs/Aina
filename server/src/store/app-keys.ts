import type { NodeId, ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const appKeyRows: readonly ProjectRows[] = [{ table: 'app_keys', where: 'project_id = ?' }]

/** Whose key or login it is: one person's, or the one the project's owner gave for everybody. */
export type KeyHolder = UserId | 'project'

export type AppKey = {
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly connection: string
  readonly holder: KeyHolder
  /** As the screen said when it was pasted. The key is used only where all of it still says the same. */
  readonly url: string
  readonly header: string
  readonly prefix: string
  /** Whether the app said then that it changes things there. */
  readonly declaredWrite: boolean
  /** Whether whoever pasted it lets the app do so with this key. */
  readonly write: boolean
  readonly sealed: string
  readonly updatedBy: UserId
  readonly updatedAt: string
}

type Row = {
  node_id: NodeId
  project_id: ProjectId
  connection: string
  holder: string
  url: string
  header: string
  prefix: string
  declared_write: number
  write: number
  sealed: string
  updated_by: UserId
  updated_at: string
}

const written = (holder: KeyHolder) => (holder === 'project' ? '' : holder)
const keyOf = (r: Row, holder: KeyHolder): AppKey => ({
  nodeId: r.node_id,
  projectId: r.project_id,
  connection: r.connection,
  holder,
  url: r.url,
  header: r.header,
  prefix: r.prefix,
  declaredWrite: r.declared_write === 1,
  write: r.write === 1,
  sealed: r.sealed,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
})

/**
 * The keys people pasted for apps' connections (docs/decisions/28), sealed by store/vault.ts. They are not
 * the secrets of decision 21: no agent can name one, and nothing sends one but a connection of its app.
 */
export function createAppKeyTable(db: Db) {
  return {
    get(nodeId: NodeId, connection: string, holder: KeyHolder): AppKey | null {
      const r = db.get<Row>('SELECT * FROM app_keys WHERE node_id = ? AND connection = ? AND holder = ?', [
        nodeId,
        connection,
        written(holder),
      ])
      return r && keyOf(r, holder)
    },
    /** All of one holder's keys in an app, those of connections it no longer declares included. */
    held(nodeId: NodeId, holder: KeyHolder): AppKey[] {
      return db
        .all<Row>('SELECT * FROM app_keys WHERE node_id = ? AND holder = ? ORDER BY connection', [
          nodeId,
          written(holder),
        ])
        .map((r) => keyOf(r, holder))
    },
    save(k: AppKey): void {
      db.run(
        `INSERT INTO app_keys (node_id, project_id, connection, holder, url, header, prefix, declared_write, write,
           sealed, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (node_id, connection, holder) DO UPDATE SET url = excluded.url, header = excluded.header,
           prefix = excluded.prefix, declared_write = excluded.declared_write, write = excluded.write, sealed = excluded.sealed,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [
          ...[k.nodeId, k.projectId, k.connection, written(k.holder), k.url, k.header, k.prefix],
          ...[k.declaredWrite ? 1 : 0, k.write ? 1 : 0, k.sealed, k.updatedBy, k.updatedAt],
        ],
      )
    },
    remove(nodeId: NodeId, connection: string, holder: KeyHolder): void {
      db.run('DELETE FROM app_keys WHERE node_id = ? AND connection = ? AND holder = ?', [
        nodeId,
        connection,
        written(holder),
      ])
    },
    /** Someone left the project, or was removed from it: what they pasted there goes. */
    removeHeldBy(projectId: ProjectId, userId: UserId): void {
      db.run('DELETE FROM app_keys WHERE project_id = ? AND holder = ?', [projectId, userId])
    },
    /** The project changed hands: the new owner must not have the old owner's shared keys sent for them. */
    removeShared(projectId: ProjectId): void {
      db.run("DELETE FROM app_keys WHERE project_id = ? AND holder = ''", [projectId])
    },
    /** The project's apps that hold any key. */
    apps(projectId: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>('SELECT DISTINCT node_id FROM app_keys WHERE project_id = ?', [projectId])
        .map((r) => r.node_id)
    },
    /** The app was deleted: whoever brings it back pastes again. */
    forget(nodeId: NodeId): void {
      db.run('DELETE FROM app_keys WHERE node_id = ?', [nodeId])
    },
  }
}
