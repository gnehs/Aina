import { type Party, principalOf } from './actor'
import type { AppAccess, AppScope, VisitorScope } from './apps'
import type { AgentId, ProjectId, UserId } from './ids'
import type { ProjectLifecycle } from './lifecycle'
import type { LinkScope } from './visitor'

/** Project roles, spec §11, in increasing order. */
export const roles = ['view', 'use', 'develop', 'owner'] as const
export type Role = (typeof roles)[number]
/** Roles a member can be given. Ownership comes from projects.owner_id, never from a grant. */
export type GrantRole = Exclude<Role, 'owner'>

/** Every role at or above R, so a handle opened for 'owner' is accepted where 'use' is required. */
export type AtLeast<R extends Role> = R extends 'view'
  ? Role
  : R extends 'use'
    ? 'use' | 'develop' | 'owner'
    : R extends 'develop'
      ? 'develop' | 'owner'
      : 'owner'

const rank: Record<Role, number> = { view: 0, use: 1, develop: 2, owner: 3 }

export function atLeast(have: Role, need: Role): boolean {
  return rank[have] >= rank[need]
}

export function meet(a: Role, b: Role): Role {
  return rank[a] <= rank[b] ? a : b
}

/** No non-human actor reaches owner, so owner-only actions (rewind, share) stay with people. */
const nonHumanCeiling: Role = 'develop'

/** The highest role this actor can hold in any project. Actions above it are never offered to it. */
export function ceilingOf(actor: Party): Role {
  switch (actor.kind) {
    case 'human':
      return 'owner'
    case 'agent':
      return nonHumanCeiling
    case 'automation':
      return meet(actor.ceiling, nonHumanCeiling)
  }
}

export type ProjectFacts = {
  readonly id: ProjectId
  readonly name: string
  readonly owner: UserId
  readonly lifecycle: ProjectLifecycle
  /** The name of an icon in the set, shown before the name; null shows the default icon. */
  readonly icon: string | null
  /** The agent that created this project as a draft, or null when a person created it. */
  readonly createdByAgent: AgentId | null
  /** Whether members may bring their own agents in. Off: only the owner's agents get in. */
  readonly memberAgents: boolean
  /**
   * What the owner's agents push goes live by itself from this time on (docs/decisions/54). null: the owner
   * puts every version live.
   */
  readonly appsLiveFrom: string | null
}

/**
 * What a person lets agents do in a project, in increasing order. A person's own setting is for their own
 * agents; the owner's is for every agent there (docs/decisions/41). Nobody has set anything: 'write'.
 */
export const agentAccesses = ['private', 'read', 'write'] as const
export type AgentAccess = (typeof agentAccesses)[number]

/** The highest role an agent holds under each. Under 'private' the project does not exist for it. */
const agentCeiling: Record<AgentAccess, Role | null> = { private: null, read: 'view', write: nonHumanCeiling }

export function stricter(a: AgentAccess, b: AgentAccess): AgentAccess {
  return agentAccesses.indexOf(a) <= agentAccesses.indexOf(b) ? a : b
}

/**
 * Which projects one agent is for, on top of what its person and the owner let all agents do
 * (docs/decisions/45). 'all': every project, and what is set for one only narrows it. 'listed': only
 * those something was set for; any other, ones made later included, does not exist for it.
 */
export const agentScopes = ['all', 'listed'] as const
export type AgentScope = (typeof agentScopes)[number]

/** What one agent has of one project by its own settings. `set` is what its person chose for that project. */
export const ownAccess = (scope: AgentScope, set: AgentAccess | null): AgentAccess =>
  set ?? (scope === 'all' ? 'write' : 'private')

/** What a session may see inside one project. Computed once per handle, applied by every read. */
export type Visibility = {
  /** Agents, automations and apps never see nodes marked agent_hidden, or anything under them. */
  readonly hideAgentHidden: boolean
  /** Through an app, only the nodes it declared exist, and project-wide rows only if it declared files. */
  readonly app: AppScope | VisitorScope | null
  /** Through a view link, only what it shows exists, and nothing says who made it. */
  readonly link: LinkScope | null
}

/** Everything there is. */
export const seesAll: Visibility = { hideAgentHidden: false, app: null, link: null }

/** The most anyone does through an app. A preview only reads (docs/decisions/13). */
export const appCeiling = (app: AppScope): Role => (app.preview ? 'view' : 'use')

export type Decision =
  { readonly allow: true; readonly role: Role; readonly visibility: Visibility } | { readonly allow: false }

export type DecideInput = {
  readonly actor: Party
  readonly project: ProjectFacts
  /** The role the principal (the human behind the actor) was given here. Not looked at for the owner. */
  readonly principalGrant: GrantRole | null
  /** What the principal, and what the project's owner, let agents do here. Only agents are bound by it. */
  readonly agentAccess: { readonly principal: AgentAccess; readonly owner: AgentAccess }
  /** The agent's own scope, and what its person set for it here. Not looked at for anyone else. */
  readonly ownProjects: { readonly scope: AgentScope; readonly set: AgentAccess | null }
  /** False when the principal is disabled, or the agent or token is revoked. */
  readonly principalActive: boolean
}

/**
 * The whole authorization policy. Gate loads the facts, this decides. Server admins are not an input:
 * an admin sees another person's project exactly as much as any other member does.
 *
 * An agent holds the least of its person's role, 'develop', what its person and the owner let agents do,
 * and what its person set for this agent alone. A member's agent gets in only while the owner lets members
 * bring agents, and a token made for some projects opens no other. Whatever a person changes holds from the
 * next request on.
 */
export function decide(input: DecideInput): Decision {
  const { actor, project } = input
  if (!input.principalActive) return deny
  const principal = principalOf(actor)
  const principalRole: Role | null = principal === project.owner ? 'owner' : input.principalGrant
  if (principalRole === null) return deny

  switch (actor.kind) {
    case 'human':
      return allow(principalRole, false)
    case 'agent': {
      if (actor.tokenProjects !== 'all' && !actor.tokenProjects.has(project.id)) return deny
      if (principalRole !== 'owner' && !project.memberAgents) return deny
      const own = ownAccess(input.ownProjects.scope, input.ownProjects.set)
      const ceiling = agentCeiling[stricter(stricter(input.agentAccess.principal, input.agentAccess.owner), own)]
      return ceiling === null ? deny : allow(meet(principalRole, ceiling), true)
    }
    case 'automation':
      if (actor.project !== project.id) return deny
      return allow(meet(principalRole, ceilingOf(actor)), true)
  }
}

/** Whether someone without an account may open the app at all: its owner, who is still here, said so, and the project is in use. */
export const linkOpen = (
  project: ProjectFacts,
  ownerActive: boolean,
  access: AppAccess,
): access is Extract<AppAccess, { level: 'link' }> =>
  ownerActive && project.lifecycle === 'active' && access.level === 'link'

/**
 * Whether a view link still shows anything. It is the owner's to give, so one made by someone who has
 * handed the project on opens nothing. Archiving does not stop it, as it stops an app: an archived project
 * stays there to be read (docs/decisions/34).
 */
export const viewLinkOpen = (project: ProjectFacts, madeBy: UserId, makerActive: boolean): boolean =>
  makerActive && madeBy === project.owner

/** Whether a member with this role may open the app's live version. */
export const memberOpens = (access: AppAccess, role: Role): boolean =>
  access.level !== 'private' || atLeast(role, 'develop')

const deny: Decision = Object.freeze({ allow: false })
const allow = (role: Role, hideAgentHidden: boolean): Decision => ({
  allow: true,
  role,
  visibility: { hideAgentHidden, app: null, link: null },
})
