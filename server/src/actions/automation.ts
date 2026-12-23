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
import { principalOf, type Session } from '../core/actor'
import type { By, CallMethod, RunProblem, RunSource, SendProblem, Standing, TriggerAction } from '../core/automation'
import type { AgentFace } from '../core/avatar'
import type { ChangeDetail } from '../core/change'
import { nextTime, nextTimes, readCron } from '../core/cron'
import { fail } from '../core/errors'
import { type AgentId, newId, type ProjectId, type RunId, type SecretId, type TriggerId } from '../core/ids'
import { readDestination, siteCovers, siteOf, type Target } from '../core/reach'
import { isTimeZone, TriggerIdSchema } from '../core/schema'
import { text } from '../core/text'
import { anyToken, type Gate, type Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { Hook, Run, Trigger } from '../store/automation'
import { failpoint } from '../store/failpoint'
import type { ProjectStores } from '../store/project-store'
import type { Vault } from '../store/vault'
import type { FaceBook } from './faces'
import { createMask } from './mask'
import { isHeaderName, type Outbound, readTarget, reservedHeader, type Sent } from './outbound'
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
  /** Of what a webhook received, in the text that wakes an agent. */
  wakeChars: 32_000,
} as const

export type SaveTrigger = {
  readonly triggerId?: TriggerId | undefined
  readonly name: string
  readonly source:
    | { readonly kind: 'cron'; readonly cron: string; readonly timezone?: string | undefined }
    | { readonly kind: 'webhook' }
  readonly action:
    | { readonly kind: 'wake'; readonly agentId: AgentId; readonly message: string }
    | {
        readonly kind: 'call'
        readonly method: CallMethod
        readonly url: string
        readonly headers?: Readonly<Record<string, string>> | undefined
        readonly body?: string | undefined
        readonly forward?: boolean | undefined
        readonly secretId?: SecretId | undefined
      }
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
const wakePlace = (id: AgentId) => `wake:${id}`

export function createAutomation(deps: {
  readonly faces: FaceBook
  aina: AinaDb
  stores: ProjectStores
  gate: Gate
  vault: Vault
  secrets: Secrets
  outbound: Outbound
  siteUrl: () => string
  now: () => Date
  log: (message: string, error: unknown) => void
}) {
  const { aina, gate, vault, secrets } = deps
  const store = aina.automation
  const isoNow = () => deps.now().toISOString()
  const arrivals = createWindow(automationPolicy.hooksPerMinute, minute)
  const byHand = createWindow(automationPolicy.byHand.max, automationPolicy.byHand.ms)
  const sending = new Map<
    RunId,
    { readonly project: ProjectId; readonly stop: AbortController; readonly done: Promise<void> }
  >()
  /** No more is begun. What is out may still end. */
  let stopping = false
  /** The databases are gone. */
  let closed = false
  let swept = Number.NEGATIVE_INFINITY

  const byOf = ({ actor }: Session): By => {
    const userId = principalOf(actor)
    if (actor.kind === 'agent') {
      return { kind: 'agent', agentId: actor.agentId, name: aina.agent(actor.agentId)?.name ?? '', owner: userId }
    }
    return { kind: 'person', userId, name: aina.user(userId)?.name ?? '' }
  }
  const secretOf = (t: Trigger, id: SecretId) =>
    aina.secrets.of({ project: t.projectId }).find((s) => s.id === id) ?? null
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

  function actionStanding(t: Trigger): Standing | null {
    const { action } = t
    if (action.kind === 'wake') {
      const agent = aina.agent(action.agentId)
      if (!agent || !gate.holds(anyToken(agent), t.projectId, 'view')) return 'agent_gone'
      if (t.consent !== 'granted') return t.consent === 'refused' ? 'consent_refused' : 'needs_consent'
      const wake = aina.secrets.wake(agent.id)
      if (!wake) return 'agent_no_address'
      return wake.sealed !== null && vault.open(wakePlace(agent.id), wake.sealed) === null ? 'secret_unreadable' : null
    }
    if (action.secretId) {
      const secret = secretOf(t, action.secretId)
      const target = targetOf(action.url)
      if (!secret) return 'secret_gone'
      if (!secrets.forSending(secret)) return 'secret_unreadable'
      if (!target || !secrets.covers(secret)(target)) return 'secret_site'
    }
    return siteWanted(t) ? 'needs_site' : null
  }

  /** The first thing that keeps a trigger from running now. */
  function standing(t: Trigger): Standing | null {
    if (t.paused) return 'paused'
    if (store.projectPaused(t.projectId)) return 'project_paused'
    if (!gate.holds({ kind: 'human', userId: t.principal }, t.projectId, 'develop')) return 'person_gone'
    if (t.on.source === 'webhook') {
      const { signing } = t.on.hook
      if (signing && vault.open(signPlace(t.id), signing.sealed) === null) return 'signature_unreadable'
    }
    return actionStanding(t)
  }

  const nextOf = (t: Pick<Trigger, 'on'>, after = deps.now()): string | null =>
    t.on.source === 'cron' ? (nextTime(t.on.cron, t.on.timezone, after)?.toISOString() ?? null) : null

  // ── Runs ─────────────────────────────────────────────────────────────────────────────────────────

  /** Moves a schedule on and makes its run in one step, however many times were missed. */
  function schedule(t: Trigger) {
    const at = deps.now()
    aina.transaction(() => {
      store.setNext(t.id, nextOf(t, at))
      const run = { id: newId.run(), triggerId: t.id, projectId: t.projectId, scheduledFor: t.nextAt }
      const why: RunProblem | null = store.openRuns(t.id) ? 'still_running' : standing(t)
      if (why) return store.addSkipped(run, why, at.toISOString())
      const late = t.nextAt !== null && at.getTime() - Date.parse(t.nextAt) > automationPolicy.lateMs
      const nothing = { by: null, eventId: null, content: null, contentType: null }
      store.addRun({ ...run, ...nothing, source: 'cron', late, at: at.toISOString() })
      failpoint('schedule.before_commit')
    })
    store.pruneRuns(t.id, automationPolicy.runsKept)
  }

  function start() {
    if (stopping) return
    const busy = new Map<ProjectId, number>()
    for (const { project } of sending.values()) busy.set(project, (busy.get(project) ?? 0) + 1)
    for (const { id, projectId } of store.ready(isoNow())) {
      if (sending.size >= automationPolicy.sending) return
      const here = busy.get(projectId) ?? 0
      if (here >= automationPolicy.sendingPerProject || !store.begin(id)) continue
      busy.set(projectId, here + 1)
      const stop = new AbortController()
      const done = attempt(id, stop.signal)
        .finally(() => sending.delete(id))
        .then(start)
        .catch((e) => deps.log(`automation run ${id}`, e))
      sending.set(id, { project: projectId, stop, done })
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
    if (why) return store.end(id, { ...failed(why), at: isoNow() })
    failpoint('run.begun')
    const sent = await deliver(t, run, stop)
    failpoint('run.answered')
    if (!closed) settle(run, sent)
  }

  function settle(run: Run, sent: Sent) {
    const at = deps.now()
    const status = sent.ok ? sent.status : null
    const response = sent.ok ? (sent.text?.slice(0, automationPolicy.answerKept) ?? null) : null
    const good = status !== null && status >= 200 && status < 300
    const problem: RunProblem | null = good ? null : sent.ok ? 'refused' : sent.problem
    if (problem === null) {
      store.end(run.id, { state: 'done', problem, status, response, at: at.toISOString() })
    } else {
      // As it stands now: it may have been changed or paused while this was out.
      const t = store.trigger(run.triggerId)
      const wait = automationPolicy.retryAfterMs[run.attempts - 1]
      const again = t !== null && wait !== undefined && worthAgain(t.action, sent)
      if (again && standing(t) === null) {
        store.again(run.id, new Date(at.getTime() + wait).toISOString(), { problem, status, response })
      } else store.end(run.id, { state: 'failed', problem, status, response, at: at.toISOString() })
    }
    store.pruneRuns(run.triggerId, automationPolicy.runsKept)
    if (run.hasContent) store.pruneContent(run.projectId, automationPolicy.contentKeptBytes)
  }

  function worthAgain(action: TriggerAction, sent: Sent): boolean {
    if (!sent.ok && lasting.has(sent.problem)) return false
    if (action.kind === 'wake') return true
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
      const twice = t && (t.action.kind === 'wake' || harmlessTwice.has(t.action.method))
      const result = { problem: 'interrupted', status: null, response: null } as const
      if (twice && wait !== undefined && !t.paused) store.again(run.id, isoNow(), result)
      else store.end(run.id, { ...result, state: 'failed', at: isoNow() })
    }
  }

  async function deliver(t: Trigger, run: Run, stop: AbortSignal): Promise<Sent> {
    const content = run.hasContent ? store.content(run.id) : null
    const { action } = t
    if (action.kind === 'wake') {
      const wake = aina.secrets.wake(action.agentId)
      const target = wake && targetOf(wake.url)
      if (!wake || !target) return { ok: false, host: null, problem: 'bad_url', reached: false }
      return deps.outbound.send({
        ...wakeLogin(action.agentId, wake.sealed),
        method: 'POST',
        url: wake.url,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify(wakeBody(t, action.message, run, content))),
        // Its owner named one address. An agent's token goes nowhere else, and neither does what it reads.
        mayGo: () => true,
        follow: false,
        stop,
      })
    }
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
    if (secret) secrets.noteUse(secret, { kind: 'trigger', name: t.name }, action.method, action.url, sent)
    return sent
  }

  function wakeLogin(agent: AgentId, sealed: string | null) {
    const token = sealed === null ? null : vault.open(wakePlace(agent), sealed)
    if (token === null) return { secret: null, mask: null }
    const secret = { header: 'authorization', value: `Bearer ${token}`, covers: () => true }
    return { secret, mask: createMask('Bearer ', token) }
  }

  function wakeBody(t: Trigger, message: string, run: Run, content: Uint8Array | null) {
    const project = { id: t.projectId, name: aina.project(t.projectId)?.name ?? '' }
    const said = text.automation.wake
    const parts = [said.opening(project.name, t.name, t.savedBy.name), message]
    if (content) {
      const read = readText(content)
      const mark = randomBytes(6).toString('hex')
      parts.push(
        read !== null
          ? said.outside(mark, read.slice(0, automationPolicy.wakeChars), read.length > automationPolicy.wakeChars)
          : said.outsideNotText(content.length),
      )
    }
    return {
      text: parts.join('\n\n'),
      project,
      trigger: { id: t.id, name: t.name },
      run: { id: run.id, source: run.source, scheduledFor: run.scheduledFor, late: run.late, attempt: run.attempts },
    }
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
          ...{ id: newId.run(), triggerId: t.id, projectId: t.projectId, source: 'webhook', by: null },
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
  const triggerIn = (h: Handle, id: TriggerId): Trigger => {
    const t = store.trigger(id)
    return t && t.projectId === h.project.id ? t : fail.notFound()
  }
  const hookUrl = (t: Trigger): string | null => {
    const secret = t.on.source === 'webhook' ? vault.open(hookPlace(t.id), t.on.hook.sealed) : null
    return secret === null ? null : `${deps.siteUrl()}/hooks/${t.id}/${secret}`
  }

  const shapeRun = (r: Run) => ({
    ...{ id: r.id, source: r.source, by: r.by?.name ?? null, state: r.state, scheduledFor: r.scheduledFor },
    ...{ late: r.late, times: r.times, attempts: r.attempts, nextAt: r.nextAt, status: r.status },
    ...{ createdAt: r.createdAt, endedAt: r.endedAt, hasContent: r.hasContent },
    problem: r.problem && { code: r.problem, message: text.automation.problems[r.problem] },
  })

  function shape(t: Trigger, h: Handle) {
    const { actor } = h.session
    const why = standing(t)
    const [last] = store.runsOf(t.id, 1, null)
    let action: Shaped
    if (t.action.kind === 'wake') {
      const { agentId, message } = t.action
      const agent = aina.agent(agentId)
      // Agents do not learn who else is in a project, and so not whose agents are.
      const known = actor.kind === 'human' || agent?.owner === principalOf(actor)
      const owner = agent ? aina.user(agent.owner) : null
      const who = { name: agent?.name ?? null, system: agent?.system ?? null, owner: owner?.name ?? null }
      action = {
        kind: 'wake',
        agentId: known ? agentId : null,
        message,
        agent: known ? deps.faces.of(h.session).agent(agentId) : null,
        ...(known ? who : { name: null, system: null, owner: null }),
      }
    } else {
      const { secretId } = t.action
      action = { ...t.action, secretName: (secretId && secretOf(t, secretId)?.name) || null }
    }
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
      action,
      paused: t.paused,
      consent: t.action.kind === 'wake' ? t.consent : null,
      /** The caller is who may let this wake the agent. */
      yours: actor.kind === 'human' && t.action.kind === 'wake' && aina.agent(t.action.agentId)?.owner === actor.userId,
      siteWanted: siteWanted(t),
      standing: why && { code: why, message: text.automation.problems[why] },
      savedBy: { kind: t.savedBy.kind, name: t.savedBy.name },
      lastRun: last ? shapeRun(last) : null,
    }
  }

  /** What this input asks for, checked, in the form that is stored. */
  function readAction(h: Handle, input: SaveTrigger): TriggerAction {
    const wrong = (path: string, message: string) => fail.invalid([{ path: `action.${path}`, message }])
    const { problems } = text.automation.input
    const { actor } = h.session
    if (input.action.kind === 'wake') {
      const agent = aina.agent(input.action.agentId)
      const known = actor.kind === 'human' || agent?.owner === principalOf(actor)
      if (!agent || !known || !gate.holds(anyToken(agent), h.project.id, 'view'))
        return wrong('agentId', problems.agent)
      return input.action
    }
    const a = input.action
    const target = targetOf(a.url)
    if (!target) return wrong('url', problems.url)
    if (deps.outbound.neverTo(target)) return wrong('url', text.automation.problems.address_never)
    const secretId = a.secretId ?? null
    const secret = secretId && aina.secrets.of({ project: h.project.id }).find((s) => s.id === secretId)
    if (secretId && !secret) return wrong('secretId', problems.secret)
    if (secret && !secrets.covers(secret)(target)) {
      return wrong('url', text.secrets.problems.notThere(target.host, secret.sites))
    }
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

  /** What the agent's person said still holds only for what they were asked about. */
  function consentOf(h: Handle, before: Trigger | null, on: Trigger['on'], action: TriggerAction): Trigger['consent'] {
    if (action.kind !== 'wake') return null
    const { actor } = h.session
    if (actor.kind === 'human' && aina.agent(action.agentId)?.owner === actor.userId) return 'granted'
    if (before?.action.kind !== 'wake' || before.action.agentId !== action.agentId) return null
    const sameTimes =
      on.source === 'cron'
        ? before.on.source === 'cron' && before.on.cron === on.cron && before.on.timezone === on.timezone
        : before.on.source === 'webhook'
    const unchanged = sameTimes && before.action.message === action.message
    return unchanged || before.consent === 'refused' ? before.consent : null
  }

  type Developing<M extends 'read' | 'write' = 'write'> = Handle<M, AtLeast<'develop'>>
  const detailOf = (t: Trigger, did: 'created' | 'changed' | 'deleted' | 'paused' | 'resumed' | 'address') =>
    ({ change: 'trigger', name: t.name, did }) as const

  const project = {
    list(h: Handle) {
      const human = h.session.actor.kind === 'human'
      return {
        paused: store.projectPaused(h.project.id),
        manages: human && h.role === 'owner',
        triggers: store.triggersOf(h.project.id).map((t) => shape(t, h)),
        sites: store.sites(h.project.id),
        /** Whom a person may have woken here. */
        agents: human
          ? gate.agentsIn(h.project.id, 'view').map((agent) => ({
              id: agent.id,
              name: agent.name,
              system: agent.system,
              owner: aina.user(agent.owner)?.name ?? '',
              yours: agent.owner === principalOf(h.session.actor),
              /** Without an address nothing can wake it, whatever is agreed to. */
              hasAddress: aina.secrets.wake(agent.id) !== null,
            }))
          : [],
      }
    },

    /** The next times of a schedule before it is saved. */
    preview(cron: string, timezone: string) {
      const read = isTimeZone(timezone) ? readCron(cron, timezone) : null
      return { next: read ? nextTimes(read, timezone, deps.now(), 3).map((d) => d.toISOString()) : null }
    },

    save(h: Developing, meta: WriteMeta, input: SaveTrigger) {
      const { actor } = h.session
      const before = input.triggerId ? triggerIn(h, input.triggerId) : null
      if (!before && store.triggersOf(h.project.id).length >= automationPolicy.maxTriggers) {
        return fail.notAllowed(text.automation.input.problems.tooMany(automationPolicy.maxTriggers))
      }
      const id = before?.id ?? newId.trigger()
      const at = isoNow()
      const on = readSource(id, before, input.source)
      const action = readAction(h, input)
      const paused = before?.paused ?? null
      const t: Trigger = {
        id,
        projectId: h.project.id,
        name: input.name,
        on,
        action,
        consent: consentOf(h, before, on, action),
        paused,
        nextAt: paused ? null : nextOf({ on }),
        principal: principalOf(actor),
        savedBy: byOf(h.session),
        createdAt: before?.createdAt ?? at,
        updatedAt: at,
      }
      logged(h.project.id, meta, detailOf(t, before ? 'changed' : 'created'), () => store.saveTrigger(t))
      // The project's owner naming a site is the owner agreeing to it.
      const wanted = siteWanted(t)
      if (wanted && actor.kind === 'human' && h.role === 'owner') allow(h, meta, wanted, true, actor.userId)
      return { ...shape(t, h), url: hookUrl(t) }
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
        })
      }
      return {}
    },

    pauseAll(h: Developing, meta: WriteMeta, paused: boolean) {
      const userId = principalOf(h.session.actor)
      if (store.projectPaused(h.project.id) === paused) return {}
      logged(h.project.id, meta, { change: 'automation_paused', paused }, () => {
        store.setProjectPaused(h.project.id, paused, userId, isoNow())
        if (paused) store.cancelWaiting({ project: h.project.id }, isoNow())
      })
      return {}
    },

    /** Now, or once more what an earlier run received. */
    run(h: Developing, input: { triggerId: TriggerId; runId?: RunId | undefined }) {
      const t = triggerIn(h, input.triggerId)
      const earlier = input.runId ? store.run(input.runId) : null
      if (input.runId && earlier?.triggerId !== t.id) return fail.notFound()
      const why = standing(t)
      if (why) return fail.notAllowed(text.automation.problems[why])
      const at = deps.now()
      if (!byHand.take(t.id, at.getTime())) return fail.notAllowed(text.automation.tooOften)
      const source: RunSource = earlier ? 'replay' : 'manual'
      const id = newId.run()
      store.addRun({
        ...{ id, triggerId: t.id, projectId: t.projectId, source, by: byOf(h.session), at: at.toISOString() },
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
      const rows = store.runsOf(t.id, limit + 1, input.before ?? null)
      return { runs: rows.slice(0, limit).map(shapeRun), more: rows.length > limit }
    },

    /** One run with what it received and what came back. */
    runDetail(h: Handle, id: RunId) {
      const run = store.run(id)
      if (!run || run.projectId !== h.project.id) return fail.notFound()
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

  const ownAgent = (session: Session, id: AgentId) => {
    const agent = aina.agent(id)
    const own = session.actor.kind === 'human' && agent && !agent.revoked && agent.owner === session.actor.userId
    return own ? agent : fail.notFound()
  }

  const account = {
    /** Where the caller's agents are woken, and by what. */
    wakes(session: Session) {
      const { actor } = session
      if (actor.kind !== 'human') return fail.notFound()
      const open = new Map(gate.readable(session).map((h) => [h.project.id, h]))
      return {
        agents: aina.agentsOf(actor.userId).map((a) => {
          const wake = aina.secrets.wake(a.id)
          const readable = !wake?.sealed || vault.open(wakePlace(a.id), wake.sealed) !== null
          return { id: a.id, url: wake?.url ?? null, hasToken: Boolean(wake?.sealed), readable }
        }),
        triggers: store.triggersWaking(actor.userId).flatMap((t) => {
          const h = open.get(t.projectId)
          return h && t.action.kind === 'wake'
            ? [{ ...shape(t, h), project: { id: h.project.id, name: h.project.name } }]
            : []
        }),
      }
    },

    /** Only the agent's own person says this, and an agent of theirs cannot say it for them. */
    consent(session: Session, meta: WriteMeta, input: { triggerId: TriggerId; allowed: boolean }) {
      const t = store.trigger(input.triggerId)
      if (t?.action.kind !== 'wake') return fail.notFound()
      const agent = ownAgent(session, t.action.agentId)
      if (!gate.holds({ kind: 'human', userId: agent.owner }, t.projectId, 'view')) return fail.notFound()
      const detail = { change: 'wake_consent', name: t.name, agent: agent.name, allowed: input.allowed } as const
      logged(t.projectId, meta, detail, () => {
        store.saveTrigger({ ...t, consent: input.allowed ? 'granted' : 'refused' })
        if (!input.allowed) store.cancelWaiting({ trigger: t.id }, isoNow())
      })
      return {}
    },

    /** `token` left out keeps the one there, as long as the address stays on the same site. */
    setWake(session: Session, input: { agentId: AgentId; url: string | null; token?: string | null | undefined }) {
      const agent = ownAgent(session, input.agentId)
      if (input.url === null) {
        aina.secrets.setWake(agent.id, null, isoNow())
        return {}
      }
      const read = readTarget(input.url)
      if (!read) return fail.invalid([{ path: 'url', message: text.automation.problems.bad_url }])
      if (deps.outbound.neverTo(read.target)) {
        return fail.invalid([{ path: 'url', message: text.automation.problems.address_never }])
      }
      const before = aina.secrets.wake(agent.id)
      const sameSite = before !== null && new URL(before.url).origin === read.url.origin
      if (input.token === undefined && before?.sealed && !sameSite) {
        return fail.invalid([{ path: 'token', message: text.automation.input.problems.tokenAgain }])
      }
      const sealed =
        input.token === undefined
          ? (before?.sealed ?? null)
          : input.token && vault.seal(wakePlace(agent.id), input.token)
      aina.secrets.setWake(agent.id, { url: read.url.href, sealed: sealed || null }, isoNow())
      return {}
    },
  }

  return {
    project,
    account,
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
type Shaped =
  | {
      kind: 'wake'
      agentId: AgentId | null
      /** Who it wakes, with a picture. null: not for this reader. */
      agent: AgentFace | null
      name: string | null
      system: string | null
      owner: string | null
      message: string
    }
  | (Extract<TriggerAction, { kind: 'call' }> & { secretName: string | null })
