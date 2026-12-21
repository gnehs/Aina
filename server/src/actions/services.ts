import type { WriteMeta } from '../changes/committer'
import { listChanges, type UndoResolution, type UndoTarget, undo } from '../changes/history'
import type { AtLeast, ProjectFacts } from '../core/access'
import {
  type Actor,
  type ActorSnapshot,
  actorKey,
  assertSession,
  principalOf,
  type Session,
  type Via,
} from '../core/actor'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import { newId, type ProjectId, type RestorePointId } from '../core/ids'
import { canTransition, type ProjectLifecycle } from '../core/lifecycle'
import type { TableResolver } from '../core/table'
import { text } from '../core/text'
import { searchProjects } from '../fts/search'
import type { Gate, Handle, WriteHandle } from '../gate/gate'
import type { Snapshots } from '../snapshots/engine'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'

/**
 * Platform capabilities handed to `platform` and `account` actions. Each function takes the handle it
 * needs, typed with the minimum role, so an action declared with too low a role does not compile
 * when it calls an owner-only capability.
 */
export type ProjectServices = ReturnType<typeof createServices>['project']
export type AccountServices = ReturnType<typeof createServices>['account']

export type ServiceDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly snapshots: Snapshots
  readonly tables: TableResolver
}

export function snapshotOf(aina: AinaDb, actor: Actor): ActorSnapshot {
  const nameOf = (id: string) => aina.user(principalOf(actor))?.name ?? id
  switch (actor.kind) {
    case 'human':
      return { kind: 'human', userId: actor.userId, name: nameOf(actor.userId) }
    case 'agent':
      return {
        kind: 'agent',
        agentId: actor.agentId,
        name: aina.agent(actor.agentId)?.name ?? actor.agentId,
        onBehalfOf: { userId: actor.owner, name: nameOf(actor.owner) },
      }
    case 'automation':
      return { kind: 'automation', source: actor.source, authorizedBy: actor.authorizedBy }
  }
}

export function writeMetaFor(
  aina: AinaDb,
  session: Session,
  action: string,
  wire: {
    reason?: string | undefined
    task_id?: string | undefined
    model?: string | undefined
    dry_run?: boolean | undefined
  },
): WriteMeta {
  return {
    action,
    actor: snapshotOf(aina, session.actor),
    actorKey: actorKey(session.actor),
    via: session.via,
    reason: wire.reason ?? null,
    reasonIsClaim: session.actor.kind !== 'human',
    taskId: (wire.task_id ?? null) as WriteMeta['taskId'],
    model: wire.model ?? null,
    dryRun: wire.dry_run ?? false,
  }
}

export function eventRecord(meta: WriteMeta, rev: number, detail: unknown): ChangeRecord {
  return {
    id: newId.change(),
    kind: 'event',
    rev,
    at: new Date().toISOString(),
    actor: meta.actor,
    actorKey: meta.actorKey,
    via: meta.via as Via,
    action: meta.action,
    reason: meta.reason,
    reasonIsClaim: meta.reasonIsClaim,
    model: meta.model,
    taskId: meta.taskId,
    undoes: [],
    detail,
    rows: [],
  }
}

export type ProjectSummary = ProjectFacts & { readonly role: string }

export function createServices(deps: ServiceDeps) {
  const { aina, stores, gate, snapshots, tables } = deps

  const lifecycle = {
    transition(h: Handle<'manage', 'owner'>, meta: WriteMeta, to: ProjectLifecycle): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      if (now.flavor === 'notes') fail.notAllowed(text.rules.notesCannotRetire)
      if (!canTransition(now.flavor, now.lifecycle, to))
        fail.notAllowed(text.rules.lifecycleTransition(now.lifecycle, to))
      if (to === 'retired') snapshots.create(h, { kind: 'auto', cause: 'before_retire', by: meta.actor })
      aina.setLifecycle(now.id, to, eventRecord(meta, 0, { from: now.lifecycle, to }))
      stores.drainEvents()
      return aina.project(now.id) ?? fail.notFound()
    },
  }

  const projects = {
    /** Humans create active projects; agents with the permission create drafts owned by their person. */
    create(session: Session, meta: WriteMeta, input: { name: string }): ProjectFacts {
      assertSession(session)
      const actor = session.actor
      if (actor.kind === 'automation' || (actor.kind === 'agent' && !actor.canCreateProjects)) {
        fail.notAllowed(text.rules.agentCannotCreateProjects)
      }
      const id: ProjectId = newId.project()
      const facts: ProjectFacts = {
        id,
        name: input.name,
        owner: principalOf(actor),
        flavor: 'normal',
        lifecycle: actor.kind === 'agent' ? 'draft' : 'active',
      }
      aina.createProject(
        { ...facts, createdByAgent: actor.kind === 'agent' ? actor.agentId : null },
        eventRecord(meta, 0, { name: input.name, lifecycle: facts.lifecycle }),
        'develop',
      )
      stores.drainEvents()
      return facts
    },
    list(session: Session): ProjectSummary[] {
      return gate.readable(session).map((h) => ({ ...h.project, role: h.role }))
    },
  }

  /** Account actions are humanOnly; this narrows the actor for them. */
  const humanOf = (session: Session) => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor : fail.notFound()
  }

  const me = (session: Session) => {
    const user = aina.user(humanOf(session).userId) ?? fail.notFound()
    return { username: user.username, displayName: user.name, isAdmin: user.isAdmin, timezone: user.timezone }
  }

  const logins = {
    list(session: Session) {
      const actor = humanOf(session)
      return aina.loginsOf(actor.userId).map((l) => ({
        id: l.id,
        device: l.device,
        ip: l.ip,
        createdAt: l.createdAt,
        lastUsedAt: l.lastUsedAt,
        current: l.id === actor.loginId,
      }))
    },
    logout: (session: Session) => aina.deleteLogin(humanOf(session).loginId),
    logoutOthers(session: Session): number {
      const actor = humanOf(session)
      return aina.deleteOtherLogins(actor.userId, actor.loginId)
    },
  }

  const search = {
    query: (session: Session, query: string, limit: number) => searchProjects(gate.readable(session), query, limit),
  }

  const history = {
    list: (h: Handle, opts: { limit: number; groupId?: string | undefined }) => listChanges(h, opts),
    undo: (h: WriteHandle, meta: WriteMeta, target: UndoTarget, resolutions: readonly UndoResolution[]) =>
      undo(h, meta, tables, target, resolutions),
  }

  const restorePoints = {
    create: (h: Handle<'write', AtLeast<'develop'>>, meta: WriteMeta, name: string | null) =>
      snapshots.create(h, { kind: 'manual', cause: 'manual', name, by: meta.actor }),
    list: (h: Handle) => snapshots.list(h),
    treeAt(h: Handle, id: string) {
      const at = snapshots.readAt(h, id)
      try {
        return at.view.nodes().map((n) => ({ id: n.id, parentId: n.parent_id, kind: n.kind, title: n.title }))
      } finally {
        at.close()
      }
    },
    rewind: (h: Handle<'manage', 'owner'>, meta: WriteMeta, id: RestorePointId) => snapshots.rewind(h, meta, id),
    remove: (h: Handle<'manage', 'owner'>, id: string) => snapshots.remove(h, id),
  }

  return {
    project: { lifecycle, history, restorePoints },
    account: { projects, search, me, logins },
  }
}

export type { AtLeast }
