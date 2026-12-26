/**
 * Schedules and webhooks: when they run, what they send, and what came of it. Everything that has to
 * survive a stop is in aina.db (store/automation.ts), and each step that depends on another is in one
 * transaction with it, so a stop at any point leaves something the next `tick` finishes.
 *
 * Time comes from `now` and moves by `tick`, which main.ts calls every second and tests call themselves.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { WriteMeta } from '../changes/committer'
import type { AtLeast } from '../core/access'
import { principalOf, type Session, shownAgent } from '../core/actor'
import type {
  By,
  CallAction,
  CallMethod,
  RunProblem,
  RunSource,
  SendProblem,
  Standing,
  TriggerAction,
} from '../core/automation'
import type { ChangeDetail } from '../core/change'
import { nextTime, nextTimes, readCron } from '../core/cron'
import { fail } from '../core/errors'
import { isHeaderName, reservedHeader } from '../core/headers'
import { type NodeId, newId, type ProjectId, type RunId, type SecretId, type TriggerId, type UserId } from '../core/ids'
import type { Tell } from '../core/push'
import { readDestination, siteCovers, siteOf, type Target } from '../core/reach'
import { isTimeZone, TriggerIdSchema } from '../core/schema'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { Hook, Run, Trigger } from '../store/automation'
import { failpoint } from '../store/failpoint'
import type { ProjectStores } from '../store/project-store'
import type { KeyRow } from '../store/secrets'
import type { Vault } from '../store/vault'
import { type AppRunDeps, type Came, createAppRuns } from './automation-apps'
import { type Outbound, readTarget, type Sent } from './outbound'
import { checkHeaders, type Secrets, withType } from './secrets'
import { eventRecord } from './services'
import { createWindow } from './window'

const minute = 60_000
const day = 24 * 60 * minute

export const automationPolicy = {
  maxTriggers: 50,
  defaultTimezone: 'Asia/Taipei',
  /** How long after one try the next begins. One more try than there are waits. */
  retryAfterMs: [10_000, minute, 5 * minute],
  /** Of each kind by itself: an app may take minutes, and calls must not wait for that. */
  sending: 8,
  sendingPerProject: 4,
  /** Later than this, a scheduled run is one that was missed. */
  lateMs: 2 * minute,
  runsKept: 100,
  runsKeptMs: 30 * day,
  contentKeptBytes: 20 * 1024 * 1024,
  /** Longer than services go on sending an event again. */
  eventsKeptMs: 7 * day,
  sweepEveryMs: 10 * minute,
  hookBytes: 256 * 1024,
  hooksPerMinute: 60,
  hooksWaiting: 100,
  byHand: { max: 20, ms: 10 * minute },
  /** Of an answer, in characters. */
  answerKept: 4_000,
} as const

export type SaveTrigger = {
  readonly triggerId?: TriggerId | undefined
  readonly name: string
  readonly source:
    | { readonly kind: 'cron'; readonly cron: string; readonly timezone?: string | undefined }
    | { readonly kind: 'webhook' }
  readonly action:
    | {
        readonly kind: 'call'
        readonly method: CallMethod
        readonly url: string
        readonly headers?: Readonly<Record<string, string>> | undefined
        readonly body?: string | undefined
        readonly forward?: boolean | undefined
        readonly secretId?: SecretId | undefined
      }
    | { readonly kind: 'app'; readonly nodeId: NodeId; readonly hook?: string | undefined }
}

/** What a webhook's sender is told. */
export type HookAnswer = { readonly status: 200 | 401 | 404 | 410 | 429 | 503; readonly duplicate?: boolean }

/** Trying again would end the same way until somebody changes something. */
const lasting: ReadonlySet<SendProblem> = new Set([
  ...(['bad_url', 'address_never', 'aina_unknown', 'address_not_opened', 'address_unknown', 'certificate'] as const),
  ...(['redirect_refused', 'too_many_redirects', 'needs_https'] as const),
])
const harmlessTwice: ReadonlySet<CallMethod> = new Set(['GET', 'HEAD', 'PUT', 'DELETE'])

/** The names services give an event under, the more common first. */
const eventHeaders = ['x-github-delivery', 'webhook-id', 'x-event-id', 'idempotency-key']

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b)

/** Hex or base64, with or without `sha256=` in front. */
function signedBy(key: string, body: Uint8Array, given: string | null): boolean {
  const written = given?.trim().replace(/^sha256=/i, '') ?? ''
  const signature = Buffer.from(written, /^[0-9a-f]{64}$/i.test(written) ? 'hex' : 'base64')
  return same(signature, createHmac('sha256', key).update(body).digest())
}

function readText(bytes: Uint8Array): string | null {
  try {
    const read = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return read.includes('\0') ? null : read
  } catch {
    return null
  }
}

const hookPlace = (id: TriggerId) => `hook:${id}`
const signPlace = (id: TriggerId) => `hook-signature:${id}`

export function createAutomation(deps: {
  /** Told of what a person may want to hear of while away (core/push.ts). */
  tell: Tell
  aina: AinaDb
  stores: ProjectStores
  gate: Gate
  vault: Vault
  secrets: Secrets
  outbound: Outbound
  apps: AppRunDeps
  siteUrl: () => string
  now: () => Date
  log: (message: string, error: unknown) => void
}) {
  const { aina, gate, vault, secrets } = deps
  const store = aina.automation
  const apps = createAppRuns(deps.apps, automationPolicy.answerKept)
  const isoNow = () => deps.now().toISOString()
  const arrivals = createWindow(automationPolicy.hooksPerMinute, minute)
  const byHand = createWindow(automationPolicy.byHand.max, automationPolicy.byHand.ms)
  const sending = new Map<
    RunId,
    { readonly project: ProjectId; readonly kind: string; readonly stop: AbortController; readonly done: Promise<void> }
  >()
  /** No more is begun. What is out may still end. */
  let stopping = false
  /** The databases are gone. */
  let closed = false
  let swept = Number.NEGATIVE_INFINITY

  /** Of several agents behind one connection, the one that said it was it. */
  const byOf = ({ actor }: Session, said: WriteMeta['actor']): By => {
    const userId = principalOf(actor)
    if (actor.kind === 'agent') {
      const name = said.kind === 'agent' ? shownAgent(said).name : (aina.agent(actor.agentId)?.name ?? '')
      return { kind: 'agent', agentId: actor.agentId, name, owner: userId }
    }
    return { kind: 'person', userId, name: aina.user(userId)?.name ?? '' }
  }
  const secretOf = (t: Trigger, id: SecretId) =>
    aina.secrets.keys({ project: t.projectId }).find((s) => s.id === id) ?? null
  const mayName = (h: Handle, key: KeyRow) => key.agents || h.session.actor.kind === 'human'
  const approved = (project: ProjectId, target: Target) => store.sites(project).some((s) => siteCovers(s, target))
  const targetOf = (url: string) => readTarget(url)?.target ?? null

  /** The site its owner has yet to let this project send to, or null. */
  function siteWanted(t: Trigger): string | null {
    if (t.action.kind !== 'call') return null
    const target = targetOf(t.action.url)
    const secret = t.action.secretId && secretOf(t, t.action.secretId)
    if (!target || approved(t.projectId, target) || (secret && secrets.covers(secret)(target))) return null
    return siteOf(target)
  }

  function askOwner(owner: UserId, { id: triggerId, projectId }: Trigger, site: string) {
    deps.tell({
      ...{ what: 'site_asked', userId: owner, projectId, triggerId, id: `${triggerId} ${site}` },
      holds() {
        const now = store.trigger(triggerId)
        return now !== null && siteWanted(now) === site && aina.project(projectId)?.owner === owner
      },
    })
  }

  /**
   * It failed and will not be tried again. Told until it is known to have reached them, and then not again
   * until it has worked once or a person changed it.
   */
  function gaveUp({ id: triggerId, projectId, principal }: Trigger) {
    store.markFailing(triggerId)
    if (store.failing(triggerId) === 'told') return
    deps.tell({
      ...{ what: 'automation_failed', userId: principal, projectId, triggerId, id: triggerId },
      holds() {
        const now = store.trigger(triggerId)
        // Whoever stopped it since knows.
        return now?.principal === principal && wantedNow(now) === null && store.failing(triggerId) !== null
      },
      arrived: () => store.failingTold(triggerId),
    })
  }

  function actionStanding(t: Trigger): Standing | null {
    const { action } = t
    if (action.kind === 'app') return apps.standing(t, action.nodeId)
    if (action.secretId) {
      const secret = secretOf(t, action.secretId)
      const target = targetOf(action.url)
      if (!secret) return 'secret_gone'
      if (!secrets.forSending(secret)) return 'secret_unreadable'
      if (!target || !secrets.covers(secret)(target)) return 'secret_site'
    }
    return siteWanted(t) ? 'needs_site' : null
  }

  /** Whether anybody still wants it to run, whatever it does. */
  function wantedNow(t: Trigger): Standing | null {
    if (t.paused) return 'paused'
    if (store.projectPaused(t.projectId)) return 'project_paused'
    return gate.holds({ kind: 'human', userId: t.principal }, t.projectId, 'develop') ? null : 'person_gone'
  }

  /** The first thing that keeps a trigger from running now. */
  function standing(t: Trigger): Standing | null {
    const unwanted = wantedNow(t)
    if (unwanted) return unwanted
    if (t.on.source === 'webhook') {
      const { signing } = t.on.hook
      if (signing && vault.open(signPlace(t.id), signing.sealed) === null) return 'signature_unreadable'
    }
    return actionStanding(t)
  }

  const nextOf = (t: Pick<Trigger, 'on'>, after = deps.now()): string | null =>
    t.on.source === 'cron' ? (nextTime(t.on.cron, t.on.timezone, after)?.toISOString() ?? null) : null

  const appsOf = ({ action }: Trigger): readonly NodeId[] => (action.kind === 'app' ? [action.nodeId] : [])

  // ── Runs ─────────────────────────────────────────────────────────────────────────────────────────

  /** Moves a schedule on and makes its run in one step, however many times were missed. */
  function schedule(t: Trigger) {
    const at = deps.now()
    aina.transaction(() => {
      store.setNext(t.id, nextOf(t, at))
      const run = { id: newId.run(), triggerId: t.id, projectId: t.projectId, apps: appsOf(t), scheduledFor: t.nextAt }
      const why: RunProblem | null = store.openRuns(t.id) ? 'still_running' : standing(t)
      if (why) return store.addSkipped(run, why, at.toISOString())
      const late = t.nextAt !== null && at.getTime() - Date.parse(t.nextAt) > automationPolicy.lateMs
      const nothing = { by: t.savedBy, eventId: null, content: null, contentType: null }
      store.addRun({ ...run, ...nothing, source: 'cron', late, at: at.toISOString() })
      failpoint('schedule.before_commit')
    })
    store.pruneRuns(t.id, automationPolicy.runsKept)
  }

  function start() {
    if (stopping) return
    const busy = (of: { kind: string; projectId?: ProjectId }) =>
      [...sending.values()].filter((s) => s.kind === of.kind && (!of.projectId || s.project === of.projectId)).length
    const ready = store.ready(isoNow())
    for (;;) {
      const free = ready
        .filter((r) => busy({ kind: r.kind }) < automationPolicy.sending)
        .map((r) => ({ r, its: busy(r) }))
        .filter(({ its }) => its < automationPolicy.sendingPerProject)
      // The project with the least going on comes first, so that no two of them can keep every place.
      const next = free.reduce<(typeof free)[number] | null>((a, b) => (a && a.its <= b.its ? a : b), null)
      if (!next) return
      const { id, projectId, kind } = next.r
      ready.splice(ready.indexOf(next.r), 1)
      if (!store.begin(id)) continue
      const stop = new AbortController()
      const done = attempt(id, stop.signal)
        .finally(() => sending.delete(id))
        .then(start)
        .catch((e) => deps.log(`automation run ${id}`, e))
      sending.set(id, { project: projectId, kind, stop, done })
    }
  }

  /** After the answer, which must not wait for whatever this sets off. The next `tick` does it if this cannot. */
  const startSoon = () =>
    setTimeout(() => {
      try {
        start()
      } catch (e) {
        deps.log('automation', e)
      }
    }, 0)

  const failed = (problem: RunProblem) => ({ state: 'failed', problem, status: null, response: null }) as const

  async function attempt(id: RunId, stop: AbortSignal) {
    const run = store.run(id)
    const t = run && store.trigger(run.triggerId)
    if (!run || !t) return
    const why = standing(t)
    if (why) {
      store.end(id, { ...failed(why), at: isoNow() })
      // Stopped by a person, or nobody's any more: that is no failure of it.
      if (wantedNow(t) === null) gaveUp(t)
      return
    }
    // It may do something else by now than when this came.
    if (appsOf(t).some((app) => !run.apps.includes(app))) store.setApps(run, [...run.apps, ...appsOf(t)])
    failpoint('run.begun')
    const content = run.hasContent ? store.content(run.id) : null
    const stands = () => {
      const now = stop.aborted || closed ? null : store.trigger(t.id)
      return now !== null && wantedNow(now) === null
    }
    const came =
      t.action.kind === 'app'
        ? await apps.run(t, run, { content, stop, stands })
        : cameOf(t.action, await deliver(t, t.action, run, content, stop))
    failpoint('run.answered')
    if (!closed) settle(run, came)
  }

  function cameOf(action: CallAction, sent: Sent): Came {
    const status = sent.ok ? sent.status : null
    const response = sent.ok ? (sent.text?.slice(0, automationPolicy.answerKept) ?? null) : null
    const good = status !== null && status >= 200 && status < 300
    const problem: RunProblem | null = good ? null : sent.ok ? 'refused' : sent.problem
    return { problem, status, response, again: !good && worthAgain(action, sent) }
  }

  function settle(run: Run, { problem, status, response, ...came }: Came) {
    const at = deps.now()
    if (problem === null) {
      store.end(run.id, { state: 'done', problem, status, response, at: at.toISOString() })
      store.clearFailing(run.triggerId)
    } else {
      // As it stands now: it may have been changed or paused while this was out.
      const t = store.trigger(run.triggerId)
      const wait = automationPolicy.retryAfterMs[run.attempts - 1]
      if (came.again && t !== null && wait !== undefined && standing(t) === null) {
        store.again(run.id, new Date(at.getTime() + wait).toISOString(), { problem, status, response })
      } else {
        store.end(run.id, { state: 'failed', problem, status, response, at: at.toISOString() })
        if (t !== null && wantedNow(t) === null) gaveUp(t)
      }
    }
    store.pruneRuns(run.triggerId, automationPolicy.runsKept)
    if (run.hasContent) store.pruneContent(run.projectId, automationPolicy.contentKeptBytes)
  }

  function worthAgain(action: CallAction, sent: Sent): boolean {
    if (!sent.ok && lasting.has(sent.problem)) return false
    const { status } = sent.ok ? sent : { status: null }
    if (status === 429 || status === 503) return true
    if (!harmlessTwice.has(action.method)) return !sent.ok && !sent.reached
    return status === null || status >= 500 || status === 408
  }

  /** What a stop left half sent either goes again or, where twice could do harm, ends as not known. */
  function recover() {
    for (const run of store.sending()) {
      if (sending.has(run.id)) continue
      const t = store.trigger(run.triggerId)
      const wait = automationPolicy.retryAfterMs[run.attempts - 1]
      const twice = t?.action.kind === 'call' && harmlessTwice.has(t.action.method)
      const problem = t?.action.kind === 'app' ? 'app_interrupted' : 'interrupted'
      const result = { problem, status: null, response: null } as const
      if (twice && wait !== undefined && !t.paused) store.again(run.id, isoNow(), result)
      else {
        store.end(run.id, { ...result, state: 'failed', at: isoNow() })
        if (t && wantedNow(t) === null) gaveUp(t)
      }
    }
  }

  async function deliver(
    t: Trigger,
    action: CallAction,
    run: Run,
    content: Uint8Array | null,
    stop: AbortSignal,
  ): Promise<Sent> {
    const secret = action.secretId ? secretOf(t, action.secretId) : null
    const ready = secret ? secrets.forSending(secret) : null
    const plain = action.method === 'GET' || action.method === 'HEAD'
    const body = plain ? null : action.forward ? content : action.body === null ? null : Buffer.from(action.body)
    const headers =
      action.forward && run.contentType
        ? { ...action.headers, 'content-type': run.contentType }
        : withType(action.headers, plain || action.forward ? null : action.body)
    const sent = await deps.outbound.send({
      secret: ready?.secret ?? null,
      mask: ready?.mask ?? null,
      method: action.method,
      url: action.url,
      headers: { 'idempotency-key': run.id, ...headers },
      body,
      mayGo: (target) => approved(t.projectId, target) || (ready?.secret?.covers(target) ?? false),
      follow: true,
      stop,
    })
    if (secret) secrets.noteSent(secret, { kind: 'trigger', name: t.name }, action, [], sent)
    return sent
  }

  // ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

  const hook = {
    /**
     * Whether an address leads anywhere, asked before anything of the request is read. A wrong secret and
     * no such trigger answer alike.
     */
    open(rawId: string, secret: string): { readonly trigger: Trigger; readonly hook: Hook } | HookAnswer {
      const id = TriggerIdSchema.safeParse(rawId)
      const t = id.success ? store.trigger(id.data) : null
      const own = t?.on.source === 'webhook' ? t.on.hook : null
      if (!t || !own || !same(Buffer.from(sha256(secret)), Buffer.from(own.hash))) return { status: 404 }
      const project = aina.project(t.projectId)
      return !project || project.lifecycle === 'retired' ? { status: 410 } : { trigger: t, hook: own }
    },

    /** Stored before it is answered: a sender told 200 never has to send it again. */
    receive(rawId: string, secret: string, headers: Headers, body: Uint8Array): HookAnswer {
      // Asked again, since the body took its time to arrive.
      const open = hook.open(rawId, secret)
      if ('status' in open) return open
      const { trigger: t } = open
      const { signing } = open.hook
      const key = signing && vault.open(signPlace(t.id), signing.sealed)
      if (signing && key === null) return { status: 503 }
      if (signing && key && !signedBy(key, body, headers.get(signing.header))) return { status: 401 }
      const eventId = eventHeaders.map((h) => headers.get(h)?.trim()).find((v) => v && v.length <= 200) ?? null
      if (eventId && store.hasEvent(t.id, eventId)) return { status: 200, duplicate: true }
      if (standing(t) !== null) return { status: 503 }
      const at = deps.now()
      if (store.openRuns(t.id) >= automationPolicy.hooksWaiting || !arrivals.take(t.id, at.getTime())) {
        return { status: 429 }
      }
      const iso = at.toISOString()
      aina.transaction(() => {
        if (eventId) store.addEvent(t.id, eventId, iso)
        store.addRun({
          ...{ id: newId.run(), triggerId: t.id, projectId: t.projectId, source: 'webhook' },
          ...{ by: t.savedBy, apps: appsOf(t) },
          ...{ scheduledFor: null, late: false, eventId, at: iso },
          content: body.length ? body : null,
          contentType: headers.get('content-type')?.slice(0, 200) ?? null,
        })
      })
      failpoint('hook.stored')
      startSoon()
      return { status: 200 }
    },
  }

  // ── What people and agents do ────────────────────────────────────────────────────────────────────

  const logged = <T>(project: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T => {
    const value = aina.withEvent(project, eventRecord(meta, 0, detail), fn)
    deps.stores.drainEvents(project)
    return value
  }
  /** Of an app an agent cannot see, it is not told that anything runs it. People are, so that they can end it. */
  const mayKnow = (h: Handle, apps: readonly NodeId[]): boolean =>
    h.session.actor.kind === 'human' || apps.every((app) => h.view().findNode(app) !== null)
  const shownTo = (h: Handle, t: Trigger): boolean => mayKnow(h, appsOf(t))
  /** Newest first. What it did for an app the reader cannot see is left out, whatever it does now. */
  const runsFor = (h: Handle, t: Trigger, limit: number, before: RunId | null = null) =>
    h.session.actor.kind === 'human'
      ? store.runsOf(t.id, limit, before)
      : store
          .runsOf(t.id, -1, before)
          .filter((r) => mayKnow(h, r.apps))
          .slice(0, limit)
  const triggerIn = (h: Handle, id: TriggerId): Trigger => {
    const t = store.trigger(id)
    return t && t.projectId === h.project.id && shownTo(h, t) ? t : fail.notFound()
  }
  const hookUrl = (t: Trigger): string | null => {
    const secret = t.on.source === 'webhook' ? vault.open(hookPlace(t.id), t.on.hook.sealed) : null
    return secret === null ? null : `${deps.siteUrl()}/hooks/${t.id}/${secret}`
  }

  /** `owner`: whose agent it is. */
  const shapeBy = (by: By) => ({
    ...{ kind: by.kind, name: by.name },
    owner: by.kind === 'agent' ? { id: by.owner, name: aina.user(by.owner)?.name ?? '' } : null,
  })
  const shapeRun = (r: Run) => ({
    /** `by`: who ran it by hand, or who had set up what ran by itself. */
    ...{ id: r.id, source: r.source, by: r.by && shapeBy(r.by), state: r.state, scheduledFor: r.scheduledFor },
    ...{ late: r.late, times: r.times, attempts: r.attempts, nextAt: r.nextAt, status: r.status },
    ...{ createdAt: r.createdAt, endedAt: r.endedAt, hasContent: r.hasContent },
    problem: r.problem && { code: r.problem, message: text.automation.problems[r.problem] },
  })

  function shapeAction(h: Handle, t: Trigger) {
    const { action } = t
    if (action.kind === 'app') return { ...action, title: h.view().findNode(action.nodeId)?.title ?? null }
    const secret = action.secretId && secretOf(t, action.secretId)
    // One that agents may not use does not exist to them.
    const shown = secret && mayName(h, secret) ? secret : null
    return { ...action, secretId: shown || !secret ? action.secretId : null, secretName: shown?.name ?? null }
  }

  /** With the reason why no app runs here at all, where that is all that keeps one from running. */
  async function withApps<T extends Shape>(shapes: readonly T[]): Promise<T[]> {
    const why = shapes.some((s) => s.action.kind === 'app' && !s.standing) ? await apps.problem() : null
    return shapes.map((s) =>
      why === null || s.standing || s.action.kind !== 'app'
        ? s
        : { ...s, standing: { code: 'app_unavailable' as const, message: why } },
    )
  }

  type Shape = ReturnType<typeof shape>
  function shape(h: Handle, t: Trigger) {
    const why = standing(t)
    const [last] = runsFor(h, t, 1)
    return {
      id: t.id,
      name: t.name,
      source:
        t.on.source === 'cron'
          ? {
              kind: 'cron' as const,
              cron: t.on.cron,
              timezone: t.on.timezone,
              next: nextTimes(t.on.cron, t.on.timezone, deps.now(), 3).map((d) => d.toISOString()),
            }
          : { kind: 'webhook' as const, signature: t.on.hook.signing?.header ?? null },
      action: shapeAction(h, t),
      paused: t.paused,
      siteWanted: siteWanted(t),
      standing: why && { code: why, message: text.automation.problems[why] },
      savedBy: shapeBy(t.savedBy),
      /** Whose permissions it has. */
      runsAs: aina.user(t.principal)?.name ?? '',
      lastRun: last ? shapeRun(last) : null,
    }
  }

  /** What this input asks for, checked, in the form that is stored. */
  function readAction(h: Handle, input: SaveTrigger, before: Trigger | null): TriggerAction {
    const wrong = (path: string, message: string) => fail.invalid([{ path: `action.${path}`, message }])
    const { problems } = text.automation.input
    const a = input.action
    if (a.kind === 'app') {
      const node = h.view().findNode(a.nodeId) ?? fail.notFound()
      if (node.kind !== 'app') return wrong('nodeId', text.apps.issues.notAnApp)
      const hooked = input.source.kind === 'webhook'
      if (hooked !== (a.hook !== undefined)) return wrong('hook', hooked ? problems.hook : problems.noHook)
      return { kind: 'app', nodeId: a.nodeId, hook: a.hook ?? null }
    }
    const target = targetOf(a.url)
    if (!target) return wrong('url', problems.url)
    if (deps.outbound.neverTo(target)) return wrong('url', text.automation.problems.address_never)
    const secretId = a.secretId ?? null
    const keys = aina.secrets.keys({ project: h.project.id })
    const secret = secretId && keys.find((s) => s.id === secretId && mayName(h, s))
    if (secretId && !secret) return wrong('secretId', problems.secret)
    if (secret && !secrets.covers(secret)(target)) {
      return wrong('url', text.secrets.problems.notThere(target.host, secret.sites))
    }
    const had =
      before?.action.kind === 'call' && before.action.secretId ? secretOf(before, before.action.secretId) : null
    // It was not told that there is one, so what it saves would take it away without a word.
    if (had && !mayName(h, had)) fail.notAllowed(problems.ownersKey)
    const headers = a.headers ?? {}
    checkHeaders(headers, 'action.headers', secret ? secret.header : null)
    const forward = a.forward ?? false
    if (forward && input.source.kind !== 'webhook') return wrong('forward', problems.forward)
    return { kind: 'call', method: a.method, url: a.url, headers, body: a.body || null, forward, secretId }
  }

  function readSource(id: TriggerId, before: Trigger | null, input: SaveTrigger['source']): Trigger['on'] {
    if (input.kind === 'webhook')
      return before?.on.source === 'webhook' ? before.on : { source: 'webhook', hook: newHook(id) }
    const { problems } = text.automation.input
    const timezone = input.timezone ?? automationPolicy.defaultTimezone
    if (!isTimeZone(timezone)) return fail.invalid([{ path: 'source.timezone', message: problems.timezone }])
    const cron = readCron(input.cron, timezone)
    return cron ? { source: 'cron', cron, timezone } : fail.invalid([{ path: 'source.cron', message: problems.cron }])
  }
  function newHook(id: TriggerId): Hook {
    const secret = randomBytes(32).toString('base64url')
    return { hash: sha256(secret), sealed: vault.seal(hookPlace(id), secret), signing: null }
  }

  type Developing<M extends 'read' | 'write' = 'write'> = Handle<M, AtLeast<'develop'>>
  const detailOf = (t: Trigger, did: 'created' | 'changed' | 'deleted' | 'paused' | 'resumed' | 'address') =>
    ({ change: 'trigger', name: t.name, did, ...(t.action.kind === 'app' && { app: t.action.nodeId }) }) as const

  const project = {
    async list(h: Handle) {
      const human = h.session.actor.kind === 'human'
      const shown = store.triggersOf(h.project.id).filter((t) => shownTo(h, t))
      const now = {
        paused: store.projectPaused(h.project.id),
        manages: human && h.role === 'owner',
        sites: store.sites(h.project.id),
        triggers: shown.map((t) => shape(h, t)),
      }
      return { ...now, triggers: await withApps(now.triggers) }
    },

    /**
     * For a person's page of notifications (docs/decisions/76): what of the project's automations waits for its
     * owner, and which failed since they last worked. Like the push notification, a failure of one that nobody
     * wants to run now is not told of.
     */
    attention(h: Handle) {
      if (h.session.actor.kind !== 'human') return fail.notFound()
      const triggers = store.triggersOf(h.project.id).filter((t) => shownTo(h, t))
      const manages = h.role === 'owner'
      const wanted = new Map(manages ? triggers.map((t) => [t.id, siteWanted(t)]) : [])
      const failures = store.failures(h.project.id).flatMap((f) => {
        const t = triggers.find((x) => x.id === f.triggerId)
        // One that waits for its owner to allow the site is told to them as that.
        if (!t || wantedNow(t) !== null || (f.problem === 'needs_site' && wanted.get(t.id))) return []
        const said = f.problem ? text.automation.problems[f.problem] : ''
        return [{ triggerId: t.id, name: t.name, count: f.count, lastAt: f.lastAt, said }]
      })
      const bySite = new Map<string, string[]>()
      for (const t of triggers) {
        const site = wanted.get(t.id)
        if (site) bySite.set(site, [...(bySite.get(site) ?? []), t.name])
      }
      const stopped = manages
        ? triggers.flatMap((t) =>
            t.paused === 'archived' || t.paused === 'rewound' ? [{ id: t.id, name: t.name, paused: t.paused }] : [],
          )
        : []
      return { sites: [...bySite].map(([site, names]) => ({ site, names })), stopped, failures }
    },

    /** The next times of a schedule before it is saved. */
    preview(cron: string, timezone: string) {
      const read = isTimeZone(timezone) ? readCron(cron, timezone) : null
      return { next: read ? nextTimes(read, timezone, deps.now(), 3).map((d) => d.toISOString()) : null }
    },

    async save(h: Developing, meta: WriteMeta, input: SaveTrigger) {
      const { actor } = h.session
      const before = input.triggerId ? triggerIn(h, input.triggerId) : null
      if (!before && store.triggersOf(h.project.id).length >= automationPolicy.maxTriggers) {
        return fail.notAllowed(text.automation.input.problems.tooMany(automationPolicy.maxTriggers))
      }
      const id = before?.id ?? newId.trigger()
      const at = isoNow()
      const on = readSource(id, before, input.source)
      const action = readAction(h, input, before)
      const paused = before?.paused ?? null
      const t: Trigger = {
        id,
        projectId: h.project.id,
        name: input.name,
        on,
        action,
        paused,
        nextAt: paused ? null : nextOf({ on }),
        principal: principalOf(actor),
        savedBy: byOf(h.session, meta.actor),
        createdAt: before?.createdAt ?? at,
        updatedAt: at,
      }
      const asked = before && siteWanted(before)
      logged(h.project.id, meta, detailOf(t, before ? 'changed' : 'created'), () => store.saveTrigger(t))
      // The project's owner naming a site is the owner agreeing to it.
      const wanted = siteWanted(t)
      if (wanted && actor.kind === 'human' && h.role === 'owner') allow(h, meta, wanted, true, actor.userId)
      // Saved again with the same site it asks for nothing new.
      else if (wanted && wanted !== asked) askOwner(h.project.owner, t, wanted)
      // A person who changed it wants to hear of it again.
      if (actor.kind === 'human') store.clearFailing(t.id)
      const saved = { ...shape(h, t), url: hookUrl(t) }
      const [now = saved] = await withApps([saved])
      return now
    },

    remove(h: Developing, meta: WriteMeta, id: TriggerId) {
      const t = triggerIn(h, id)
      logged(h.project.id, meta, detailOf(t, 'deleted'), () => store.deleteTrigger(t.id))
      return {}
    },

    setPaused(h: Developing, meta: WriteMeta, ids: readonly TriggerId[], paused: boolean) {
      const { actor } = h.session
      const person = actor.kind === 'human'
      const chosen = [...new Set(ids)].map((id) => triggerIn(h, id)).filter((t) => (t.paused !== null) !== paused)
      if (!paused && !person && chosen.some((t) => t.paused !== 'agent'))
        fail.notAllowed(text.automation.onlyPeopleResume)
      for (const t of chosen) {
        const next: Trigger = paused
          ? { ...t, paused: person ? 'person' : 'agent', nextAt: null }
          : { ...t, paused: null, nextAt: nextOf(t), principal: principalOf(actor) }
        logged(h.project.id, meta, detailOf(t, paused ? 'paused' : 'resumed'), () => {
          store.saveTrigger(next)
          if (paused) store.cancelWaiting({ trigger: t.id }, isoNow())
          else if (person) store.clearFailing(t.id)
        })
      }
      return {}
    },

    pauseAll(h: Developing, meta: WriteMeta, paused: boolean) {
      const { actor } = h.session
      const userId = principalOf(actor)
      if (store.projectPaused(h.project.id) === paused) return {}
      logged(h.project.id, meta, { change: 'automation_paused', paused }, () => {
        store.setProjectPaused(h.project.id, paused, userId, isoNow())
        if (paused) store.cancelWaiting({ project: h.project.id }, isoNow())
        else if (actor.kind === 'human') for (const { id } of store.triggersOf(h.project.id)) store.clearFailing(id)
      })
      return {}
    },

    /** Now, or once more what an earlier run received. */
    run(h: Developing, meta: WriteMeta, input: { triggerId: TriggerId; runId?: RunId | undefined }) {
      const t = triggerIn(h, input.triggerId)
      const earlier = input.runId ? store.run(input.runId) : null
      if (input.runId && (earlier?.triggerId !== t.id || !mayKnow(h, earlier.apps))) return fail.notFound()
      const why = standing(t)
      if (why) return fail.notAllowed(text.automation.problems[why])
      const at = deps.now()
      if (!byHand.take(t.id, at.getTime())) return fail.notAllowed(text.automation.tooOften)
      const source: RunSource = earlier ? 'replay' : 'manual'
      const id = newId.run()
      store.addRun({
        ...{
          id,
          triggerId: t.id,
          projectId: t.projectId,
          source,
          by: byOf(h.session, meta.actor),
          apps: [...new Set([...(earlier?.apps ?? []), ...appsOf(t)])],
          at: at.toISOString(),
        },
        ...{ scheduledFor: null, late: false, eventId: earlier?.eventId ?? null },
        content: earlier ? store.content(earlier.id) : null,
        contentType: earlier?.contentType ?? null,
      })
      startSoon()
      return { runId: id }
    },

    runs(h: Handle, input: { triggerId: TriggerId; before?: RunId | undefined; limit?: number | undefined }) {
      const t = triggerIn(h, input.triggerId)
      const limit = input.limit ?? 20
      const rows = runsFor(h, t, limit + 1, input.before)
      return { runs: rows.slice(0, limit).map(shapeRun), more: rows.length > limit }
    },

    /** One run with what it received and what came back. */
    runDetail(h: Handle, id: RunId) {
      const run = store.run(id)
      if (!run || run.projectId !== h.project.id || !mayKnow(h, run.apps)) return fail.notFound()
      triggerIn(h, run.triggerId)
      const content = store.content(id)
      return {
        ...shapeRun(run),
        contentType: run.contentType,
        eventId: run.eventId,
        /** null when nothing came, when it is not text, or when it was let go to make room. */
        content: content && readText(content),
        response: run.response,
      }
    },

    setSite(h: Handle<'write', 'owner'>, meta: WriteMeta, input: { site: string; allowed: boolean }) {
      const site = readDestination(input.site)
      if (!site) return fail.invalid([{ path: 'site', message: text.secrets.problems.site(input.site) }])
      allow(h, meta, site, input.allowed, principalOf(h.session.actor))
      return {}
    },

    /** The address to give the other service. `renew` ends the old one at once. */
    address(h: Developing, meta: WriteMeta, id: TriggerId, renew: boolean) {
      const t = triggerIn(h, id)
      if (t.on.source !== 'webhook') return fail.notFound()
      if (!renew) return { url: hookUrl(t) }
      const fresh = newHook(t.id)
      const next: Trigger = { ...t, on: { source: 'webhook', hook: { ...fresh, signing: t.on.hook.signing } } }
      logged(h.project.id, meta, detailOf(t, 'address'), () => store.saveTrigger(next))
      return { url: hookUrl(next) }
    },

    /** Asks for a signature on every request, or no longer. The key is in this answer and never again. */
    setSignature(
      h: Developing,
      meta: WriteMeta,
      id: TriggerId,
      input: { header: string; key?: string | undefined } | null,
    ) {
      const t = triggerIn(h, id)
      if (t.on.source !== 'webhook') return fail.notFound()
      if (input && (!isHeaderName(input.header) || reservedHeader(input.header))) {
        return fail.invalid([{ path: 'signature.header', message: text.secrets.problems.header }])
      }
      const key = input && (input.key ?? randomBytes(24).toString('base64url'))
      const signing =
        input && key ? { header: input.header.toLowerCase(), sealed: vault.seal(signPlace(t.id), key) } : null
      const next: Trigger = { ...t, on: { source: 'webhook', hook: { ...t.on.hook, signing } } }
      logged(h.project.id, meta, detailOf(t, 'address'), () => store.saveTrigger(next))
      return { key }
    },
  }

  function allow(h: Handle, meta: WriteMeta, site: string, allowed: boolean, by: ReturnType<typeof principalOf>) {
    const id = h.project.id
    const detail = { change: 'automation_site', site, allowed } as const
    if (aina.withEventIf(id, eventRecord(meta, 0, detail), () => store.setSite(id, site, allowed, by, isoNow()))) {
      deps.stores.drainEvents(id)
    }
  }

  return {
    project,
    hook,
    /** Everything that is due, and everything that can be sent. */
    tick() {
      if (stopping) return
      recover()
      for (const t of store.due(isoNow())) {
        try {
          schedule(t)
        } catch (e) {
          // One that cannot be moved on is no reason for the others to wait.
          deps.log(`automation ${t.id}`, e)
        }
      }
      start()
      const at = deps.now().getTime()
      if (at - swept < automationPolicy.sweepEveryMs) return
      swept = at
      store.pruneOld(
        new Date(at - automationPolicy.runsKeptMs).toISOString(),
        new Date(at - automationPolicy.eventsKeptMs).toISOString(),
      )
    },
    /** Resolves once nothing is being sent. */
    idle,
    /** Begins nothing more, and waits for what is out. */
    stop() {
      stopping = true
      return idle()
    },
    /** What is still out by then is taken up by the first `tick` of the next start. */
    close() {
      stopping = true
      closed = true
    },

    /** With the change that archives the project, in its transaction: nothing of it runs or waits after that. */
    archived(id: ProjectId) {
      pauseEvery(id, 'archived')
    },
    /** Before a rewind. What comes back puts things as they were, for a rewind that did not happen. */
    rewinding(id: ProjectId): () => void {
      const before = store.triggersOf(id).filter((t) => t.paused === null)
      aina.transaction(() => pauseEvery(id, 'rewound'))
      return () =>
        aina.transaction(() => {
          for (const t of before) store.saveTrigger(t)
        })
    },
    /** After the project was deleted: its triggers and runs went with it, and what is being sent ends here. */
    async forget(id: ProjectId) {
      const out = [...sending.values()].filter((s) => s.project === id)
      for (const { stop } of out) stop.abort()
      await Promise.all(out.map((s) => s.done))
    },
  }

  async function idle() {
    while (sending.size) await Promise.all([...sending.values()].map((s) => s.done))
  }

  function pauseEvery(id: ProjectId, paused: 'archived' | 'rewound') {
    for (const t of store.triggersOf(id)) if (t.paused === null) store.saveTrigger({ ...t, paused, nextAt: null })
    store.cancelWaiting({ project: id }, isoNow())
  }
}
export type Automation = ReturnType<typeof createAutomation>
