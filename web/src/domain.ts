import type { AgentAccess, Role } from '../../server/src/core/access'
import type { ActorSnapshot } from '../../server/src/core/actor'
import type { BuiltInTool } from '../../server/src/core/built-in-tools'
import type { NodeId, ProjectId, RestorePointId } from '../../server/src/core/ids'
import type { RestorableKind, NodeKind as ServerNodeKind } from '../../server/src/core/kinds'
import type { Output } from './api/contract'

export type { ActorSnapshot, AgentAccess, NodeId, ProjectId, RestorePointId, Role }

/** The kinds the web can show. The type check below fails if the server gains or loses one. */
export const NODE_KINDS = ['doc', 'sheet', 'database', 'app'] as const
export type NodeKind = (typeof NODE_KINDS)[number]
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const kindsMatchServer: Same<NodeKind, ServerNodeKind> = true
void kindsMatchServer

/** What every project has without anybody adding it (docs/decisions/84). Checked the same way. */
export const TOOLS = ['terminal', 'browser'] as const
export type Tool = (typeof TOOLS)[number]
const toolsMatchServer: Same<Tool, BuiltInTool> = true
void toolsMatchServer

/** The kinds of which one node can be looked at in a restore point and put back. Checked the same way. */
const RESTORABLE_KINDS = ['doc', 'sheet', 'database'] as const
const restorableMatchServer: Same<(typeof RESTORABLE_KINDS)[number], RestorableKind> = true
void restorableMatchServer

export const isRestorable = (k: string) => (RESTORABLE_KINDS as readonly string[]).includes(k)
export const isNodeKind = (k: string): k is NodeKind => (NODE_KINDS as readonly string[]).includes(k)

export type Me = Output<'account.me'>
/** As much of a project as the screens use. A view link says no more than this of the one it shows. */
export type Project = Pick<
  Output<'projects.list'>['projects'][number],
  'id' | 'name' | 'icon' | 'role' | 'lifecycle' | 'draft' | 'agentAccess'
> &
  Partial<
    Pick<Output<'projects.list'>['projects'][number], 'createdByAgent' | 'ownerName' | 'memberAgents' | 'sectionId'>
  >
/** One of the person's own sections of the sidebar (docs/decisions/69). */
export type Section = NonNullable<Output<'projects.list'>['sections']>[number]
export type SectionId = Section['id']
export type RestorePoint = Output<'timemachine.list_restore_points'>['points'][number]
export type Change = Output<'history.read_changes'>['changes'][number]
export type Login = Output<'account.list_logins'>['logins'][number]
export type SearchHit = Output<'search.query'>['hits'][number]
export type SecurityEvent = Output<'account.security_log'>['events'][number]
export type SecurityEventKind = SecurityEvent['kind']
export type SecurityActor = SecurityEvent['by']

type WireNode = Output<'projects.get'>['tree'][number]

/** A node as the client holds it. `pending` marks one the server has not confirmed yet. */
export type TreeNode = {
  readonly id: NodeId
  readonly projectId: ProjectId
  readonly parentId: NodeId | null
  readonly kind: string
  readonly title: string
  readonly icon: string | null
  readonly pos: string
  readonly pending?: boolean
  /** For the document of a database row. It is reached from its row, so no list of nodes shows it. */
  readonly row?: { readonly id: string; readonly tableId: string }
}

export function nodeFromWire(projectId: ProjectId, n: WireNode): TreeNode {
  return {
    id: n.id as NodeId,
    projectId,
    parentId: n.parentId as NodeId | null,
    kind: n.kind,
    title: n.title,
    icon: n.icon,
    pos: n.pos,
    ...(n.row && { row: n.row }),
  }
}

const roleRank: Record<Role, number> = { view: 0, use: 1, develop: 2, owner: 3 }
const asRole = (r: string): Role => (r in roleRank ? (r as Role) : 'view')

export function can(project: Project, need: Role): boolean {
  return roleRank[asRole(project.role)] >= roleRank[need]
}

/** The role it takes to open each. */
const toolRole: Record<Tool, Role> = { terminal: 'develop', browser: 'use' }
/** Of what this Aina offers, what this person can open in the project. */
export const toolsFor = (project: Project, offered: readonly Tool[]): readonly Tool[] =>
  offered.filter((tool) => can(project, toolRole[tool]))

/** What a person can set for their agents in a project, the widest first (docs/decisions/41). */
export const agentAccesses: readonly AgentAccess[] = ['write', 'read', 'private']

/** No agent of this person sees it, whether they or the owner made it so. */
export function isPrivate(project: Project): boolean {
  const { agentAccess: set } = project
  return set?.mine === 'private' || set?.owner === 'private'
}

/**
 * What holds for every agent of this person here, when that is less than writing: no setting for one of
 * them gives more (docs/decisions/45). closed: the owner does not let members bring agents. viewer: the
 * person may only view, and their agents do no more than they do.
 */
export function agentLimit(project: Project): 'read' | 'private' | 'closed' | 'viewer' | null {
  if (project.role !== 'owner' && project.memberAgents === false) return 'closed'
  const { agentAccess: set } = project
  const both = [set?.mine, set?.owner]
  if (both.includes('private')) return 'private'
  if (both.includes('read')) return 'read'
  return roleCeiling(project.role) === 'read' ? 'viewer' : null
}

/** The most a person's agents get by the person's own role. */
function roleCeiling(role: string): AgentAccess {
  return asRole(role) === 'view' ? 'read' : 'write'
}

/** Whether this gives more than the most that may be had. */
export function widerThan(access: AgentAccess, ceiling: AgentAccess): boolean {
  return agentAccesses.indexOf(access) < agentAccesses.indexOf(ceiling)
}

/** The most one agent of this person can get here, whatever is chosen for it. */
export function agentCeiling(project: Project): AgentAccess {
  const limit = agentLimit(project)
  if (limit === 'closed' || limit === 'private') return 'private'
  return limit ? 'read' : 'write'
}

/**
 * The ceiling where the list of members is at hand too: what the server says all of the person's agents
 * get (null: they do not get in) and the role it gives. The list and the project are read apart and
 * either may be the older one, so the stricter holds.
 */
export function listedCeiling(project: Project, holds: AgentAccess | null, role: string): AgentAccess {
  return underCeiling(underCeiling(agentCeiling(project), holds ?? 'private'), roleCeiling(role))
}

/** What one agent really gets: what was chosen for it, no more than the ceiling. */
export function underCeiling(chosen: AgentAccess, ceiling: AgentAccess): AgentAccess {
  return widerThan(chosen, ceiling) ? ceiling : chosen
}

type Reach = Pick<Output<'agents.list'>['agents'][number], 'projectScope' | 'projects'>

/** What a person chose for one agent in a project, before what holds for all of theirs. */
export function chosenFor(agent: Reach, project: Project): AgentAccess {
  const set = agent.projects.find((p) => p.projectId === project.id)
  return set?.access ?? (agent.projectScope === 'all' ? 'write' : 'private')
}

/** Whether this one agent gets into the project, by everything that is set. */
export function usableBy(agent: Reach, project: Project): boolean {
  return underCeiling(chosenFor(agent, project), agentCeiling(project)) !== 'private'
}

/** Viewers see the content only, not its history: changes and restore points (spec §11). */
export function canSeeHistory(project: Project): boolean {
  return can(project, 'use')
}

/** Retired projects and anything the person may only view take no content writes. */
export function isReadOnly(project: Project): boolean {
  return project.lifecycle === 'retired' || !can(project, 'use')
}

/** A project or one of its nodes, as one string: what a sidebar row, a menu and a rename are about. */
export type RowKey = `p:${string}` | `n:${string}`
export const projectKey = (id: ProjectId): RowKey => `p:${id}`
export const nodeKey = (id: NodeId): RowKey => `n:${id}`

export type RowRef = { kind: 'project'; id: ProjectId } | { kind: 'node'; id: NodeId }
export function parseKey(key: string): RowRef {
  return key.startsWith('p:')
    ? { kind: 'project', id: key.slice(2) as ProjectId }
    : { kind: 'node', id: key.slice(2) as NodeId }
}

/**
 * Who may rename a project or change its icon: the server takes it from the owner alone
 * (server/src/projects/drafts.test.ts), and from nobody while it is archived.
 */
export const canNameProject = (project: Project) => can(project, 'owner') && !isReadOnly(project)

export type SidebarSection = 'mine' | 'shared' | 'drafts' | 'retired'

export function sectionOf(project: Project): SidebarSection {
  if (project.lifecycle === 'draft') return 'drafts'
  if (project.lifecycle === 'retired') return 'retired'
  return project.role === 'owner' ? 'mine' : 'shared'
}

/** A project in one of the person's sections shows there; a draft or an archived one never does. */
export function groupProjects(projects: readonly Project[], sections: readonly Section[]) {
  const bySection: Record<SidebarSection, Project[]> = { mine: [], shared: [], drafts: [], retired: [] }
  const filed = new Map<string, Project[]>(sections.map((s) => [s.id, []]))
  for (const p of projects) {
    const home = sectionOf(p)
    const kept = home === 'mine' || home === 'shared' ? filed.get(p.sectionId ?? '') : undefined
    ;(kept ?? bySection[home]).push(p)
  }
  return { bySection, filed }
}

/** From the top of the sidebar to its end. */
export function inSidebarOrder(projects: readonly Project[], sections: readonly Section[]): Project[] {
  const { bySection, filed } = groupProjects(projects, sections)
  return [
    ...bySection.drafts,
    ...[...filed.values()].flat(),
    ...bySection.mine,
    ...bySection.shared,
    ...bySection.retired,
  ]
}

/**
 * What the home address opens: one of the person's own projects, then one shared with them, then a draft
 * waiting for them. A retired one never opens by itself.
 */
export function landingProject(projects: readonly Project[]): Project | undefined {
  const firstIn = (section: SidebarSection) => projects.find((p) => sectionOf(p) === section)
  return firstIn('mine') ?? firstIn('shared') ?? firstIn('drafts')
}

const byPos = (a: TreeNode, b: TreeNode) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : 1)

export function childrenOf(nodes: readonly TreeNode[], parentId: NodeId | null): TreeNode[] {
  return nodes.filter((n) => n.parentId === parentId && !n.row).sort(byPos)
}

export function descendantIds(nodes: readonly TreeNode[], id: NodeId): NodeId[] {
  const out: NodeId[] = []
  const walk = (parent: NodeId) => {
    for (const n of nodes) {
      if (n.parentId === parent) {
        out.push(n.id)
        walk(n.id)
      }
    }
  }
  walk(id)
  return out
}

export function ancestorsOf(nodes: readonly TreeNode[], id: NodeId): TreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: TreeNode[] = []
  let cur = byId.get(id)?.parentId ?? null
  while (cur) {
    const n = byId.get(cur)
    if (!n) break
    out.unshift(n)
    cur = n.parentId
  }
  return out
}

/**
 * A temporary position that sorts right after `after` (or first), for showing a move before the server
 * answers with the real one. Server positions never contain U+0000, so nothing sorts between.
 */
export function positionAfter(after: TreeNode | undefined): string {
  return after ? `${after.pos}\u0000` : ''
}
