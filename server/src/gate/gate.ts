import { timingSafeEqual } from 'node:crypto'
import {
  appCeiling,
  atLeast,
  type Decision,
  decide,
  linkOpen,
  meet,
  type ProjectFacts,
  type Role,
  seesAll,
  type Visibility,
  viewLinkOpen,
} from '../core/access'
import { assertSession, type Party, principalOf, type Session } from '../core/actor'
import type { Agreed, VisitorScope } from '../core/apps'
import type { BuiltInTool } from '../core/built-in-tools'
import { type ActionError, notFound, type Outcome } from '../core/errors'
import type { NodeId, ProjectId } from '../core/ids'
import { writable } from '../core/lifecycle'
import { nodesTable } from '../core/nodes'
import { text } from '../core/text'
import {
  type AppVisitor,
  assertFeedReader,
  assertVisitor,
  type FeedReader,
  type LinkScope,
  type LinkVisitor,
  type Visitor,
} from '../core/visitor'
import type { AgentFacts, AinaDb } from '../store/aina-db'
import type { ProjectStore, ProjectStores } from '../store/project-store'
import { createView, type FilesShown, type ReadView } from './view'

/**
 * read:   content reads.
 * write:  content writes; refused with read_only while the project is retired.
 * manage: owner-level control of the project itself (retire, reactivate), allowed in any lifecycle.
 */
export type Mode = 'read' | 'write' | 'manage'
export type Need<M extends Mode = Mode, R extends Role = Role> = { readonly mode: M; readonly role: R }

declare const handleBrand: unique symbol

/**
 * Proof that decide() allowed this session into this project with at least role R. Only Gate.open
 * creates one, and handles are per call, so access taken back is gone on the very next call.
 */
export type Handle<M extends Mode = Mode, R extends Role = Role> = {
  readonly [handleBrand]: true
  readonly session: Session
  readonly project: ProjectFacts
  readonly mode: M
  /** The role actually held; at least R. */
  readonly role: Role
  readonly minimum: R
  readonly visibility: Visibility
  /** A fresh view over the project's current state. Opens the project's files on first use. */
  view(): ReadView
}
export type WriteHandle<R extends Role = Role> = Handle<'write', R>

declare const linkBrand: unique symbol

/** Proof that a link opens an app now. It reads one app node and nothing else; what a visitor sees comes from `visit`. */
export type LinkHandle = {
  readonly [linkBrand]: true
  readonly project: ProjectFacts
  readonly nodeId: NodeId
  readonly agreed: Agreed
  view(): ReadView
}

/** What someone without an account may read right now. `shows` is what their view link does; null for an app's. */
export type Visit = { readonly project: ProjectFacts; readonly view: ReadView; readonly shows: LinkScope | null }

/** An agent, whichever of its tokens it comes with: for asking whether it still may, when no call is there to ask. */
export const anyToken = (agent: Pick<AgentFacts, 'id' | 'owner'>): Party => ({
  kind: 'agent',
  agentId: agent.id,
  owner: agent.owner,
  tokenProjects: 'all',
})

const storeOfHandle = new WeakMap<Handle | LinkHandle, () => ProjectStore>()

/** The connection behind a handle. Reserved for changes/, snapshots/ and fts/ (layers.ts). */
export function storeOf(h: Handle | LinkHandle): ProjectStore {
  const get = storeOfHandle.get(h)
  if (!get) throw new Error('storeOf: not a handle from Gate.open')
  return get()
}

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

/** `filesShown` says which library files someone with a view link sees; the file library knows what they are. */
export function createGate(deps: { aina: AinaDb; stores: ProjectStores; filesShown: FilesShown }) {
  const { aina, stores, filesShown } = deps

  /** Loads what decide() asks for. An agent must also still be its person's, and not revoked. */
  function decideFor(actor: Party, project: ProjectFacts): Decision {
    const principal = principalOf(actor)
    const agent = actor.kind === 'agent' ? aina.agent(actor.agentId) : null
    const there = actor.kind !== 'agent' || (agent !== null && !agent.revoked && agent.owner === principal)
    return decide({
      actor,
      project,
      principalGrant: aina.grant(principal, project.id),
      agentAccess: {
        principal: aina.agentAccess(principal, project.id),
        owner: aina.agentAccess(project.owner, project.id),
      },
      ownProjects: {
        scope: agent?.projectScope ?? 'all',
        set: actor.kind === 'agent' ? aina.agentProject(actor.agentId, project.id) : null,
      },
      principalActive: there && aina.user(principal)?.disabled === false,
    })
  }

  /**
   * The person's own access, narrowed to what the app they are using declared, and never to a node kept
   * from agents: an agent wrote the app, and whatever it reads it can send back in an error or a cell.
   */
  function decideSession(session: Session, project: ProjectFacts): Decision {
    const { actor, app } = session
    // An agent can have several tokens, so that it may still come in says nothing about the one it came with.
    if (actor.kind === 'agent' && aina.token(actor.tokenId)?.revoked !== false) return { allow: false }
    const d = decideFor(actor, project)
    if (!d.allow || app === null) return d
    if (app.project !== project.id) return { allow: false }
    return {
      allow: true,
      role: meet(d.role, appCeiling(app)),
      visibility: { ...d.visibility, hideAgentHidden: true, app },
    }
  }

  function mint<M extends Mode, R extends Role>(
    session: Session,
    project: ProjectFacts,
    need: Need<M, R>,
    role: Role,
    visibility: Visibility,
  ): Handle<M, R> {
    const store = () => stores.get(project.id)
    const handle = {
      session,
      project,
      mode: need.mode,
      role,
      minimum: need.role,
      visibility,
      view: () => createView(store().db, visibility).view,
    } as Handle<M, R>
    storeOfHandle.set(handle, store)
    return handle
  }

  /** The door for people without an account. What the link opens is one app; without it, or with an old one, nothing. */
  function openLink(id: ProjectId, nodeId: NodeId, link: string): LinkHandle | null {
    const project = aina.project(id)
    const access = aina.apps.access(nodeId)
    if (
      !project ||
      !linkOpen(project, aina.user(project.owner)?.disabled === false, access) ||
      !same(access.link, link)
    )
      return null
    const store = () => stores.get(id)
    const nodes = new Map([[nodeId, 'read'] as const])
    const alone: VisitorScope = {
      ...{ project: id, page: null, nodes, files: false },
      ...{ preview: true, visitor: true },
    }
    const handle = {
      project,
      nodeId,
      agreed: access.agreed,
      view: () => createView(store().db, { ...seesAll, app: alone }).view,
    } as LinkHandle
    storeOfHandle.set(handle, store)
    return handle
  }

  function visitApp({ project, nodeId, link, scope }: AppVisitor): Visit | null {
    const h = openLink(project, nodeId, link)
    if (!h || scope.project !== project) return null
    const { view } = createView(stores.get(project).db, { ...seesAll, hideAgentHidden: true, app: scope })
    return { project: h.project, view, shows: null }
  }

  function visitPages({ project: id, linkId }: LinkVisitor): Visit | null {
    const project = aina.project(id)
    const link = aina.viewLinks.of(id).find((l) => l.id === linkId)
    if (!project || !link || !viewLinkOpen(project, link.madeBy, aina.user(link.madeBy)?.disabled === false))
      return null
    const shows = { root: link.node, library: link.library }
    return { project, view: linkView(id, shows), shows }
  }

  /** What whoever has a view link reads through. */
  function linkView(id: ProjectId, shows: LinkScope): ReadView {
    const visibility = { ...seesAll, hideAgentHidden: true, link: shows }
    return createView(stores.get(id).db, visibility, { filesShown }).view
  }

  /**
   * Whether someone who left something in this project could still reach it with this role, through any
   * login or token of theirs. An answer for bookkeeping: it opens nothing.
   */
  function holds(party: Party, id: ProjectId, need: Role): boolean {
    const project = aina.project(id)
    const d = project && decideFor(party, project)
    return d?.allow === true && atLeast(d.role, need)
  }

  return {
    openLink,
    holds,

    /**
     * What a calendar subscription reads: the projects its person can read now, through the same view they
     * have on the web. null once they are disabled, or for one project's, once they cannot read it.
     */
    feed(reader: FeedReader): { readonly project: ProjectFacts; readonly view: ReadView }[] | null {
      assertFeedReader(reader)
      const { user, project: only } = reader
      if (aina.user(user)?.disabled !== false) return null
      const found = (only ? [only] : aina.projectIdsFor(user)).flatMap((id) => {
        const project = aina.project(id)
        const d = project && decideFor({ kind: 'human', userId: user }, project)
        return project && d?.allow ? [{ project, view: createView(stores.get(id).db, d.visibility).view }] : []
      })
      return only && !found.length ? null : found
    },

    /** What a link to these pages would show, for their owner to look at before or after making it. */
    asLinked: (h: Handle<'manage', 'owner'>, shows: LinkScope): ReadView => linkView(h.project.id, shows),

    /** null once their link is closed, changed, or opens nothing any more. */
    visit(visitor: Visitor): Visit | null {
      assertVisitor(visitor)
      return visitor.kind === 'app' ? visitApp(visitor) : visitPages(visitor)
    },

    /**
     * The single door to project data. Unknown project and no access return the same frozen
     * not_found, and in neither case are the project's files opened.
     */
    open<M extends Mode, R extends Role>(session: Session, id: ProjectId, need: Need<M, R>): Outcome<Handle<M, R>> {
      assertSession(session)
      const project = aina.project(id)
      if (!project) return { ok: false, error: notFound }
      const stop = session.stopped()
      const d = decideSession(session, project)
      if (stop === 'ended' || !d.allow) return { ok: false, error: notFound }
      if (!atLeast(d.role, need.role)) return { ok: false, error: forbidden(need.role) }
      if (need.mode === 'write' && !writable(project.lifecycle)) {
        return { ok: false, error: { code: 'read_only', message: text.errors.readOnly } }
      }
      if (need.mode !== 'read' && stop === 'held') {
        return { ok: false, error: { code: 'not_allowed', message: text.apps.rules.held } }
      }
      return { ok: true, value: mint(session, project, need, d.role, d.visibility) }
    },

    /** The agents that hold at least this role here, whoever's they are: the owner's first. */
    agentsIn(id: ProjectId, need: Role): AgentFacts[] {
      const project = aina.project(id)
      if (!project) return []
      const people = [project.owner, ...aina.memberGrants(id).map(({ user }) => user.id)]
      return people.flatMap((person) => aina.agentsOf(person)).filter((agent) => holds(anyToken(agent), id, need))
    },

    /**
     * Whether the owner lets AI agents use the project's terminal or browser (docs/decisions/84). It only ever
     * takes away from what a role gives, so whoever asks has settled that first.
     */
    agentsMayUse(id: ProjectId, tool: BuiltInTool): boolean {
      // Opening a project from before decides it (store/built-in-tools.ts).
      if (aina.agentTool(id, tool) === null && aina.project(id)) stores.get(id)
      return aina.agentTool(id, tool) === true
    },

    /**
     * Those of `nodes` that are deleted, for anyone, each with what it was called if anything of it is left
     * to say so. The tree is read once however many are asked about. Bookkeeping.
     */
    gone(id: ProjectId, nodes: readonly NodeId[]): Gone {
      if (!nodes.length) return new Map()
      const { db } = stores.get(id)
      const { view } = createView(db, seesAll)
      const titleOf = (node: NodeId) =>
        db.get<{ title: string }>(`SELECT title FROM ${nodesTable.name} WHERE id = ?`, [node])?.title ?? null
      return new Map(nodes.filter((n) => !view.findNode(n)).map((n) => [n, titleOf(n)]))
    },

    /** Every project this session can read, as read handles. Projects it cannot read are never opened. */
    readable(session: Session): Handle<'read', 'view'>[] {
      assertSession(session)
      if (session.stopped() === 'ended') return []
      const actor = session.actor
      const candidates = actor.kind === 'automation' ? [actor.project] : aina.projectIdsFor(principalOf(actor))
      const out: Handle<'read', 'view'>[] = []
      for (const id of candidates) {
        const project = aina.project(id)
        if (!project) continue
        const d = decideSession(session, project)
        if (d.allow) out.push(mint(session, project, { mode: 'read', role: 'view' }, d.role, d.visibility))
      }
      return out
    },
  }
}

export type Gate = ReturnType<typeof createGate>
/** Nodes that are deleted, by what they were called. */
export type Gone = ReadonlyMap<NodeId, string | null>

function forbidden(need: Role): ActionError {
  return { code: 'forbidden', message: text.errors.forbidden(need), need }
}
