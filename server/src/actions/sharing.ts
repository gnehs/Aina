import type { WriteMeta } from '../changes/committer'
import {
  type AgentAccess,
  type AgentScope,
  type AtLeast,
  type GrantRole,
  ownAccess,
  type ProjectFacts,
  stricter,
} from '../core/access'
import { assertSession, principalOf, type Session } from '../core/actor'
import { type BuiltInTool, builtInTools } from '../core/built-in-tools'
import type { ChangeDetail } from '../core/change'
import type { ConnectAnswer, ConnectDesk, Connection } from '../core/connect'
import { fail } from '../core/errors'
import type { AgentId, PersonaId, ProjectId, TokenId, UserId } from '../core/ids'
import { text } from '../core/text'
import { isPast, isValidTime } from '../core/time'
import { anyToken, type Gate, type Handle } from '../gate/gate'
import type { AinaDb, TokenFacts } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { FaceBook, Faces } from './faces'
import { eventRecord } from './services'
import { refuseSimilarName } from './similar'

/** What issuing a token needs from auth/: the secret is made and hashed there, never here. */
export type TokenIssuer = (
  agentId: AgentId,
  opts: { name: string | null; expiresAt: string | null },
) => { readonly tokenId: TokenId; readonly token: string }

export type SharingDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly faces: FaceBook
  readonly issueToken: TokenIssuer
  readonly connect: ConnectDesk
  /** Where agents reach this Aina: the public address plus /mcp. */
  readonly mcpUrl: () => string
}

/** How many people one look at the list, or one search, answers with. */
const PEOPLE_LIMIT = 30

/** As typed and as stored, made alike: case, and the full-width letters a Chinese keyboard gives, do not count. */
const folded = (s: string) => s.normalize('NFKC').toLowerCase()

/**
 * Who may work in a project and how (spec §11): its members, what each person lets agents do there, and
 * the agents and tokens each person manages. Every change to who can get in is logged in the project's log.db.
 */
export function createSharing(deps: SharingDeps) {
  const { aina, stores, gate, faces } = deps
  /** Records a change of who may get in, in the same aina.db transaction as the change itself. */
  const logged = <T>(project: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T => {
    const value = aina.withEvent(project, eventRecord(meta, 0, detail), fn)
    stores.drainEvents(project)
    return value
  }

  const humanOf = (session: Session) => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor : fail.notFound()
  }

  const person = (id: UserId, seen: Faces) => {
    const u = aina.user(id)
    return { userId: id, username: u?.username ?? null, displayName: u?.name ?? id, ...seen.image(id) }
  }

  /** A member to change: someone holding a grant here, never the owner. */
  const memberOf = (project: ProjectFacts, userId: UserId) => {
    if (project.owner === userId || aina.grant(userId, project.id) === null) fail.notFound()
    return aina.user(userId) ?? fail.notFound()
  }

  /** What the caller set for agents here, and what the owner did: an agent of theirs gets the least of both. */
  const agentAccessOf = (h: Handle) => ({
    mine: aina.agentAccess(humanOf(h.session).userId, h.project.id),
    owner: aina.agentAccess(h.project.owner, h.project.id),
  })

  const members = {
    list(h: Handle) {
      const project = aina.project(h.project.id) ?? fail.notFound()
      const viewer = humanOf(h.session)
      const seen = faces.of(h.session)
      const ofOwner = aina.agentAccess(project.owner, project.id)
      /**
       * Everyone here sees which agents work here, and no more: whoever keeps theirs out is not told on.
       * People always see their own. `agentAccess` is what holds, null when they do not get in.
       */
      const bringing = (id: UserId, gone = false) => {
        const access = stricter(aina.agentAccess(id, project.id), ofOwner)
        const shut = gone || access === 'private' || (id !== project.owner && !project.memberAgents)
        const listed = !shut || id === viewer.userId
        return {
          agentAccess: shut ? null : access,
          agents: listed
            ? aina.agentsOf(id).flatMap((a) => {
                const own = ownAccess(a.projectScope, aina.agentProject(a.id, project.id))
                const holds = shut ? 'private' : stricter(access, own)
                // Kept from this project by its own person: nobody else is told it exists here.
                if (holds === 'private' && id !== viewer.userId) return []
                return [
                  {
                    id: a.id,
                    name: a.name,
                    system: a.system,
                    access: holds === 'private' ? null : holds,
                    ...seen.image(a.id),
                  },
                ]
              })
            : [],
        }
      }
      return {
        owner: { ...person(project.owner, seen), ...bringing(project.owner) },
        members: aina.memberGrants(project.id).map(({ user, role }) => ({
          ...person(user.id, seen),
          ...bringing(user.id, user.disabled),
          role,
          disabled: user.disabled,
        })),
        memberAgents: project.memberAgents,
        agentTools: Object.fromEntries(
          builtInTools.map((tool) => [tool, gate.agentsMayUse(project.id, tool)]),
        ) as Record<BuiltInTool, boolean>,
        appsAutoPublish: project.appsLiveFrom !== null,
        you: { userId: viewer.userId, role: h.role },
      }
    },

    /**
     * Adds an existing account by its exact username. A username belongs to one account for good, so what was
     * picked from the list is who gets in. Someone already in is refused: a page with an old list would
     * otherwise lower their role while saying it added them. Sharing a draft keeps it.
     */
    add(h: Handle<'manage', 'owner'>, meta: WriteMeta, input: { username: string; role: GrantRole }) {
      const user = aina.userByUsername(input.username)
      if (!user || user.disabled) return fail.notAllowed(text.rules.noSuchUsername)
      if (user.id === h.project.owner) return fail.notAllowed(text.rules.ownerIsMember)
      if (aina.grant(user.id, h.project.id) !== null) return fail.notAllowed(text.rules.alreadyMember)
      const detail: ChangeDetail = { change: 'member_set', userId: user.id, name: user.name, role: input.role }
      logged(h.project.id, meta, detail, () => aina.setGrant(user.id, h.project.id, input.role, meta.actorKey))
      return members.list(h)
    },

    setRole(h: Handle<'manage', 'owner'>, meta: WriteMeta, input: { userId: UserId; role: GrantRole }) {
      const user = memberOf(h.project, input.userId)
      const detail: ChangeDetail = { change: 'member_set', userId: user.id, name: user.name, role: input.role }
      logged(h.project.id, meta, detail, () => aina.setGrant(user.id, h.project.id, input.role, meta.actorKey))
      return members.list(h)
    },

    /** The person and every agent of theirs lose access; their next request is refused. */
    remove(h: Handle<'manage', 'owner'>, meta: WriteMeta, userId: UserId) {
      const user = memberOf(h.project, userId)
      logged(h.project.id, meta, { change: 'member_removed', userId: user.id, name: user.name }, () => {
        aina.deleteGrant(user.id, h.project.id)
        aina.appKeys.removeHeldBy(h.project.id, user.id)
        aina.appLogins.removeHeldBy(h.project.id, user.id)
      })
      return members.list(h)
    },

    leave(h: Handle, meta: WriteMeta) {
      const actor = humanOf(h.session)
      if (h.project.owner === actor.userId) fail.notAllowed(text.rules.ownerCannotLeave)
      logged(h.project.id, meta, { change: 'member_left', userId: actor.userId }, () => {
        aina.deleteGrant(actor.userId, h.project.id)
        aina.appKeys.removeHeldBy(h.project.id, actor.userId)
        aina.appLogins.removeHeldBy(h.project.id, actor.userId)
      })
      return {}
    },

    /**
     * The new owner must already be a member. The old owner stays on as a developer. The links the old
     * owner gave out, to apps and to pages, are closed, and the keys and logins they shared go: the new one never agreed
     * to any of it. What the old owner closed to apps or kept from agents stays so until the new one says otherwise.
     */
    transfer(h: Handle<'manage', 'owner'>, meta: WriteMeta, userId: UserId) {
      const user = memberOf(h.project, userId)
      if (user.disabled) fail.notAllowed(text.rules.noSuchUsername)
      const from = h.project.owner
      logged(h.project.id, meta, { change: 'owner_transferred', from, to: user.id, name: user.name }, () => {
        aina.setProjectOwner(h.project.id, user.id)
        aina.deleteGrant(user.id, h.project.id)
        aina.setGrant(from, h.project.id, 'develop', meta.actorKey)
        const access = stricter(aina.agentAccess(from, h.project.id), aina.agentAccess(user.id, h.project.id))
        aina.setAgentAccess(user.id, h.project.id, access)
        aina.apps.closeLinks(h.project.id)
        aina.appKeys.removeShared(h.project.id)
        aina.appLogins.removeShared(h.project.id)
        aina.appNotices.removeAll(h.project.id)
        aina.viewLinks.removeAll(h.project.id)
      })
      return {}
    },

    /**
     * What the caller lets agents do here: their own agents, and for the owner every agent in the project.
     * Whatever an agent is running stops where it may no longer (core/access.ts decide).
     */
    setAgentAccess(h: Handle, meta: WriteMeta, access: AgentAccess) {
      const { userId } = humanOf(h.session)
      if (aina.agentAccess(userId, h.project.id) !== access) {
        const everyone = h.project.owner === userId
        logged(h.project.id, meta, { change: 'agent_access', access, everyone }, () =>
          aina.setAgentAccess(userId, h.project.id, access),
        )
      }
      return { agentAccess: agentAccessOf(h) }
    },

    /**
     * Whether members may bring their own agents in. Turning it off shuts their agents out on the next
     * request (core/access.ts decide).
     */
    setMemberAgents(h: Handle<'manage', 'owner'>, meta: WriteMeta, allowed: boolean) {
      if (h.project.memberAgents !== allowed) {
        logged(h.project.id, meta, { change: 'member_agents', allowed }, () =>
          aina.setMemberAgents(h.project.id, allowed),
        )
      }
      return members.list(h)
    },

    /**
     * Whether AI agents may use the project's terminal or browser. Turned off, what theirs run there, the tabs
     * they have open and what they wait to be told are refused at once and ended at the next look
     * (actions/terminal.ts, actions/browser.ts). What people do there goes on.
     */
    setAgentTool(h: Handle<'manage', 'owner'>, meta: WriteMeta, tool: BuiltInTool, allowed: boolean) {
      if (gate.agentsMayUse(h.project.id, tool) !== allowed) {
        logged(h.project.id, meta, { change: 'agent_tool', tool, allowed }, () =>
          aina.setAgentTool(h.project.id, tool, allowed),
        )
      }
      return members.list(h)
    },

    /**
     * Whether what the owner's agents push goes live by itself (docs/decisions/54). Turned on, that begins
     * now: what was pushed while it was off waits for the owner.
     */
    setAutoPublish(h: Handle<'manage', 'owner'>, meta: WriteMeta, on: boolean) {
      if ((h.project.appsLiveFrom !== null) !== on) {
        logged(h.project.id, meta, { change: 'apps_auto_publish', on }, () =>
          aina.setAppsLiveFrom(h.project.id, on ? new Date().toISOString() : null),
        )
      }
      return { on }
    },

    /** Projects someone else added the caller to that the caller has not acknowledged yet. */
    notices(session: Session) {
      const actor = humanOf(session)
      const seen = faces.of(session)
      const open = new Map(gate.readable(session).map((h) => [h.project.id, h.project]))
      return {
        notices: aina.unseenGrants(actor.userId).flatMap((g) => {
          const project = open.get(g.project)
          const adder = g.grantedBy.startsWith('user:') ? (g.grantedBy.slice('user:'.length) as UserId) : null
          if (!project || !adder) return []
          return [
            { projectId: project.id, projectName: project.name, role: g.role, addedBy: person(adder, seen), at: g.at },
          ]
        }),
      }
    },

    dismissNotice(h: Handle) {
      aina.markGrantSeen(humanOf(h.session).userId, h.project.id)
      return {}
    },

    /**
     * Who the caller can pick to add to a project: with nothing typed, those they work with most; with
     * something typed, those whose display name or username has it in. Only names and pictures.
     */
    candidates(session: Session, query = '') {
      const actor = humanOf(session)
      const seen = faces.of(session)
      const typed = folded(query.trim())
      const all = aina.peopleFor(actor.userId)
      const hits = typed ? all.filter((u) => [u.name, u.username].some((s) => folded(s).includes(typed))) : all
      // Whoever's username it is comes first: a short one is also part of many longer ones.
      const exact = hits.filter((u) => u.username === typed)
      const ordered = [...exact, ...hits.filter((u) => u.username !== typed)]
      return {
        people: ordered.slice(0, PEOPLE_LIMIT).map((u) => person(u.id, seen)),
        more: ordered.length > PEOPLE_LIMIT,
      }
    },
  }

  /**
   * Project name and icon: the owner, in person or through any agent of theirs, draft or not
   * (docs/decisions/41). Gate already held that agent to write access here; a developer member and their
   * agents are refused.
   */
  const settings = {
    canEdit(h: Handle<'write', AtLeast<'develop'>>) {
      const actor = h.session.actor
      const project = aina.project(h.project.id) ?? fail.notFound()
      const allowed = actor.kind !== 'automation' && principalOf(actor) === project.owner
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

  /** A persona behind one of the caller's own agents. */
  const ownPersona = (session: Session, personaId: PersonaId) => {
    const persona = aina.personas.get(personaId) ?? fail.notFound()
    ownAgent(session, persona.agentId)
    return persona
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

  const checkExpiry = (expiresAt: string | null) => {
    if (expiresAt !== null && (!isValidTime(expiresAt) || isPast(expiresAt, Date.now()))) {
      fail.invalid([{ path: 'expiresAt', message: text.issues.expiryInPast }])
    }
  }

  const agents = {
    /** The caller's agents and their live tokens. */
    list(session: Session) {
      const actor = humanOf(session)
      const names = new Map(gate.readable(session).map((h) => [h.project.id, h.project.name]))
      const now = Date.now()
      const { image } = faces.of(session)
      return {
        mcpUrl: deps.mcpUrl(),
        agents: aina.agentsOf(actor.userId).map((agent) => ({
          id: agent.id,
          name: agent.name,
          system: agent.system,
          ...image(agent.id),
          canCreateProjects: agent.canCreateProjects,
          canBrowse: agent.canBrowse,
          projectScope: agent.projectScope,
          hasProjectList: agent.hasProjectList,
          // Only projects the person still sees: a choice made about one they have left says nothing.
          projects: aina.agentProjects(agent.id).filter((p) => names.has(p.projectId)),
          createdAt: agent.createdAt,
          personas: aina.personas.of(agent.id).map((p) => ({
            id: p.id,
            name: p.name,
            ...image(p.id),
            createdAt: p.createdAt,
            lastUsedAt: p.lastUsedAt,
          })),
          tokens: aina.tokensOf(agent.id).map((t) => shapeToken(t, names, now)),
        })),
      }
    },

    create(session: Session, name: string) {
      return { id: aina.createAgent({ owner: humanOf(session).userId, name }) }
    },

    update(
      session: Session,
      input: { agentId: AgentId; name: string; canCreateProjects: boolean; canBrowse: boolean },
    ) {
      const agent = ownAgent(session, input.agentId)
      aina.updateAgent(agent.id, input)
      return {}
    },

    /**
     * Which projects the agent is for (docs/decisions/45). Kept to some for the first time, its list starts as
     * those it really gets into now, so what it does today goes on. After that the list is as it was left.
     */
    setScope(session: Session, input: { agentId: AgentId; scope: AgentScope }) {
      const agent = ownAgent(session, input.agentId)
      if (agent.projectScope === input.scope) return {}
      aina.transaction(() => {
        if (input.scope === 'listed' && !agent.hasProjectList) {
          const mine = gate.readable(session).map(({ project }) => project.id)
          aina.listProjects(
            agent.id,
            mine.filter((id) => gate.holds(anyToken(agent), id, 'view')),
          )
        }
        aina.setAgentScope(agent.id, input.scope)
      })
      return {}
    },

    /** What one agent may do in one project. It only ever narrows what holds for all agents. */
    setProjectAccess(session: Session, input: { agentId: AgentId; projectId: ProjectId; access: AgentAccess }) {
      const agent = ownAgent(session, input.agentId)
      aina.setAgentProject(agent.id, readableBy(session, input.projectId).project.id, input.access)
      return {}
    },

    /** Final: the agent's tokens stop working. */
    revoke(session: Session, agentId: AgentId) {
      aina.revokeAgent(ownAgent(session, agentId).id)
      return {}
    },

    /** The agent may set another; its person can take that away too. */
    removeAvatar(session: Session, agentId: AgentId) {
      aina.avatars.remove({ agent: ownAgent(session, agentId).id })
      return {}
    },

    removePersona(session: Session, personaId: PersonaId) {
      aina.personas.remove(ownPersona(session, personaId).id)
      return {}
    },

    removePersonaAvatar(session: Session, personaId: PersonaId) {
      aina.avatars.remove({ persona: ownPersona(session, personaId).id })
      return {}
    },

    /**
     * A new token for the agent. The secret is in this answer and nowhere else: aina.db keeps its hash,
     * and nothing of it goes into any log.
     */
    issueToken(session: Session, input: { agentId: AgentId; name: string | null; expiresAt: string | null }) {
      const agent = ownAgent(session, input.agentId)
      checkExpiry(input.expiresAt)
      const issued = deps.issueToken(agent.id, { name: input.name, expiresAt: input.expiresAt })
      return { tokenId: issued.tokenId, token: issued.token, mcpUrl: deps.mcpUrl() }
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
  const answered = <T extends Connection>(session: Session, answer: T | Exclude<ConnectAnswer, Connection>) => {
    if (answer === null) return fail.notFound()
    if ('retryAfterMs' in answer) {
      return fail.notAllowed(text.rules.connectionLookupsThrottled(Math.ceil(answer.retryAfterMs / 1000)))
    }
    const { agentId, ...request } = answer
    return { ...request, agent: agentId && faces.of(session).agent(agentId) }
  }

  /** Agents asking to be connected (docs/decisions/18), found by the code the agent shows its person. */
  const connections = {
    open: (session: Session, code: string) => answered(session, deps.connect.look(humanOf(session).userId, code)),

    /** Connects the agent as a new one, or as one the caller already has, which keeps its name and settings. */
    approve(
      session: Session,
      input: {
        code: string
        agent: { agentId: AgentId } | { name: string; projects: 'all' | readonly ProjectId[] }
        expiresAt: string | null
      },
    ) {
      const owner = humanOf(session).userId
      checkExpiry(input.expiresAt)
      return answered(
        session,
        deps.connect.approve(owner, input.code, ({ system }) => {
          /**
           * A new agent gets its projects in the transaction that makes it, so it is never for all of them
           * first. One connected again keeps what it had.
           */
          const create = ({ name, projects }: { name: string; projects: 'all' | readonly ProjectId[] }) => {
            const id = aina.createAgent({ owner, name })
            if (projects !== 'all') {
              aina.setAgentScope(id, 'listed')
              for (const p of projects) aina.setAgentProject(id, readableBy(session, p).project.id, 'write')
            }
            return id
          }
          const agentId = 'agentId' in input.agent ? ownAgent(session, input.agent.agentId).id : create(input.agent)
          aina.setAgentSystem(agentId, system)
          return { agentId, tokenName: system, tokenExpiresAt: input.expiresAt }
        }),
      )
    },

    refuse: (session: Session, code: string) => answered(session, deps.connect.refuse(humanOf(session).userId, code)),
  }

  return { members, agentAccessOf, settings, agents: { ...agents, connections } }
}

export type Sharing = ReturnType<typeof createSharing>
