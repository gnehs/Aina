import type { WriteMeta } from '../changes/committer'
import type { AtLeast, ProjectFacts } from '../core/access'
import { type Actor, type ActorSnapshot, actorKey, principalOf, type Session, type Via } from '../core/actor'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import { newId, type ProjectId } from '../core/ids'
import { canTransition, type ProjectLifecycle } from '../core/lifecycle'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'

/**
 * Platform capabilities handed to `platform` and `account` actions. Each function takes the handle it
 * needs, typed with the minimum role, so an action declared with too low a role does not compile
 * when it calls an owner-only capability.
 */
export type ProjectServices = ReturnType<typeof createServices>['project']
export type AccountServices = ReturnType<typeof createServices>['account']

export type ServiceDeps = { readonly aina: AinaDb; readonly stores: ProjectStores; readonly gate: Gate }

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
  const { aina, stores, gate } = deps

  const lifecycle = {
    transition(h: Handle<'manage', 'owner'>, meta: WriteMeta, to: ProjectLifecycle): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      if (now.flavor === 'notes') fail.notAllowed(text.rules.notesCannotRetire)
      if (!canTransition(now.flavor, now.lifecycle, to))
        fail.notAllowed(text.rules.lifecycleTransition(now.lifecycle, to))
      aina.setLifecycle(now.id, to, eventRecord(meta, 0, { from: now.lifecycle, to }))
      stores.drainEvents()
      return aina.project(now.id) ?? fail.notFound()
    },
  }

  const projects = {
    /** Humans create active projects; agents with the permission create drafts owned by their person. */
    create(session: Session, meta: WriteMeta, input: { name: string }): ProjectFacts {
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

  return {
    project: { lifecycle },
    account: { projects },
  }
}

export type { AtLeast }
