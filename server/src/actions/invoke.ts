import { commit } from '../changes/committer'
import { atLeast, ceilingOf } from '../core/access'
import { assertSession, type Session } from '../core/actor'
import { Abort, internalError, invalid, notFound, type Outcome } from '../core/errors'
import { BasisSchema, explainIssues, ProjectIdSchema, writeMetaShape, z } from '../core/schema'
import { text } from '../core/text'
import type { Gate } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import { type ActionDef, mutates } from './define'
import { type createServices, writeMetaFor } from './services'

type Services = ReturnType<typeof createServices>

const metaKeys = Object.keys(writeMetaShape)
const metaSchema = z.strictObject(writeMetaShape)
const projectKeys = z.object({ projectId: ProjectIdSchema })
/** defineAction's types already require basis in every write schema; this states it at runtime too. */
const writeKeys = z.object({ basis: BasisSchema })
const wireSchemas = new WeakMap<ActionDef, z.ZodObject>()

/** The input as it arrives on the wire: the action's own fields plus reason, task_id, model, dry_run for writes. */
export function wireSchema(def: ActionDef): z.ZodObject {
  let s = wireSchemas.get(def)
  if (!s) {
    s = (mutates(def) ? def.input.extend(writeMetaShape) : def.input).strict()
    wireSchemas.set(def, s)
  }
  return s
}

/**
 * Whether a session may see this action at all. Hidden actions answer not_found and are left out of
 * tool lists: human-only actions, account actions the actor does not qualify for, and project actions
 * needing a role above the actor's ceiling (an agent never holds owner, so it never sees retire).
 */
export function availableTo(def: ActionDef, session: Session): boolean {
  if (def.humanOnly && session.actor.kind !== 'human') return false
  if (def.scope === 'project' && !atLeast(ceilingOf(session.actor), def.role)) return false
  if (def.scope === 'account' && def.availableTo && !def.availableTo(session.actor)) return false
  return true
}

export type Invoke = (def: ActionDef, session: Session, raw: unknown) => Promise<Outcome<unknown>>

function split(def: ActionDef, raw: unknown) {
  const record =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  if (!record) return { error: invalid([{ path: '(root)', message: text.issues.expected('object') }], def.example) }
  const own: Record<string, unknown> = {}
  const meta: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(record)) (metaKeys.includes(k) && mutates(def) ? meta : own)[k] = v
  const input = def.input.strict().safeParse(own)
  const wire = metaSchema.safeParse(meta)
  if (!input.success || !wire.success) {
    const issues = [...(input.success ? [] : input.error.issues), ...(wire.success ? [] : wire.error.issues)]
    return { error: invalid(explainIssues(issues), def.example) }
  }
  return { input: input.data, wire: wire.data }
}

/**
 * The one pipeline every surface calls: HTTP, MCP, tests, and later the SDK and cron. Validation
 * happens once here; authorization is Gate.open; writes go through the committer. An unexpected
 * exception is logged in full and answered with a generic `internal` error, the same on every
 * surface, so paths, SQL and stack traces never reach the caller.
 */
export function createInvoke(deps: {
  aina: AinaDb
  gate: Gate
  services: Services
  log?: (message: string, error: unknown) => void
}): Invoke {
  const log = deps.log ?? ((message, error) => console.error(message, error))
  return async (def, session, raw) => {
    try {
      assertSession(session)
      if (!availableTo(def, session)) return { ok: false, error: notFound }
      const parsed = split(def, raw)
      if (parsed.error) return { ok: false, error: parsed.error }
      const { input, wire } = parsed
      if (mutates(def) && session.actor.kind !== 'human' && !wire.reason) {
        return { ok: false, error: invalid([{ path: 'reason', message: text.errors.reasonRequired }], def.example) }
      }
      if (wire.dry_run && !(def.scope === 'project' && def.effect === 'write')) {
        return { ok: false, error: invalid([{ path: 'dry_run', message: text.errors.dryRunUnsupported }]) }
      }
      const meta = writeMetaFor(deps.aina, session, def.name, wire)

      if (def.scope === 'account') {
        return { ok: true, value: await def.run({ session, meta, services: deps.services.account }, input) }
      }

      const { projectId } = projectKeys.parse(input)
      const scoped = { ...input, projectId }
      switch (def.effect) {
        case 'read': {
          const h = deps.gate.open(session, projectId, { mode: 'read', role: def.role })
          if (!h.ok) return h
          return { ok: true, value: def.run(h.value.view(), scoped, { project: h.value.project, role: h.value.role }) }
        }
        case 'write': {
          const h = deps.gate.open(session, projectId, { mode: 'write', role: def.role })
          if (!h.ok) return h
          const { basis } = writeKeys.parse(input)
          const { value, receipt } = commit(h.value, meta, basis, (tx) => def.run(tx, { ...scoped, basis }))
          if (receipt) deps.services.project.lifecycle.keepEditedDraft(session, projectId, meta)
          return receipt ? { ok: true, value, change: receipt } : { ok: true, value }
        }
        case 'platform': {
          const h = deps.gate.open(session, projectId, { mode: def.mode, role: def.role })
          if (!h.ok) return h
          const ctx = { handle: h.value, view: h.value.view(), meta, services: deps.services.project }
          return { ok: true, value: await def.run(ctx, scoped) }
        }
      }
    } catch (e) {
      if (e instanceof Abort) return { ok: false, error: e.error }
      log(`invoke ${def.name}: unexpected error`, e)
      return { ok: false, error: internalError }
    }
  }
}
