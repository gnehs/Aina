import { commit, type WriteMeta, type WriteTx } from '../changes/committer'
import { atLeast, ceilingOf } from '../core/access'
import { assertSession, principalOf, type Session } from '../core/actor'
import { Abort, type ActingAs, type Issue, internalError, invalid, notFound, type Outcome } from '../core/errors'
import type { ProjectId, RestorePointId } from '../core/ids'
import { BasisSchema, explainIssues, ProjectIdSchema, writeMetaShape, z } from '../core/schema'
import { text } from '../core/text'
import type { Visitor } from '../core/visitor'
import type { Gate } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AinaDb } from '../store/aina-db'
import { type ActionDef, exampleOf, mutates, type RequestFrom, type VisitorRead } from './define'
import { namedPersona } from './personas'
import { type createServices, writeMetaFor } from './services'

type Services = ReturnType<typeof createServices>

const metaSchema = z.strictObject(writeMetaShape)
const { as: _as, ...namelessShape } = writeMetaShape
/** What a write takes beside its own input. Reading takes none of it. */
function metaShapeOf(def: ActionDef) {
  if (!mutates(def)) return null
  return def.scope === 'account' && def.namesCaller ? namelessShape : writeMetaShape
}
const projectKeys = z.object({ projectId: ProjectIdSchema })
/** defineAction's types already require basis in every write schema; this states it at runtime too. */
const writeKeys = z.object({ basis: BasisSchema })
const wireSchemas = new WeakMap<ActionDef, z.ZodObject>()

/** The input as it arrives on the wire: the action's own fields plus reason, task_id, model, dry_run for writes. */
export function wireSchema(def: ActionDef): z.ZodObject {
  let s = wireSchemas.get(def)
  if (!s) {
    const meta = metaShapeOf(def)
    s = (meta ? def.input.extend(meta) : def.input).strict()
    wireSchemas.set(def, s)
  }
  return s
}

/**
 * Whether a session may see this action at all. Hidden actions answer not_found and are left out of
 * tool lists: human-only actions, account actions the actor does not qualify for, project actions
 * needing a role above the actor's ceiling (an agent never holds owner, so it never sees retire), and
 * through an app everything but the few actions made for apps.
 */
export function availableTo(def: ActionDef, session: Session): boolean {
  if (session.app && !(def.app === true || (def.app === 'files' && session.app.files))) return false
  if (def.humanOnly && session.actor.kind !== 'human') return false
  if (def.scope === 'project' && !atLeast(ceilingOf(session.actor), def.role)) return false
  if (def.scope === 'account' && def.availableTo && !def.availableTo(session.actor)) return false
  return true
}

type Known = Pick<AinaDb, 'user' | 'agent'>

/** availableTo, plus what lives in aina.db rather than on the actor: the admin flag and `requires`. */
export function visibleTo(def: ActionDef, session: Session, aina: Known): boolean {
  if (!availableTo(def, session)) return false
  if (def.requires && !(session.actor.kind === 'agent' && aina.agent(session.actor.agentId)?.canBrowse)) return false
  if (def.scope !== 'account' || !def.adminOnly) return true
  const user = session.actor.kind === 'human' ? aina.user(session.actor.userId) : null
  return user?.isAdmin === true && !user.disabled
}

/**
 * `followUp`: Aina finishing what an earlier call began, such as listing an upload whose bytes are in.
 * Whoever it was said so then, or could not, so `as` is not asked for again.
 */
export type Invoke = (
  def: ActionDef,
  session: Session,
  raw: unknown,
  from?: RequestFrom | null,
  followUp?: boolean,
) => Promise<Outcome<unknown>>

/** What is wrong with the shape of the arguments, the action's own fields and what a write takes beside them. */
function split(def: Pick<ActionDef, 'input'>, raw: unknown, taken: readonly string[]) {
  const record =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  if (!record) return { record, issues: explainIssues([]), input: null, wire: null }
  const own: Record<string, unknown> = {}
  const meta: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(record)) (taken.includes(k) ? meta : own)[k] = v
  const input = def.input.strict().safeParse(own)
  const wire = metaSchema.safeParse(meta)
  const issues = explainIssues([
    ...(input.success ? [] : input.error.issues),
    ...(wire.success ? [] : wire.error.issues),
  ])
  return { record, issues, input: input.data ?? null, wire: wire.data ?? null }
}

const notAnObject = () => [{ path: '(root)', message: text.issues.expected('object') }]

/**
 * The one pipeline every surface calls: HTTP, MCP, tests, and later the SDK and cron. Who may reach
 * the action, and for a project action who may reach that project, is settled before the input is
 * read: a caller who cannot use it gets not_found whatever it sent, so errors never describe an
 * action or a project it cannot see. Then validation, once; then the committer for writes. An
 * unexpected exception is logged in full and answered with a generic `internal` error, the same on
 * every surface, so paths, SQL and stack traces never reach the caller.
 */
export function createInvoke(deps: {
  aina: AinaDb
  gate: Gate
  services: Services
  log?: (message: string, error: unknown) => void
}): Invoke {
  const log = deps.log ?? ((message, error) => console.error(message, error))

  /**
   * The action's example as this caller would have to send it, so that copying it is not refused for what
   * the example leaves out: agents write with a `reason`, and with `as` where several share a connection.
   * With several names there is no telling which is the caller's, and the refusal lists them.
   */
  function exampleFor(def: ActionDef, { actor, app }: Session, given: unknown): unknown {
    if (!mutates(def) || actor.kind === 'human') return exampleOf(def)
    const example = { ...exampleOf(def), reason: text.examples.reason }
    if (actor.kind !== 'agent' || app || (def.scope === 'account' && def.namesCaller)) return example
    const names = deps.aina.personas.of(actor.agentId).map((p) => p.name)
    const [first] = names
    if (first === undefined) return example
    const mine = names.find((n) => n === given) ?? (names.length === 1 ? first : text.examples.name)
    return { ...example, as: mine }
  }

  /** Everything that is wrong is said at once, so that nothing is mended only to hear of the next. */
  function validate(def: ActionDef, session: Session, raw: unknown, followUp: boolean) {
    const shape = metaShapeOf(def)
    const { record, issues, input, wire } = split(def, raw, shape ? Object.keys(shape) : [])
    const refused = (all: readonly Issue[]) => invalid(all, exampleFor(def, session, record?.as))
    if (!record) return { error: refused(notAnObject()) }
    const all = [...issues]
    const told = (path: string) => all.some((i) => i.path === path)
    if (mutates(def) && session.actor.kind !== 'human' && record.reason === undefined) {
      all.push({ path: 'reason', message: text.errors.reasonRequired })
    }
    // An app's page has nowhere to say a name, so what is done through one stays the agent's own.
    const mustName = !followUp && !session.app && !(def.scope === 'account' && def.namesCaller)
    const named =
      mutates(def) && !told('as') ? namedPersona(deps.aina, session, record.as as string | undefined, mustName) : null
    if (named && 'issue' in named) all.push(named.issue)
    if (all.length || !input || !wire) return { error: refused(all) }
    if (wire.dry_run && !(def.scope === 'project' && def.effect === 'write')) {
      return { error: invalid([{ path: 'dry_run', message: text.errors.dryRunUnsupported }]) }
    }
    const persona = named && 'persona' in named ? named.persona : undefined
    const meta = writeMetaFor(deps.aina, session, def.name, wire, persona)
    // An app's page speaks for no persona, and is told nothing about the agent trying it out.
    const { actor } = meta
    const as: ActingAs | undefined =
      mutates(def) && actor.kind === 'agent' && !session.app
        ? { id: actor.persona?.id ?? actor.agentId, name: actor.persona?.name ?? actor.name }
        : undefined
    return { input, meta, as }
  }

  /** What was open to others and is deleted now is closed for good, all of it from one look at the tree. */
  function closeGone(project: ProjectId, meta: WriteMeta): void {
    const { appAccess, appReach, viewLinks } = deps.services.project
    const held = [...appAccess.opened(project), ...viewLinks.opened(project), ...appReach.kept(project)]
    const gone = deps.gate.gone(project, held)
    if (!gone.size) return
    appReach.closeGone(project, gone, meta)
    appAccess.closeGone(project, gone, meta)
    viewLinks.closeGone(project, gone, meta)
  }

  /** Deleted while a call was busy in it: whatever went wrong then, the call is answered like a new one. */
  function deletedMeanwhile(raw: unknown): boolean {
    const target = projectKeys.safeParse(raw)
    return target.success && deps.aina.wasDeleted(target.data.projectId)
  }

  async function answer(
    def: ActionDef,
    session: Session,
    raw: unknown,
    from: RequestFrom | null,
    followUp: boolean,
    signed: (as: ActingAs | undefined) => void,
  ): Promise<Outcome<unknown>> {
    /**
     * Asked once more when a call that waited for something has its answer, or an error to tell about: what
     * was taken from the caller meanwhile is not told to them any more. Set once the project was opened. Not
     * for what a person changes: leaving a project, or deleting it, is what takes it from them.
     */
    let still: () => Outcome<unknown> = () => ({ ok: true, value: null })
    try {
      assertSession(session)
      if (!visibleTo(def, session, deps.aina)) return { ok: false, error: notFound }
      const check = () => {
        const v = validate(def, session, raw, followUp)
        if (!v.error) signed(v.as)
        return v
      }

      if (def.scope === 'account') {
        const v = check()
        if (v.error) return { ok: false, error: v.error }
        return {
          ok: true,
          value: await def.run({ session, from, meta: v.meta, services: deps.services.account }, v.input),
        }
      }

      // A projectId that is not even well formed names no project; validation explains it.
      const target = projectKeys.safeParse(raw)
      if (!target.success) {
        const v = check()
        return { ok: false, error: v.error ?? invalid([{ path: 'projectId', message: text.issues.required }]) }
      }
      const { projectId } = target.data
      if (session.app?.preview && mutates(def)) {
        return { ok: false, error: { code: 'not_allowed', message: text.apps.rules.previewReadOnly } }
      }
      if (!mutates(def) || session.actor.kind !== 'human') {
        still = () => {
          const now = deps.gate.open(session, projectId, { mode: 'read', role: def.role })
          // Told like a new call, which is refused before anything says whom it is from.
          if (!now.ok) signed(undefined)
          return now
        }
      }
      switch (def.effect) {
        case 'read': {
          const h = deps.gate.open(session, projectId, { mode: 'read', role: def.role })
          if (!h.ok) return h
          const v = check()
          if (v.error) return { ok: false, error: v.error }
          const scoped = { ...v.input, projectId }
          const { project, role } = h.value
          const value = await def.run(h.value.view(), scoped, { project, role, payer: principalOf(session.actor) })
          const now = still()
          return now.ok ? { ok: true, value } : now
        }
        case 'write': {
          const need = { mode: 'write', role: def.role } as const
          const early = deps.gate.open(session, projectId, need)
          if (!early.ok) return early
          const v = check()
          if (v.error) return { ok: false, error: v.error }
          const { basis } = writeKeys.parse(v.input)
          const args = { ...v.input, projectId, basis }
          let prepared: unknown
          const relied: ((tx: WriteTx) => void)[] = []
          if (def.prepare) {
            const view: ReadView = {
              ...early.value.view(),
              depend: (table, key) => relied.push((tx) => tx.depend(table, key)),
            }
            // The committer checks this too, but preparing on a basis from the future would waste the work.
            const clock = view.basis()
            if (basis > clock) {
              return { ok: false, error: invalid([{ path: 'basis', message: text.issues.basisFromFuture(clock) }]) }
            }
            prepared = await def.prepare(view, args, {
              principal: principalOf(session.actor),
              by: v.meta.actor,
              handle: early.value,
              dryRun: v.meta.dryRun,
              services: deps.services.project,
            })
          }
          // Opened again after any await, so a grant revoked while preparing still stops the write.
          const h = def.prepare ? deps.gate.open(session, projectId, need) : early
          if (!h.ok) return h
          const write = (point?: RestorePointId | null) =>
            commit(h.value, v.meta, basis, (tx) => {
              for (const rely of relied) rely(tx)
              return def.run(tx, args, prepared, point)
            })
          const guarded = !v.meta.dryRun && def.restorePointBefore?.(h.value.view(), args, prepared)
          const { value, receipt } = guarded
            ? deps.services.project.restorePoints.around(h.value, v.meta, guarded, write)
            : write()
          if (receipt) {
            if (!receipt.dryRun) def.landed?.(prepared)
            deps.services.project.lifecycle.keepEditedDraft(session, projectId, v.meta)
            closeGone(projectId, v.meta)
          }
          return receipt ? { ok: true, value, change: receipt } : { ok: true, value }
        }
        case 'platform': {
          const h = deps.gate.open(session, projectId, { mode: def.mode, role: def.role })
          if (!h.ok) return h
          const v = check()
          if (v.error) return { ok: false, error: v.error }
          const ctx = { handle: h.value, view: h.value.view(), meta: v.meta, services: deps.services.project, from }
          const value = await def.run(ctx, { ...v.input, projectId })
          if (def.mutates) closeGone(projectId, v.meta)
          const now = still()
          return now.ok ? { ok: true, value } : now
        }
      }
    } catch (e) {
      if (def.scope === 'project' && deletedMeanwhile(raw)) {
        signed(undefined)
        return { ok: false, error: notFound }
      }
      const now = still()
      if (!now.ok) return now
      if (e instanceof Abort) return { ok: false, error: e.error }
      log(`invoke ${def.name}: unexpected error`, e)
      return { ok: false, error: internalError }
    }
  }

  /** Whom the write counted for is said here, the one place every surface goes through. */
  return async (def, session, raw, from = null, followUp = false) => {
    let as: ActingAs | undefined
    const outcome = await answer(def, session, raw, from, followUp, (signed) => {
      as = signed
    })
    return as ? { ...outcome, as } : outcome
  }
}

export type VisitorInvoke = (name: string, visitor: Visitor, raw: unknown) => Promise<Outcome<unknown>>

/** Everyone without an account takes turns as one, so what no one may hold all of is never all theirs. */
export const visitors = 'visitors'

/**
 * The same for someone without an account. `reads` is all there is for them, a list for each kind of link:
 * a name that is not in it does not exist, and nothing here can write.
 */
export function createVisitorInvoke(deps: {
  gate: Gate
  reads: Readonly<Record<Visitor['kind'], ReadonlyMap<string, VisitorRead>>>
  log?: (message: string, error: unknown) => void
}): VisitorInvoke {
  const log = deps.log ?? ((message, error) => console.error(message, error))
  return async (name, visitor, raw) => {
    try {
      const read = deps.reads[visitor.kind].get(name)
      const open = read && deps.gate.visit(visitor)
      if (!read || !open) return { ok: false, error: notFound }
      const parsed = split(read, raw, [])
      const issues = parsed.record ? parsed.issues : notAnObject()
      if (issues.length || !parsed.input) return { ok: false, error: invalid(issues, exampleOf(read)) }
      if (parsed.input.projectId !== visitor.project) return { ok: false, error: notFound }
      const input = { ...parsed.input, projectId: visitor.project }
      const ctx = { project: open.project, role: 'view', payer: visitors, shows: open.shows } as const
      return { ok: true, value: await read.run(open.view, input, ctx) }
    } catch (e) {
      if (e instanceof Abort) return { ok: false, error: e.error }
      log(`visit ${name}: unexpected error`, e)
      return { ok: false, error: internalError }
    }
  }
}
