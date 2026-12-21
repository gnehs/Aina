import { type Aina, openAina } from '../app'
import { agentSessionFromToken, humanSession } from '../auth/session'
import { issueAgentToken } from '../auth/tokens'
import type { GrantRole } from '../core/access'
import type { Session, Via } from '../core/actor'
import { type AgentId, newId, type ProjectId, type UserId } from '../core/ids'
import { tempDir } from './tmp'

export type TestUser = { readonly id: UserId; readonly notes: ProjectId; readonly session: Session }
export type TestAgent = { readonly id: AgentId; readonly owner: UserId }

/**
 * Real Aina minus the network: a temp data dir with real aina.db, data.db and log.db files, the real
 * gate, committer and outbox. Sessions come from the same auth functions the adapters use.
 */
export function createWorld(dir: string = tempDir('aina-world')) {
  let aina: Aina = openAina(dir)
  const web: Via = { kind: 'web' }

  const world = {
    dir,
    get aina() {
      return aina
    },
    user(name: string, opts: { admin?: boolean } = {}): TestUser {
      const { userId, notesProjectId } = aina.aina.createUser({ name, isAdmin: opts.admin ?? false })
      return { id: userId, notes: notesProjectId, session: world.humanSession(userId) }
    },
    humanSession(userId: UserId, via: Via = web): Session {
      const s = humanSession(aina.aina, userId, via)
      if (!s) throw new Error(`no active user ${userId}`)
      return s
    },
    agent(
      owner: TestUser,
      name: string,
      opts: { grants?: { project: ProjectId; role: GrantRole }[]; canCreateProjects?: boolean } = {},
    ): TestAgent {
      const id = aina.aina.createAgent({ owner: owner.id, name, canCreateProjects: opts.canCreateProjects ?? false })
      for (const g of opts.grants ?? []) aina.aina.setGrant({ agent: id }, g.project, g.role, owner.id)
      return { id, owner: owner.id }
    },
    agentToken(agent: TestAgent, opts: { projects?: ProjectId[] } = {}): string {
      return issueAgentToken(aina.aina, agent.id, opts.projects ? { projects: opts.projects } : {}).token
    },
    agentSession(agent: TestAgent, opts: { projects?: ProjectId[] } = {}): Session {
      const s = agentSessionFromToken(aina.aina, world.agentToken(agent, opts), { kind: 'mcp' })
      if (!s) throw new Error('token did not authenticate')
      return s
    },
    /** Inserts a project straight into aina.db. Superseded by the projects.create action in unit 5. */
    seedProject(owner: TestUser, name = '旅行安排'): ProjectId {
      const id = newId.project()
      aina.aina.createProject(
        { id, name, owner: owner.id, flavor: 'normal', lifecycle: 'active', createdByAgent: null },
        {
          id: newId.change(),
          kind: 'event',
          rev: 0,
          at: new Date().toISOString(),
          actor: { kind: 'human', userId: owner.id, name },
          actorKey: `user:${owner.id}`,
          via: web,
          action: 'projects.create',
          reason: null,
          reasonIsClaim: false,
          model: null,
          taskId: null,
          undoes: [],
          detail: null,
          rows: [],
        },
      )
      return id
    },
    grant(user: TestUser, project: ProjectId, role: GrantRole, by: TestUser): void {
      aina.aina.setGrant({ user: user.id }, project, role, by.id)
    },
    unknownProjectId: () => newId.project(),
    unknownNodeId: () => newId.node(),
    openCount: (p: ProjectId) => aina.stores.openCount(p),
    /** Closes every connection and opens the same data dir again, as a restart would. */
    reopen(): void {
      aina.close()
      aina = openAina(dir)
    },
    close(): void {
      aina.close()
    },
  }
  return world
}

export type World = ReturnType<typeof createWorld>
