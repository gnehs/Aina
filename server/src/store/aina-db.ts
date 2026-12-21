import type { GrantRole, ProjectFacts } from '../core/access'
import type { ChangeRecord } from '../core/change'
import { type AgentId, newId, type ProjectId, type TokenId, type UserId } from '../core/ids'
import type { ProjectLifecycle } from '../core/lifecycle'
import { text } from '../core/text'
import type { Db } from './sqlite'

export type UserFacts = {
  readonly id: UserId
  readonly name: string
  readonly isAdmin: boolean
  readonly disabled: boolean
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

  return {
    db,

    /** A new account always comes with its notes project, in the same transaction. */
    createUser(input: { name: string; isAdmin?: boolean }): { userId: UserId; notesProjectId: ProjectId } {
      const userId = newId.user()
      const notesProjectId = newId.project()
      db.tx(() => {
        db.run('INSERT INTO users (id, name, is_admin, notes_project_id, created_at) VALUES (?, ?, ?, ?, ?)', [
          userId,
          input.name,
          input.isAdmin ? 1 : 0,
          notesProjectId,
          now(),
        ])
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
      const r = db.get<{ id: string; name: string; is_admin: number; disabled_at: string | null }>(
        'SELECT id, name, is_admin, disabled_at FROM users WHERE id = ?',
        [id],
      )
      return r
        ? { id: r.id as UserId, name: r.name, isAdmin: r.is_admin === 1, disabled: r.disabled_at !== null }
        : null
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
        db.run('INSERT INTO tokens (id, agent_id, hash, name, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
          id,
          input.agentId,
          input.hash,
          input.name,
          input.expiresAt,
          now(),
        ])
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
      const r = db.get<{ id: string; agent_id: string; expires_at: string | null; revoked_at: string | null }>(
        'SELECT id, agent_id, expires_at, revoked_at FROM tokens WHERE hash = ?',
        [hash],
      )
      if (!r) return null
      const scoped = db.all<{ project_id: string }>('SELECT project_id FROM token_projects WHERE token_id = ?', [r.id])
      return {
        id: r.id as TokenId,
        agentId: r.agent_id as AgentId,
        projects: scoped.length ? scoped.map((s) => s.project_id as ProjectId) : 'all',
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
