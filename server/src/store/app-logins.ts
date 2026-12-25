import type { NodeId, ProjectId, SecretId, UserId } from '../core/ids'
import type { KeyHolder } from './app-keys'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). Those of an item that is deleted go with it. */
export const appLoginRows: readonly ProjectRows[] = [{ table: 'app_logins', where: 'project_id = ?' }]

export type AppLogin = {
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly connection: string
  readonly holder: KeyHolder
  /** Both as the screen said when it was chosen. The item is used only while the app still says the same. */
  readonly url: string
  readonly fields: readonly string[]
  readonly secretId: SecretId
  readonly updatedBy: UserId
  readonly updatedAt: string
}

type Row = {
  node_id: NodeId
  project_id: ProjectId
  connection: string
  holder: string
  url: string
  fields: string
  secret_id: SecretId
  updated_by: UserId
  updated_at: string
}

const written = (holder: KeyHolder) => (holder === 'project' ? '' : holder)
const loginOf = (r: Row, holder: KeyHolder): AppLogin => ({
  nodeId: r.node_id,
  projectId: r.project_id,
  connection: r.connection,
  holder,
  url: r.url,
  fields: JSON.parse(r.fields) as string[],
  secretId: r.secret_id,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
})

/** Which item of the password manager each app's connection signs in with (docs/decisions/65). */
export function createAppLoginTable(db: Db) {
  return {
    get(nodeId: NodeId, connection: string, holder: KeyHolder): AppLogin | null {
      const r = db.get<Row>('SELECT * FROM app_logins WHERE node_id = ? AND connection = ? AND holder = ?', [
        nodeId,
        connection,
        written(holder),
      ])
      return r && loginOf(r, holder)
    },
    /** All of one holder's choices in an app, those of connections it no longer declares included. */
    held(nodeId: NodeId, holder: KeyHolder): AppLogin[] {
      return db
        .all<Row>('SELECT * FROM app_logins WHERE node_id = ? AND holder = ? ORDER BY connection', [
          nodeId,
          written(holder),
        ])
        .map((r) => loginOf(r, holder))
    },
    save(l: AppLogin): void {
      db.run(
        `INSERT INTO app_logins (node_id, project_id, connection, holder, url, fields, secret_id, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (node_id, connection, holder) DO UPDATE SET url = excluded.url, fields = excluded.fields,
           secret_id = excluded.secret_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [
          ...[l.nodeId, l.projectId, l.connection, written(l.holder), l.url, JSON.stringify(l.fields)],
          ...[l.secretId, l.updatedBy, l.updatedAt],
        ],
      )
    },
    remove(nodeId: NodeId, connection: string, holder: KeyHolder): void {
      db.run('DELETE FROM app_logins WHERE node_id = ? AND connection = ? AND holder = ?', [
        nodeId,
        connection,
        written(holder),
      ])
    },
    /** Someone left the project, or was removed from it: what they chose there goes. */
    removeHeldBy(projectId: ProjectId, userId: UserId): void {
      db.run('DELETE FROM app_logins WHERE project_id = ? AND holder = ?', [projectId, userId])
    },
    /** The project changed hands: the new owner agreed to none of what the old one chose for everybody. */
    removeShared(projectId: ProjectId): void {
      db.run("DELETE FROM app_logins WHERE project_id = ? AND holder = ''", [projectId])
    },
    /** The project's apps that sign in with any. */
    apps(projectId: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>('SELECT DISTINCT node_id FROM app_logins WHERE project_id = ?', [projectId])
        .map((r) => r.node_id)
    },
    /** The app was deleted: whoever brings it back chooses again. */
    forget(nodeId: NodeId): void {
      db.run('DELETE FROM app_logins WHERE node_id = ?', [nodeId])
    },
  }
}
