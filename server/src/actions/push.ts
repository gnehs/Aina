/**
 * Push notifications (docs/decisions/72): the one place that decides whether something that happened is told,
 * to whom, in which words and where a press leads, and that sends it. Where things happen only says what did
 * (core/push.ts). What waits to be sent is held in memory: a restart drops it, and all of it is in Aina still.
 */
import { createHash } from 'node:crypto'
import type { Role } from '../core/access'
import type { Session } from '../core/actor'
import { fail } from '../core/errors'
import { type LoginId, newId, type ProjectId, type PushDeviceId, type UserId } from '../core/ids'
import type { Language } from '../core/languages'
import type { PushFact, PushKind } from '../core/push'
import { currentLanguage, inLanguage } from '../core/speaking'
import { text } from '../core/text'
import type { Gate } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { PushDevice, PushProblem } from '../store/push'
import type { ServerSecrets } from '../store/server-secrets'
import type { Outbound } from './outbound'
import { createVapidHeaders, isPushKey, newVapidKey, sealPush, type VapidKey, vapidPublicKey } from './push-crypto'
import { createTurns } from './push-turns'

export const pushPolicy = {
  devicesEach: 10,
  /** Messages being sent at once: in all, and to one person's devices. */
  sending: 4,
  sendingEach: 2,
  /** What one person may have waiting to be sent, whatever it waits for. More than that is dropped. */
  waitingEach: 100,
  /** How long after each failed try the next one is. */
  retryMs: [5_000, 30_000, 120_000, 600_000] as readonly number[],
  /** Another of the same kind from the same project within this makes no sound, while the first still waits. */
  mergeMs: 2 * 60_000,
  /** A screen counts as looked at for this long after its page last said so. It says so every 15 seconds. */
  viewingMs: 35_000,
  remembered: 1_000,
} as const

export type PushTiming = { retryMs?: readonly number[]; viewingMs?: number }

const vapidSecret = 'push.vapid'
const minute = 60_000
const day = 24 * 60 * minute
/** As long as a tab is kept open for someone who was asked to help (actions/browser.ts). */
const helpLasts = 30 * minute

type Plan = {
  readonly kind: PushKind
  /** What the person still has to be in the project for it to concern them. */
  readonly role: Role
  /** The screen that shows it: nothing is sent while they are looking at it. */
  readonly screen: string
  readonly url: string
  words(): string
  /** After this it is of no use. */
  readonly until: number
  /** What is merged with what, and what one replaces on a phone. */
  readonly group: string
}

/** Ids only, and a path: Aina may be open at several addresses, and a lock screen is not private. */
function planOf(f: PushFact, now: number): Plan {
  const project = `/p/${encodeURIComponent(f.projectId)}`
  const node = (id: string) => `${project}/n/${encodeURIComponent(id)}`
  const automation = `automation:${f.projectId}`
  switch (f.what) {
    case 'browser_ask':
    case 'help': {
      const asked = f.what === 'browser_ask'
      const show = encodeURIComponent(asked ? f.tab : f.agentId)
      return {
        ...{ kind: asked ? 'approval' : 'help', role: 'view' },
        screen: f.nodeId ? `node:${f.nodeId}` : `project:${f.projectId}`,
        url: f.nodeId ? `${node(f.nodeId)}?show=${show}` : project,
        words: () => (asked ? text.push.approval : text.push.help),
        until: asked ? f.expiresAt : now + helpLasts,
        group: `${asked ? 'approval' : 'help'}:${f.projectId}`,
      }
    }
    case 'publish_asked':
      return {
        ...{ kind: 'approval', role: 'view', screen: `node:${f.nodeId}`, url: `${node(f.nodeId)}?ask=${f.number}` },
        words: () => text.push.approval,
        until: now + day,
        group: `approval:${f.projectId}`,
      }
    case 'app_live':
      return {
        ...{ kind: 'app_live', role: 'view', screen: `node:${f.nodeId}`, url: node(f.nodeId) },
        words: () => text.push.appLive,
        until: now + day,
        group: `app:${f.nodeId}`,
      }
    case 'site_asked':
    case 'automation_failed': {
      const site = f.what === 'site_asked'
      return {
        ...{ kind: site ? 'approval' : 'automation', role: 'develop', screen: automation },
        url: `${project}/automation?show=${encodeURIComponent(f.triggerId)}`,
        words: () => (site ? text.push.approval : text.push.automation),
        until: now + day,
        group: `${site ? 'approval' : 'automation'}:${f.projectId}`,
      }
    }
  }
}

type Job = {
  readonly device: PushDeviceId
  readonly fact: PushFact
  readonly plan: Plan
  tries: number
  /**
   * `line`: it has its turn as soon as there is a place. `sending`: it is out. `again`: it did not arrive, and
   * is tried once more later. `seen`: they are looking at its screen, and it goes when they stop.
   */
  state: 'line' | 'sending' | 'again' | 'seen'
  /** Until it has its turn again. */
  timer: ReturnType<typeof setTimeout> | null
}
type Arrival =
  | { readonly kind: 'arrived' | 'gone' | 'refused' }
  /** Worth another try. `after`: what the service asked for. */
  | { readonly kind: 'later'; readonly after: number | null }

export function createPush(deps: {
  aina: AinaDb
  gate: Gate
  secrets: ServerSecrets
  send: Outbound['send']
  /** Whom the push services are told it is from: an HTTPS address of this Aina. null: it has none. */
  subject: () => string | null
  /** Whether that login would still let its person in. Asking does not count as using it. */
  loginStands: (userId: UserId, loginId: LoginId) => boolean
  now: () => Date
  log: (message: string, error: unknown) => void
  timing?: PushTiming
}) {
  const { aina, gate } = deps
  const store = aina.push
  const timing = { ...pushPolicy, ...deps.timing }
  const at = () => deps.now().getTime()
  const stop = new AbortController()

  const vapidHeader = createVapidHeaders()
  function vapidKey(): VapidKey {
    const stored = deps.secrets.read(vapidSecret)
    if (stored.state === 'set') return JSON.parse(stored.value) as VapidKey
    const key = newVapidKey()
    deps.secrets.save(vapidSecret, JSON.stringify(key), deps.now().toISOString())
    // Sealed with a master key that is gone: every browser subscribed with a key nobody has any more.
    if (stored.state === 'unreadable') store.removeAll()
    return key
  }

  // ── Who is looking ───────────────────────────────────────────────────────────────────────────────

  const looking = new Map<LoginId, { userId: UserId; screen: string; until: number }>()
  /** How long they will have been looking at it, on any device, if no page of theirs says so again. */
  const lookingFor = (userId: UserId, screen: string): number =>
    Math.max(0, ...[...looking.values()].map((l) => (l.userId === userId && l.screen === screen ? l.until - at() : 0)))

  // ── Sending ──────────────────────────────────────────────────────────────────────────────────────

  /** Things already told of, oldest first, and the last message of each group. */
  const told = new Set<string>()
  const lately = new Map<string, { id: string; at: number; holds: () => boolean }>()
  /** Everything not over yet, by person. */
  const pending = new Map<UserId, Set<Job>>()
  const line = createTurns<UserId, Job>({
    atOnce: pushPolicy.sending,
    each: pushPolicy.sendingEach,
    work: (job) =>
      attempt(job).catch((error) => {
        deps.log('push', error)
        over(job)
      }),
  })

  const stillWaits = (holds: () => boolean) => {
    try {
      return holds()
    } catch (error) {
      deps.log('push', error)
      return false
    }
  }

  /** Asked again before every try: minutes may have passed, and much can have changed. */
  function concerns(device: PushDevice, { fact, plan }: Job): boolean {
    const { userId, projectId } = fact
    if (at() >= plan.until || store.muted(userId).includes(plan.kind)) return false
    if (!deps.loginStands(userId, device.loginId)) return false
    if (aina.project(projectId)?.lifecycle === 'retired') return false
    if (!gate.holds({ kind: 'human', userId }, projectId, plan.role)) return false
    return stillWaits(() => fact.holds())
  }

  /** false when another of its group just went, and that one still waits. Takes the group's place otherwise. */
  function rings({ fact, plan }: Job): boolean {
    const group = `${fact.userId} ${plan.group}`
    const last = lately.get(group)
    if (last && last.id !== fact.id && at() - last.at < timing.mergeMs && stillWaits(last.holds)) return false
    if (last?.id !== fact.id) lately.set(group, { id: fact.id, at: at(), holds: () => fact.holds() })
    return true
  }

  async function post(
    device: PushDevice,
    message: { body: string; url: string; tag: string },
    ttlMs: number,
    subject: string,
  ): Promise<Arrival> {
    if (!URL.canParse(device.endpoint)) return { kind: 'refused' }
    const endpoint = new URL(device.endpoint)
    if (endpoint.protocol !== 'https:') return { kind: 'refused' }
    const sealed = sealPush(Buffer.from(JSON.stringify({ title: 'Aina', ...message })), {
      p256dh: Buffer.from(device.p256dh, 'base64url'),
      auth: Buffer.from(device.auth, 'base64url'),
    })
    const sent = await deps.send({
      method: 'POST',
      url: endpoint.href,
      headers: {
        authorization: await vapidHeader(vapidKey(), endpoint.origin, subject, at()),
        'content-type': 'application/octet-stream',
        'content-encoding': 'aes128gcm',
        ttl: String(Math.max(1, Math.ceil(ttlMs / 1000))),
        urgency: 'high',
        // A phone that was away gets the newest of a group, not all of them.
        topic: createHash('sha256').update(message.tag).digest('base64url').slice(0, 32),
      },
      body: sealed,
      secret: null,
      mask: null,
      follow: false,
      mayGo: () => true,
      stop: stop.signal,
    })
    if (!sent.ok) {
      const passing = ['unreachable', 'broken', 'timeout', 'aina_unknown', 'address_unknown'].includes(sent.problem)
      return passing ? { kind: 'later', after: null } : { kind: 'refused' }
    }
    const { status } = sent
    if (status >= 200 && status < 300) return { kind: 'arrived' }
    if (status === 404 || status === 410) return { kind: 'gone' }
    if (status !== 429 && status < 500) return { kind: 'refused' }
    const after = Number(sent.headers['retry-after'])
    return { kind: 'later', after: after > 0 ? after * 1000 : null }
  }

  function record(device: PushDevice, arrival: Arrival): PushProblem | 'gone' | null {
    if (arrival.kind === 'gone') {
      store.remove(device.id)
      return 'gone'
    }
    if (arrival.kind === 'arrived') {
      store.arrived(device.id, deps.now().toISOString())
      return null
    }
    const problem = arrival.kind === 'later' ? 'unreachable' : 'refused'
    store.failed(device.id, problem)
    return problem
  }

  const languageOf = (device: PushDevice): Language => aina.user(device.userId)?.language ?? device.language

  function add(job: Job): void {
    const { userId } = job.fact
    const theirs = pending.get(userId) ?? new Set()
    if (stop.signal.aborted || theirs.size >= pushPolicy.waitingEach) return
    pending.set(userId, theirs.add(job))
    enter(job)
  }
  function enter(job: Job): void {
    if (job.timer) clearTimeout(job.timer)
    job.timer = null
    job.state = 'line'
    line.add(job.fact.userId, job)
  }
  function over(job: Job): void {
    const { userId } = job.fact
    const theirs = pending.get(userId)
    theirs?.delete(job)
    if (theirs?.size === 0) pending.delete(userId)
  }
  /** Has its turn again after this long. */
  function later(job: Job, state: 'again' | 'seen', ms: number): void {
    job.state = state
    job.timer = setTimeout(() => enter(job), ms)
  }

  async function attempt(job: Job): Promise<void> {
    const device = store.device(job.device)
    const subject = deps.subject()
    if (!device || !subject || device.userId !== job.fact.userId || !concerns(device, job)) return over(job)
    const { fact, plan } = job
    const looked = lookingFor(fact.userId, plan.screen)
    if (looked > 0) return later(job, 'seen', looked)
    if (!rings(job)) return over(job)
    job.state = 'sending'
    const body = inLanguage(languageOf(device), () => plan.words())
    const arrival = await post(device, { body, url: plan.url, tag: plan.group }, plan.until - at(), subject)
    if (stop.signal.aborted) return
    record(device, arrival)
    if (arrival.kind !== 'later') return over(job)
    const step = timing.retryMs[job.tries++]
    const wait = step === undefined ? null : Math.max(step, Math.min(arrival.after ?? 0, 10 * minute))
    if (wait !== null && at() + wait < plan.until) return later(job, 'again', wait)
    // It never arrived, so the next one of its group rings.
    const group = `${job.fact.userId} ${plan.group}`
    if (lately.get(group)?.id === job.fact.id) lately.delete(group)
    over(job)
  }

  /** Never throws and waits for nothing: what happened has happened, whether anybody hears of it or not. */
  function tell(fact: PushFact): void {
    try {
      const key = `${fact.what} ${fact.userId} ${fact.id}`
      if (told.has(key)) return
      told.add(key)
      if (told.size > timing.remembered) told.delete(told.values().next().value ?? key)
      const plan = planOf(fact, at())
      for (const { id } of store.devicesOf(fact.userId))
        add({ device: id, fact, plan, tries: 0, state: 'line', timer: null })
    } catch (error) {
      deps.log('push', error)
    }
  }

  // ── What a person does about their own ───────────────────────────────────────────────────────────

  const person = ({ actor }: Session) => (actor.kind === 'human' ? actor : fail.notFound())
  const own = (session: Session, id: PushDeviceId): PushDevice => {
    const device = store.device(id)
    return device && device.userId === person(session).userId ? device : fail.notFound()
  }

  type Subscription = { readonly endpoint: string; readonly p256dh: string; readonly auth: string }

  /** The standard has an HTTPS address or an email there, and one inside a network is not for them to know. */
  const subjectNow = () => deps.subject() ?? fail.notAllowed(text.push.needsHttps)

  function put(session: Session, s: Subscription): PushDeviceId {
    subjectNow()
    const { userId, loginId } = person(session)
    const url = URL.canParse(s.endpoint) ? new URL(s.endpoint) : null
    const p256dh = Buffer.from(s.p256dh, 'base64url')
    if (url?.protocol !== 'https:' || url.username || url.password || !isPushKey(p256dh)) {
      return fail.invalid([{ path: 'endpoint', message: text.push.badSubscription }])
    }
    if (Buffer.from(s.auth, 'base64url').length !== 16) {
      return fail.invalid([{ path: 'auth', message: text.push.badSubscription }])
    }
    const others = store.devicesOf(userId).filter((d) => d.loginId !== loginId && d.endpoint !== url.href)
    if (others.length >= pushPolicy.devicesEach) return fail.notAllowed(text.push.tooMany(pushPolicy.devicesEach))
    const id = newId.pushDevice()
    store.put({
      ...{ id, userId, loginId, endpoint: url.href, p256dh: s.p256dh, auth: s.auth },
      ...{ language: currentLanguage(), createdAt: deps.now().toISOString() },
    })
    return id
  }

  const account = {
    settings(session: Session) {
      const { userId, loginId } = person(session)
      return {
        /** null: Aina has no HTTPS address, so no device can be told of anything. */
        publicKey: deps.subject() === null ? null : vapidPublicKey(vapidKey()),
        off: store.muted(userId),
        devices: store
          .devicesOf(userId)
          .filter((d) => deps.loginStands(userId, d.loginId))
          .map((d) => ({
            ...{ id: d.id, name: d.name, current: d.loginId === loginId },
            ...{ createdAt: d.createdAt, sentAt: d.sentAt, problem: d.problem },
          })),
      }
    },
    subscribe(session: Session, s: Subscription) {
      return { id: put(session, s) }
    },
    /** The browser changed its subscription by itself. Only one that this login had is carried over. */
    renew(session: Session, from: string, s: Subscription) {
      const { userId, loginId } = person(session)
      const had = store.devicesOf(userId).some((d) => d.loginId === loginId && d.endpoint === from)
      if (had) put(session, s)
      return { renewed: had }
    },
    remove(session: Session, id: PushDeviceId) {
      store.remove(own(session, id).id)
      return {}
    },
    setKind(session: Session, kind: PushKind, on: boolean) {
      store.setMuted(person(session).userId, kind, !on)
      return {}
    },
    /** Sends one now, whatever is turned off and whatever is on the screen, and says whether it arrived. */
    async test(session: Session, id: PushDeviceId) {
      const device = own(session, id)
      const body = inLanguage(languageOf(device), () => text.push.test)
      const message = { body, url: '/settings/notifications', tag: 'test' }
      return { problem: record(device, await post(device, message, minute, subjectNow())) }
    },
    /** `screen` is in front of them now, or nothing they could be told of is. */
    seen(session: Session, screen: { readonly node: string } | { readonly automation: ProjectId } | null) {
      const { userId, loginId } = person(session)
      for (const [key, l] of looking) if (l.until <= at()) looking.delete(key)
      const name = screen && ('node' in screen ? `node:${screen.node}` : `automation:${screen.automation}`)
      const left = looking.get(loginId)?.screen !== name
      if (name === null) looking.delete(loginId)
      else looking.set(loginId, { userId, screen: name, until: at() + timing.viewingMs })
      if (left) for (const job of pending.get(userId) ?? []) if (job.state === 'seen') enter(job)
      return {}
    },
  }

  return {
    tell,
    account,
    /** For tests: once nothing is left but what waits for someone to stop looking. */
    async idle() {
      while ([...pending.values()].some((theirs) => [...theirs].some((j) => j.state !== 'seen'))) await Bun.sleep(5)
    },
    stop() {
      stop.abort()
      line.stop()
      for (const theirs of pending.values()) for (const { timer } of theirs) if (timer) clearTimeout(timer)
      pending.clear()
    },
  }
}
export type Push = ReturnType<typeof createPush>
