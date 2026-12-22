import type { WriteMeta } from '../changes/committer'
import { type AtLeast, agentRole, atLeast, type GrantRole, type ProjectFacts, type Role } from '../core/access'
import { assertSession, type Session } from '../core/actor'
import type { ChangeDetail } from '../core/change'
import type { ConnectAnswer, ConnectDesk } from '../core/connect'
import { fail } from '../core/errors'
import type { AgentId, ProjectId, TokenId, UserId } from '../core/ids'
import { text } from '../core/text'
import { isPast, isValidTime } from '../core/time'
import type { Gate, Handle } from '../gate/gate'
import type { AgentFacts, AinaDb, TokenFacts } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import { eventRecord } from './services'
import { refuseSimilarName } from './similar'

/** What issuing a token needs from auth/: the secret is made and hashed there, never here. */
export type TokenIssuer = (
  agentId: AgentId,
  opts: { name: string | null; projects: 'all' | readonly ProjectId[]; expiresAt: string | null },
) => { readonly tokenId: TokenId; readonly token: string }

export type SharingDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly issueToken: TokenIssuer
  readonly connect: ConnectDesk
  /** Lets one of the caller's agents use the browser in a project it was just let into. */
  readonly allowBrowser: (session: Session, input: { agentId: AgentId; projectId: ProjectId }) => void
  /** Where agents reach this Aina: the public address plus /mcp. */
  readonly mcpUrl: string
}

/**
 * Adding a member answers whether a username exists, so misses are limited per person: after this
 * many in the window, every add is refused until the window passes, the ones that would succeed too.
 * In memory, like the login throttle.
 */
const lookupMisses = { limit: 10, windowMs: 10 * 60_000 }

/**
 * Who may work in a project and how (spec §11): its members, the agents people let in, and the agents
 * and tokens each person manages. Every change to who can get in is logged in the project's log.db.
 */
export function createSharing(deps: SharingDeps) {
  const { aina, stores, gate } = deps
  const misses = new Map<UserId, number[]>()

  /** Refuses the caller while they are over the miss limit; otherwise counts this attempt if it misses. */
  const lookUp = (caller: UserId, username: string) => {
    const now = Date.now()
    const recent = (misses.get(caller) ?? []).filter((t) => now - t < lookupMisses.windowMs)
    if (recent.length >= lookupMisses.limit) {
      const minutes = Math.ceil(((recent[0] ?? now) + lookupMisses.windowMs - now) / 60_000)
      fail.notAllowed(text.rules.memberLookupsThrottled(Math.max(1, minutes)))
    }
    const user = aina.userByUsername(username)
    if (user && !user.disabled) return user
    misses.set(caller, [...recent, now])
    return fail.notAllowed(text.rules.noSuchUsername)
  }

  /** Records a change of who may get in, in the same aina.db transaction as the change itself. */
  const record = <T>(project: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T =>
    aina.withEvent(project, eventRecord(meta, 0, detail), fn)
  const logged = <T>(project: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T => {
    const value = record(project, meta, detail, fn)
    stores.drainEvents(project)
    return value
  }

  const humanOf = (session: Session) => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor : fail.notFound()
  }

  const person = (id: UserId) => {
    const u = aina.user(id)
    return { userId: id, username: u?.username ?? null, displayName: u?.name ?? id }
  }

  /** The role the person holds in the project, or null when they hold none. */
  const roleOf = (project: ProjectFacts, user: UserId): Role | null =>
    project.owner === user ? 'owner' : aina.grant({ user }, project.id)

  /** The role of the agent's person here, or null when the person is disabled or not in the project. */
  const personRole = (project: ProjectFacts, agent: AgentFacts): Role | null => {
    const owner = aina.user(agent.owner)
    return owner && !owner.disabled ? roleOf(project, agent.owner) : null
  }

  const notShareable = (project: ProjectFacts) => {
    if (project.flavor === 'notes') fail.notAllowed(text.rules.notesCannotShare)
  }

  /** A member to change: someone holding a grant here, never the owner. */
  const memberOf = (project: ProjectFacts, userId: UserId) => {
    if (project.owner === userId || aina.grant({ user: userId }, project.id) === null) fail.notFound()
    return aina.user(userId) ?? fail.notFound()
  }

  const members = {
    list(h: Handle) {
      const project = aina.project(h.project.id) ?? fail.notFound()
      const viewer = humanOf(h.session)
      return {
        owner: person(project.owner),
        members: aina.memberGrants(project.id).map(({ user, role }) => ({
          ...person(user.id),
          role,
          disabled: user.disabled,
        })),
        memberAgents: project.memberAgents,
        /** Agents whose person is still here. effectiveRole is null while members may not bring agents. */
        agents: aina.agentGrants(project.id).flatMap(({ agent, role }) => {
          const principal = personRole(project, agent)
          if (principal === null) return []
          return [
            {
              agentId: agent.id,
              name: agent.name,
              system: agent.system,
              owner: person(agent.owner),
              role,
              effectiveRole: agentRole(project, principal, role),
              byMember: agent.owner !== project.owner,
            },
          ]
        }),
        /** Members' agents the owner took out; only the owner lets them back. */
        removedAgents: aina.blockedAgents(project.id).map((agent) => ({
          agentId: agent.id,
          name: agent.name,
          system: agent.system,
          owner: person(agent.owner),
        })),
        you: { userId: viewer.userId, role: h.role },
      }
    },

    /**
     * Adds an existing account by its exact username, or changes the role of someone already in. Only
     * exact names: there is no partial match to walk the account list with. Sharing a draft keeps it.
     */
    add(h: Handle<'manage', 'owner'>, meta: WriteMeta, input: { username: string; role: GrantRole }) {
      notShareable(h.project)
      const user = lookUp(humanOf(h.session).userId, input.username)
      if (user.id === h.project.owner) return fail.notAllowed(text.rules.ownerIsMember)
      const detail: ChangeDetail = { change: 'member_set', userId: user.id, name: user.name, role: input.role }
      logged(h.project.id, meta, detail, () =>
        aina.setGrant({ user: user.id }, h.project.id, input.role, meta.actorKey),
      )
      return members.list(h)
    },

    setRole(h: Handle<'manage', 'owner'>, meta: WriteMeta, input: { userId: UserId; role: GrantRole }) {
      const user = memberOf(h.project, input.userId)
      const detail: ChangeDetail = { change: 'member_set', userId: user.id, name: user.name, role: input.role }
      logged(h.project.id, meta, detail, () =>
        aina.setGrant({ user: user.id }, h.project.id, input.role, meta.actorKey),
      )
      return members.list(h)
    },

    /** The person and every agent of theirs lose access; their next request is refused. */
    remove(h: Handle<'manage', 'owner'>, meta: WriteMeta, userId: UserId) {
      const user = memberOf(h.project, userId)
      logged(h.project.id, meta, { change: 'member_removed', userId: user.id, name: user.name }, () => {
        aina.deleteGrant({ user: user.id }, h.project.id)
        aina.deleteAgentGrantsOf(user.id, h.project.id)
      })
      return members.list(h)
    },

    leave(h: Handle, meta: WriteMeta) {
      const actor = humanOf(h.session)
      if (h.project.owner === actor.userId) fail.notAllowed(text.rules.ownerCannotLeave)
      logged(h.project.id, meta, { change: 'member_left', userId: actor.userId }, () => {
        aina.deleteGrant({ user: actor.userId }, h.project.id)
        aina.deleteAgentGrantsOf(actor.userId, h.project.id)
      })
      return {}
    },

    /** The new owner must already be a member. The old owner stays on as a developer. */
    transfer(h: Handle<'manage', 'owner'>, meta: WriteMeta, userId: UserId) {
      notShareable(h.project)
      const user = memberOf(h.project, userId)
      if (user.disabled) fail.notAllowed(text.rules.noSuchUsername)
      const from = h.project.owner
      logged(h.project.id, meta, { change: 'owner_transferred', from, to: user.id, name: user.name }, () => {
        aina.setProjectOwner(h.project.id, user.id)
        aina.deleteGrant({ user: user.id }, h.project.id)
        aina.setGrant({ user: from }, h.project.id, 'develop', meta.actorKey)
      })
      return {}
    },

    /**
     * Takes one agent out of the project, whoever it belongs to. Its person stays. A member's agent
     * stays out: its person cannot add it back until the owner lets it (unblockAgent).
     */
    removeAgent(h: Handle<'manage', 'owner'>, meta: WriteMeta, agentId: AgentId) {
      const agent = aina.agent(agentId)
      if (!agent || aina.grant({ agent: agentId }, h.project.id) === null) return fail.notFound()
      logged(h.project.id, meta, { change: 'agent_removed', agentId, name: agent.name }, () => {
        aina.deleteGrant({ agent: agentId }, h.project.id)
        if (agent.owner !== h.project.owner) aina.blockAgent(agentId, h.project.id, meta.actorKey)
      })
      return members.list(h)
    },

    unblockAgent(h: Handle<'manage', 'owner'>, meta: WriteMeta, agentId: AgentId) {
      const agent = aina.agent(agentId)
      if (!agent || !aina.isAgentBlocked(agentId, h.project.id)) return fail.notFound()
      logged(h.project.id, meta, { change: 'agent_unblocked', agentId, name: agent.name }, () =>
        aina.unblockAgent(agentId, h.project.id),
      )
      return members.list(h)
    },

    /**
     * Whether members may bring their own agents in. Turning it off shuts their agents out on the next
     * request (core/access.ts agentRole); their grants stay, so turning it on again lets them back.
     */
    setMemberAgents(h: Handle<'manage', 'owner'>, meta: WriteMeta, allowed: boolean) {
      notShareable(h.project)
      if (h.project.memberAgents !== allowed) {
        logged(h.project.id, meta, { change: 'member_agents', allowed }, () =>
          aina.setMemberAgents(h.project.id, allowed),
        )
      }
      return members.list(h)
    },

    /** Projects someone else added the caller to that the caller has not acknowledged yet. */
    notices(session: Session) {
      const actor = humanOf(session)
      const open = new Map(gate.readable(session).map((h) => [h.project.id, h.project]))
      return {
        notices: aina.unseenGrants(actor.userId).flatMap((g) => {
          const project = open.get(g.project)
          const adder = g.grantedBy.startsWith('user:') ? (g.grantedBy.slice('user:'.length) as UserId) : null
          if (!project || !adder) return []
          return [{ projectId: project.id, projectName: project.name, role: g.role, addedBy: person(adder), at: g.at }]
        }),
      }
    },

    dismissNotice(h: Handle) {
      aina.markGrantSeen(humanOf(h.session).userId, h.project.id)
      return {}
    },

    /** People the caller already shares a project with, to pick from instead of typing a username. */
    candidates(session: Session) {
      const actor = humanOf(session)
      return aina.coMembers(actor.userId).map((u) => person(u.id))
    },
  }

  /**
   * Project name and icon. People: only the owner. Agents: only the draft they created themselves
   * (spec §3), so an agent never renames a project someone else depends on.
   */
  const settings = {
    canEdit(h: Handle<'write', AtLeast<'develop'>>) {
      const actor = h.session.actor
      const project = aina.project(h.project.id) ?? fail.notFound()
      const allowed =
        actor.kind === 'human'
          ? h.role === 'owner'
          : actor.kind === 'agent' && project.lifecycle === 'draft' && project.createdByAgent === actor.agentId
      if (!allowed) fail.notAllowed(text.rules.projectSettingsOwnerOnly)
      return project
    },
    rename(
      h: Handle<'write', AtLeast<'develop'>>,
      meta: WriteMeta,
      input: { name: string; ignoreSimilar?: boolean | undefined },
    ) {
      const project = settings.canEdit(h)
      const { name } = input
      if (h.session.actor.kind === 'agent' && !input.ignoreSimilar) refuseSimilarName(gate, h.session, name, project.id)
      logged(project.id, meta, { change: 'renamed', from: project.name, to: name }, () =>
        aina.setProjectName(project.id, name),
      )
      return aina.project(project.id) ?? fail.notFound()
    },
    setIcon(h: Handle<'write', AtLeast<'develop'>>, meta: WriteMeta, icon: string | null) {
      const project = settings.canEdit(h)
      logged(project.id, meta, { change: 'icon', from: project.icon, to: icon }, () =>
        aina.setProjectIcon(project.id, icon),
      )
      return aina.project(project.id) ?? fail.notFound()
    },
  }

  /** One of the caller's own agents. Anyone else's, or a revoked one, does not exist for them. */
  const ownAgent = (session: Session, agentId: AgentId) => {
    const actor = humanOf(session)
    const agent = aina.agent(agentId)
    return agent && agent.owner === actor.userId && !agent.revoked ? agent : fail.notFound()
  }

  /** The caller's role in a project, opened through the gate: not_found when they cannot see it. */
  const readableBy = (session: Session, projectId: ProjectId) => {
    const h = gate.open(session, projectId, { mode: 'read', role: 'view' })
    return h.ok ? h.value : fail.notFound()
  }

  const shapeToken = (t: TokenFacts, names: ReadonlyMap<ProjectId, string>, now: number) => ({
    id: t.id,
    name: t.name,
    projects: t.projects === 'all' ? ('all' as const) : t.projects.map((id) => ({ id, name: names.get(id) ?? null })),
    expiresAt: t.expiresAt,
    expired: t.expiresAt !== null && isPast(t.expiresAt, now),
    createdAt: t.createdAt,
    lastUsedAt: t.lastUsedAt,
    lastUsedFrom: t.lastUsedFrom,
  })

  /**
   * The role may not exceed the caller's own; and whatever is stored, decide() bounds it by the caller's
   * role of the day. A member may bring an agent only while the owner allows it, and never one the owner
   * took out. Writes to aina.db only: whoever calls this drains the event once its transaction is done.
   */
  const letAgentIn = (
    session: Session,
    meta: WriteMeta,
    agent: AgentFacts,
    input: { projectId: ProjectId; role: GrantRole },
  ) => {
    const h = readableBy(session, input.projectId)
    if (h.role !== 'owner') {
      const owner = person(h.project.owner).displayName
      if (aina.isAgentBlocked(agent.id, h.project.id)) fail.notAllowed(text.rules.agentRemovedByOwner(owner))
      if (!h.project.memberAgents) fail.notAllowed(text.rules.memberAgentsOff(owner))
    }
    if (!atLeast(h.role, input.role)) fail.notAllowed(text.rules.agentAboveOwner)
    const { role } = input
    record(h.project.id, meta, { change: 'agent_set', agentId: agent.id, name: agent.name, role }, () => {
      aina.unblockAgent(agent.id, h.project.id)
      aina.setGrant({ agent: agent.id }, h.project.id, role, meta.actorKey)
    })
  }

  const checkExpiry = (expiresAt: string | null) => {
    if (expiresAt !== null && (!isValidTime(expiresAt) || isPast(expiresAt, Date.now()))) {
      fail.invalid([{ path: 'expiresAt', message: text.issues.expiryInPast }])
    }
  }

  const agents = {
    /** The caller's agents, their grants on projects the caller can still see, and their live tokens. */
    list(session: Session) {
      const actor = humanOf(session)
      const visible = new Map(gate.readable(session).map((h) => [h.project.id, h]))
      const names = new Map([...visible].map(([id, h]) => [id, h.project.name]))
      const now = Date.now()
      return {
        mcpUrl: deps.mcpUrl,
        agents: aina.agentsOf(actor.userId).map((agent) => ({
          id: agent.id,
          name: agent.name,
          system: agent.system,
          canCreateProjects: agent.canCreateProjects,
          createdAt: agent.createdAt,
          grants: aina.grantsOfAgent(agent.id).flatMap((g) => {
            const h = visible.get(g.project)
            if (!h) return []
            return [
              {
                projectId: g.project,
                projectName: h.project.name,
                role: g.role,
                effectiveRole: agentRole(h.project, h.role, g.role),
                browser: aina.browserState(agent.id, g.project) !== null,
              },
            ]
          }),
          tokens: aina.tokensOf(agent.id).map((t) => shapeToken(t, names, now)),
        })),
      }
    },

    create(session: Session, input: { name: string; canCreateProjects: boolean }) {
      const actor = humanOf(session)
      const id = aina.createAgent({ owner: actor.userId, ...input })
      return { id }
    },

    update(session: Session, input: { agentId: AgentId; name: string; canCreateProjects: boolean }) {
      const agent = ownAgent(session, input.agentId)
      aina.updateAgent(agent.id, input)
      return {}
    },

    /** Final: the agent's tokens stop working and its grants are gone. */
    revoke(session: Session, agentId: AgentId) {
      aina.revokeAgent(ownAgent(session, agentId).id)
      return {}
    },

    /** Lets the agent into one of the caller's projects, or (role null) takes it out. */
    setGrant(
      session: Session,
      meta: WriteMeta,
      input: { agentId: AgentId; projectId: ProjectId; role: GrantRole | null },
    ) {
      const agent = ownAgent(session, input.agentId)
      if (input.role !== null) {
        letAgentIn(session, meta, agent, { projectId: input.projectId, role: input.role })
        stores.drainEvents(input.projectId)
        return {}
      }
      const h = readableBy(session, input.projectId)
      if (aina.grant({ agent: agent.id }, h.project.id) !== null) {
        logged(h.project.id, meta, { change: 'agent_removed', agentId: agent.id, name: agent.name }, () =>
          aina.deleteGrant({ agent: agent.id }, h.project.id),
        )
      }
      return {}
    },

    /**
     * A new token for the agent. The secret is in this answer and nowhere else: aina.db keeps its hash,
     * and nothing of it goes into any log.
     */
    issueToken(
      session: Session,
      input: {
        agentId: AgentId
        name: string | null
        projects: 'all' | readonly ProjectId[]
        expiresAt: string | null
      },
    ) {
      const agent = ownAgent(session, input.agentId)
      if (input.projects !== 'all') for (const p of input.projects) readableBy(session, p)
      checkExpiry(input.expiresAt)
      const projects = input.projects === 'all' ? 'all' : [...new Set(input.projects)]
      const issued = deps.issueToken(agent.id, { name: input.name, projects, expiresAt: input.expiresAt })
      return { tokenId: issued.tokenId, token: issued.token, mcpUrl: deps.mcpUrl }
    },

    revokeToken(session: Session, tokenId: TokenId) {
      const actor = humanOf(session)
      const token = aina.token(tokenId)
      const agent = token && !token.revoked ? aina.agent(token.agentId) : null
      if (!token || !agent || agent.owner !== actor.userId) return fail.notFound()
      aina.revokeToken(token.id)
      return {}
    },
  }

  /** No request behind the code, and one someone else dealt with, are the same answer. */
  const answered = (answer: ConnectAnswer) => {
    if (answer === null) return fail.notFound()
    if ('retryAfterMs' in answer) {
      return fail.notAllowed(text.rules.connectionLookupsThrottled(Math.ceil(answer.retryAfterMs / 1000)))
    }
    return answer
  }

  /** Agents asking to be connected (docs/decisions/18), found by the code the agent shows its person. */
  const connections = {
    open: (session: Session, code: string) => answered(deps.connect.look(humanOf(session).userId, code)),

    /**
     * Connects the agent as a new one or as one the caller already has, and lets it into the projects
     * listed. All of it or nothing. One the caller already has keeps its name and what it could reach.
     */
    approve(
      session: Session,
      meta: WriteMeta,
      input: {
        code: string
        agent: { agentId: AgentId } | { name: string; canCreateProjects: boolean }
        grants: readonly { projectId: ProjectId; role: GrantRole; browser: boolean }[]
        expiresAt: string | null
      },
    ) {
      const owner = humanOf(session).userId
      checkExpiry(input.expiresAt)
      const answer = deps.connect.approve(owner, input.code, ({ system }) => {
        const agentId =
          'agentId' in input.agent
            ? ownAgent(session, input.agent.agentId).id
            : aina.createAgent({ owner, system, ...input.agent })
        aina.setAgentSystem(agentId, system)
        const agent = ownAgent(session, agentId)
        for (const { browser, ...grant } of input.grants) {
          letAgentIn(session, meta, agent, grant)
          if (browser) deps.allowBrowser(session, { agentId, projectId: grant.projectId })
        }
        return { agentId, tokenName: system, tokenExpiresAt: input.expiresAt }
      })
      for (const { projectId } of input.grants) stores.drainEvents(projectId)
      return answered(answer)
    },

    refuse: (session: Session, code: string) => answered(deps.connect.refuse(humanOf(session).userId, code)),
  }

  return { members, settings, agents: { ...agents, connections } }
}

export type Sharing = ReturnType<typeof createSharing>
