import type { AgentId, NodeId, ProjectId, SecretId, UserId } from '../core/ids'
import type { KeyHolder } from './app-keys'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). Those of an item that is deleted go with it. */
export const appLoginRows: readonly ProjectRows[] = [
  { table: 'app_login_suggestions', where: 'project_id = ?' },
  { table: 'app_logins', where: 'project_id = ?' },
]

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

/** The item an agent thinks a connection should sign in with. It gives nothing: a person chooses. */
export type LoginSuggestion = {
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly connection: string
  readonly holder: KeyHolder
  /** As the connection declared them then. Shown only while it still does. */
  readonly url: string
  readonly fields: readonly string[]
  readonly secretId: SecretId
  readonly agentId: AgentId
  readonly note: string
  readonly at: string
}

type SuggestionRow = {
  url: string
  fields: string
  secret_id: SecretId
  agent_id: AgentId
  note: string
  project_id: ProjectId
  at: string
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
  const tables = ['app_logins', 'app_login_suggestions'] as const
  /** A choice and a suggestion go by the same rules. */
  const clear = (where: string, params: readonly string[]) => {
    for (const table of tables) db.run(`DELETE FROM ${table} WHERE ${where}`, [...params])
  }
  return {
    suggestion(nodeId: NodeId, connection: string, holder: KeyHolder): LoginSuggestion | null {
      const r = db.get<SuggestionRow>(
        'SELECT * FROM app_login_suggestions WHERE node_id = ? AND connection = ? AND holder = ?',
        [nodeId, connection, written(holder)],
      )
      return (
        r && {
          ...{ nodeId, connection, holder, projectId: r.project_id, url: r.url, secretId: r.secret_id },
          fields: JSON.parse(r.fields) as string[],
          ...{ agentId: r.agent_id, note: r.note, at: r.at },
        }
      )
    },
    suggest(s: LoginSuggestion): void {
      db.run(
        `INSERT OR REPLACE INTO app_login_suggestions
           (node_id, project_id, connection, holder, url, fields, secret_id, agent_id, note, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ...[s.nodeId, s.projectId, s.connection, written(s.holder), s.url, JSON.stringify(s.fields)],
          ...[s.secretId, s.agentId, s.note, s.at],
        ],
      )
    },
    unsuggest(nodeId: NodeId, connection: string, holder: KeyHolder): void {
      db.run('DELETE FROM app_login_suggestions WHERE node_id = ? AND connection = ? AND holder = ?', [
        nodeId,
        connection,
        written(holder),
      ])
    },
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
      clear('project_id = ? AND holder = ?', [projectId, userId])
    },
    /** The project changed hands: the new owner agreed to none of what the old one chose for everybody. */
    removeShared(projectId: ProjectId): void {
      clear("project_id = ? AND holder = ''", [projectId])
    },
    /** The project's apps that sign in with any, or were suggested one. */
    apps(projectId: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>(
          `SELECT node_id FROM app_logins WHERE project_id = ?
           UNION SELECT node_id FROM app_login_suggestions WHERE project_id = ?`,
          [projectId, projectId],
        )
        .map((r) => r.node_id)
    },
    /** The app was deleted: whoever brings it back chooses again. */
    forget(nodeId: NodeId): void {
      clear('node_id = ?', [nodeId])
    },
  }
}
