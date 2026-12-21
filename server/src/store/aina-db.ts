import type { GrantRole, ProjectFacts } from '../core/access'
import type { ChangeRecord } from '../core/change'
import {
  type AgentId,
  type LoginId,
  type LoginLinkId,
  newId,
  type ProjectId,
  type TokenId,
  type UserId,
} from '../core/ids'
import type { ProjectLifecycle } from '../core/lifecycle'
import { text } from '../core/text'
import type { Db } from './sqlite'

export type UserFacts = {
  readonly id: UserId
  /** The login handle, lowercase. null only for accounts created before migration aina 0002. */
  readonly username: string | null
  /** Display name. */
  readonly name: string
  readonly isAdmin: boolean
  readonly disabled: boolean
  /** IANA time zone, for example Asia/Taipei. */
  readonly timezone: string
}
export type LoginFacts = {
  readonly id: LoginId
  readonly userId: UserId
  readonly device: string
  readonly ip: string | null
  readonly createdAt: string
  readonly lastUsedAt: string
  readonly expiresAt: string
}
export type LoginLinkFacts = {
  readonly id: LoginLinkId
  readonly purpose: string
  readonly userId: UserId | null
  readonly expiresAt: string
  readonly used: boolean
}
export type AgentFacts = {
  readonly id: AgentId
  readonly owner: UserId
  readonly name: string
  readonly canCreateProjects: boolean
  readonly revoked: boolean
}
export type TokenFacts = {
  readonly id: TokenId
  readonly agentId: AgentId
  readonly projects: 'all' | readonly ProjectId[]
  readonly expiresAt: string | null
  readonly revoked: boolean
}
export type Subject = { readonly user: UserId } | { readonly agent: AgentId }

type UserRow = {
  id: string
  username: string | null
  name: string
  is_admin: number
  disabled_at: string | null
  timezone: string
}
const userCols = 'id, username, name, is_admin, disabled_at, timezone'
const toUser = (r: UserRow): UserFacts => ({
  id: r.id as UserId,
  username: r.username,
  name: r.name,
  isAdmin: r.is_admin === 1,
  disabled: r.disabled_at !== null,
  timezone: r.timezone,
})

type LoginRow = {
  id: string
  user_id: string
  device: string
  ip: string | null
  created_at: string
  last_used_at: string
  expires_at: string
}
const loginCols = 'id, user_id, device, ip, created_at, last_used_at, expires_at'
const toLogin = (r: LoginRow): LoginFacts => ({
  id: r.id as LoginId,
  userId: r.user_id as UserId,
  device: r.device,
  ip: r.ip,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  expiresAt: r.expires_at,
})

type ProjectRow = {
  id: string
  name: string
  owner_id: string
  flavor: 'normal' | 'notes'
  lifecycle: ProjectLifecycle
}

const subjectCols = (s: Subject): [string, string] => ('user' in s ? ['user', s.user] : ['agent', s.agent])
const now = () => new Date().toISOString()

/**
 * Typed access to aina.db. Rows become domain types here and nowhere else. Every platform change that
 * touches a project (create, retire, reactivate) writes its log event into event_outbox in the same
 * transaction; store/outbox.ts moves it to that project's log.db.
 */
export function createAinaDb(db: Db) {
  const toFacts = (r: ProjectRow): ProjectFacts => ({
    id: r.id as ProjectId,
    name: r.name,
    owner: r.owner_id as UserId,
    flavor: r.flavor,
    lifecycle: r.lifecycle,
  })

  const insertProject = (p: ProjectFacts & { createdByAgent: AgentId | null }) =>
    db.run(
      'INSERT INTO projects (id, name, owner_id, flavor, lifecycle, created_by_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [p.id, p.name, p.owner, p.flavor, p.lifecycle, p.createdByAgent, now()],
    )

  const queueEvent = (project: ProjectId, event: ChangeRecord) =>
    db.run('INSERT INTO event_outbox (id, project_id, body) VALUES (?, ?, ?)', [
      event.id,
      project,
      JSON.stringify(event),
    ])

  /** One transaction, joining the caller's when one is already open. */
  const transaction = <T>(fn: () => T): T => (db.inTransaction ? fn() : db.tx(fn))

  return {
    db,
    transaction,

    /** A new account always comes with its notes project, in the same transaction. */
    createUser(input: { username: string; name: string; isAdmin?: boolean; timezone?: string }): {
      userId: UserId
      notesProjectId: ProjectId
    } {
      const userId = newId.user()
      const notesProjectId = newId.project()
      transaction(() => {
        db.run(
          'INSERT INTO users (id, username, name, is_admin, timezone, notes_project_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [userId, input.username, input.name, input.isAdmin ? 1 : 0, input.timezone ?? 'UTC', notesProjectId, now()],
        )
        insertProject({
          id: notesProjectId,
          name: text.defaults.notesName,
          owner: userId,
          flavor: 'notes',
          lifecycle: 'active',
          createdByAgent: null,
        })
      })
      return { userId, notesProjectId }
    },

    disableUser(id: UserId): void {
      db.run('UPDATE users SET disabled_at = ? WHERE id = ? AND disabled_at IS NULL', [now(), id])
    },

    user(id: UserId): UserFacts | null {
      const r = db.get<UserRow>(`SELECT ${userCols} FROM users WHERE id = ?`, [id])
      return r ? toUser(r) : null
    },

    userByUsername(username: string): UserFacts | null {
      const r = db.get<UserRow>(`SELECT ${userCols} FROM users WHERE username = ?`, [username])
      return r ? toUser(r) : null
    },

    userCount(): number {
      return db.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n ?? 0
    },

    insertLogin(input: {
      userId: UserId
      hash: string
      device: string
      ip: string | null
      at: string
      expiresAt: string
    }): LoginId {
      const id = newId.login()
      db.run(
        'INSERT INTO logins (id, user_id, hash, device, ip, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, input.userId, input.hash, input.device, input.ip, input.at, input.at, input.expiresAt],
      )
      return id
    },

    loginByHash(hash: string): LoginFacts | null {
      const r = db.get<LoginRow>(`SELECT ${loginCols} FROM logins WHERE hash = ?`, [hash])
      return r ? toLogin(r) : null
    },

    /** Newest first. */
    loginsOf(userId: UserId): LoginFacts[] {
      return db
        .all<LoginRow>(`SELECT ${loginCols} FROM logins WHERE user_id = ? ORDER BY last_used_at DESC, id DESC`, [
          userId,
        ])
        .map(toLogin)
    },

    touchLogin(id: LoginId, at: string): void {
      db.run('UPDATE logins SET last_used_at = ? WHERE id = ?', [at, id])
    },

    deleteLogin(id: LoginId): void {
      db.run('DELETE FROM logins WHERE id = ?', [id])
    },

    /** Ends every login of the user except `keep`. Returns how many ended. */
    deleteOtherLogins(userId: UserId, keep: LoginId): number {
      return db.run('DELETE FROM logins WHERE user_id = ? AND id != ?', [userId, keep]).changes
    },

    insertLoginLink(input: { purpose: string; userId: UserId | null; hash: string; at: string; expiresAt: string }) {
      const id = newId.loginLink()
      db.run('INSERT INTO login_links (id, purpose, user_id, hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
        id,
        input.purpose,
        input.userId,
        input.hash,
        input.expiresAt,
        input.at,
      ])
      return id
    },

    loginLinkByHash(hash: string): LoginLinkFacts | null {
      const r = db.get<{
        id: string
        purpose: string
        user_id: string | null
        expires_at: string
        used_at: string | null
      }>('SELECT id, purpose, user_id, expires_at, used_at FROM login_links WHERE hash = ?', [hash])
      return r
        ? {
            id: r.id as LoginLinkId,
            purpose: r.purpose,
            userId: r.user_id as UserId | null,
            expiresAt: r.expires_at,
            used: r.used_at !== null,
          }
        : null
    },

    /** Marks a link used. False when it already was: a link works once, even across processes. */
    useLoginLink(id: LoginLinkId, at: string): boolean {
      return db.run('UPDATE login_links SET used_at = ? WHERE id = ? AND used_at IS NULL', [at, id]).changes === 1
    },

    createAgent(input: { owner: UserId; name: string; canCreateProjects?: boolean }): AgentId {
      const id = newId.agent()
      db.run('INSERT INTO agents (id, owner_id, name, can_create_projects, created_at) VALUES (?, ?, ?, ?, ?)', [
        id,
        input.owner,
        input.name,
        input.canCreateProjects ? 1 : 0,
        now(),
      ])
      return id
    },

    agent(id: AgentId): AgentFacts | null {
      const r = db.get<{
        id: string
        owner_id: string
        name: string
        can_create_projects: number
        revoked_at: string | null
      }>('SELECT id, owner_id, name, can_create_projects, revoked_at FROM agents WHERE id = ?', [id])
      return r
        ? {
            id: r.id as AgentId,
            owner: r.owner_id as UserId,
            name: r.name,
            canCreateProjects: r.can_create_projects === 1,
            revoked: r.revoked_at !== null,
          }
        : null
    },

    insertToken(input: {
      agentId: AgentId
      hash: string
      name: string | null
      projects: 'all' | readonly ProjectId[]
      expiresAt: string | null
    }): TokenId {
      const id = newId.token()
      db.tx(() => {
        db.run(
          'INSERT INTO tokens (id, agent_id, hash, name, expires_at, project_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            id,
            input.agentId,
            input.hash,
            input.name,
            input.expiresAt,
            input.projects === 'all' ? 'all' : 'listed',
            now(),
          ],
        )
        if (input.projects !== 'all') {
          for (const p of input.projects)
            db.run('INSERT INTO token_projects (token_id, project_id) VALUES (?, ?)', [id, p])
        }
      })
      return id
    },

    revokeToken(id: TokenId): void {
      db.run('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now(), id])
    },

    tokenByHash(hash: string): TokenFacts | null {
      const r = db.get<{
        id: string
        agent_id: string
        expires_at: string | null
        revoked_at: string | null
        project_scope: 'all' | 'listed'
      }>('SELECT id, agent_id, expires_at, revoked_at, project_scope FROM tokens WHERE hash = ?', [hash])
      if (!r) return null
      const scoped = db.all<{ project_id: string }>('SELECT project_id FROM token_projects WHERE token_id = ?', [r.id])
      return {
        id: r.id as TokenId,
        agentId: r.agent_id as AgentId,
        projects: r.project_scope === 'all' ? 'all' : scoped.map((s) => s.project_id as ProjectId),
        expiresAt: r.expires_at,
        revoked: r.revoked_at !== null,
      }
    },

    project(id: ProjectId): ProjectFacts | null {
      const r = db.get<ProjectRow>('SELECT id, name, owner_id, flavor, lifecycle FROM projects WHERE id = ?', [id])
      return r ? toFacts(r) : null
    },

    grant(subject: Subject, project: ProjectId): GrantRole | null {
      const [kind, id] = subjectCols(subject)
      const r = db.get<{ role: GrantRole }>(
        'SELECT role FROM grants WHERE subject_kind = ? AND subject_id = ? AND project_id = ?',
        [kind, id, project],
      )
      return r?.role ?? null
    },

    setGrant(subject: Subject, project: ProjectId, role: GrantRole, grantedBy: string): void {
      const [kind, id] = subjectCols(subject)
      db.run(
        `INSERT INTO grants (subject_kind, subject_id, project_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (subject_kind, subject_id, project_id) DO UPDATE SET role = excluded.role`,
        [kind, id, project, role, grantedBy, now()],
      )
    },

    /** Candidates only: decide() still runs on each. Owned plus granted, oldest first. */
    projectIdsFor(subject: Subject): ProjectId[] {
      const [kind, id] = subjectCols(subject)
      const rows = db.all<{ id: string }>(
        `SELECT id FROM projects WHERE ? = 'user' AND owner_id = ?
         UNION SELECT project_id AS id FROM grants WHERE subject_kind = ? AND subject_id = ?
         ORDER BY id`,
        [kind, id, kind, id],
      )
      return rows.map((r) => r.id as ProjectId)
    },

    createProject(p: ProjectFacts & { createdByAgent: AgentId | null }, event: ChangeRecord, agentGrant?: GrantRole) {
      db.tx(() => {
        insertProject(p)
        if (p.createdByAgent && agentGrant) {
          db.run(
            'INSERT INTO grants (subject_kind, subject_id, project_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            ['agent', p.createdByAgent, p.id, agentGrant, p.owner, now()],
          )
        }
        queueEvent(p.id, event)
      })
    },

    setLifecycle(id: ProjectId, to: ProjectLifecycle, event: ChangeRecord): void {
      db.tx(() => {
        db.run('UPDATE projects SET lifecycle = ?, retired_at = ? WHERE id = ?', [
          to,
          to === 'retired' ? now() : null,
          id,
        ])
        queueEvent(id, event)
      })
    },

    pendingEvents(): { id: string; projectId: ProjectId; body: string }[] {
      return db
        .all<{ id: string; project_id: string; body: string }>(
          'SELECT id, project_id, body FROM event_outbox ORDER BY id',
        )
        .map((r) => ({ id: r.id, projectId: r.project_id as ProjectId, body: r.body }))
    },

    deleteEvents(ids: readonly string[]): void {
      db.tx(() => {
        for (const id of ids) db.run('DELETE FROM event_outbox WHERE id = ?', [id])
      })
    },

    /** Admin view: names and owners only. Returns no handle, so no content is reachable from here. */
    projectSummaries(): { id: ProjectId; name: string; owner: UserId }[] {
      return db
        .all<{ id: string; name: string; owner_id: string }>('SELECT id, name, owner_id FROM projects ORDER BY id')
        .map((r) => ({ id: r.id as ProjectId, name: r.name, owner: r.owner_id as UserId }))
    },
  }
}

export type AinaDb = ReturnType<typeof createAinaDb>
