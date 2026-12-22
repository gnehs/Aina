import type { BuildId, LoginId, NodeId, ProjectId, UserId } from '../core/ids'
import type { Db } from './sqlite'

export type AppHost = { readonly label: string; readonly projectId: ProjectId; readonly nodeId: NodeId }
export type AppSession = {
  readonly loginId: LoginId
  readonly userId: UserId
  readonly label: string
  /** The build being previewed; null is whatever is live. */
  readonly buildId: BuildId | null
  readonly stateHash: string | null
  readonly expiresAt: string
}
type HostRow = { label: string; project_id: ProjectId; node_id: NodeId }
type SessionRow = {
  login_id: LoginId
  user_id: UserId
  label: string
  build_id: BuildId | null
  state_hash: string | null
  expires_at: string
}

const toHost = (r: HostRow): AppHost => ({ label: r.label, projectId: r.project_id, nodeId: r.node_id })
const toSession = (r: SessionRow): AppSession => ({
  loginId: r.login_id,
  userId: r.user_id,
  label: r.label,
  buildId: r.build_id,
  stateHash: r.state_hash,
  expiresAt: r.expires_at,
})

/** The part of aina.db for agent-made web pages: their addresses, and the logins that opened one. */
export function createAppTables(db: Db) {
  const hostOf = (node: NodeId) => {
    const r = db.get<HostRow>('SELECT label, project_id, node_id FROM app_hosts WHERE node_id = ?', [node])
    return r ? toHost(r) : null
  }
  return {
    hostOf,
    host(label: string): AppHost | null {
      const r = db.get<HostRow>('SELECT label, project_id, node_id FROM app_hosts WHERE label = ?', [label])
      return r ? toHost(r) : null
    },
    /** The node's label, claiming the first of `wanted` nobody has when it has none yet. */
    claimHost(project: ProjectId, node: NodeId, wanted: readonly string[]): AppHost {
      for (const label of wanted) {
        const had = hostOf(node)
        if (had) return had
        db.run('INSERT OR IGNORE INTO app_hosts (label, project_id, node_id) VALUES (?, ?, ?)', [label, project, node])
      }
      const claimed = hostOf(node)
      if (!claimed) throw new Error(`claimHost: every label for ${node} is taken`)
      return claimed
    },

    insertSession(stage: 'code' | 'session', hash: string, s: AppSession, now: string): void {
      db.run('DELETE FROM app_sessions WHERE expires_at <= ?', [now])
      db.run(
        `INSERT INTO app_sessions (hash, stage, state_hash, login_id, user_id, label, build_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [hash, stage, s.stateHash, s.loginId, s.userId, s.label, s.buildId, s.expiresAt],
      )
    },
    session(hash: string): AppSession | null {
      const r = db.get<SessionRow>("SELECT * FROM app_sessions WHERE hash = ? AND stage = 'session'", [hash])
      return r ? toSession(r) : null
    },
    /** Reads a code and uses it up. */
    takeCode(hash: string): AppSession | null {
      const r = db.get<SessionRow>("DELETE FROM app_sessions WHERE hash = ? AND stage = 'code' RETURNING *", [hash])
      return r ? toSession(r) : null
    },
  }
}
