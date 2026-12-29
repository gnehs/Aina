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
  /** Another of the same kind on the same screen within this makes no sound, while the first still waits. */
  mergeMs: 2 * 60_000,
  /** The same of an app that goes live again and again, while its owner has seen none of it. */
  appMergeMs: 60 * 60_000,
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
  /** The kind and the screen. What is merged with what, and what one replaces on a phone. */
  readonly group: string
}

/** Ids only, and a path: Aina may be open at several addresses, and a lock screen is not private. */
function planOf(f: PushFact, now: number): Plan {
  const project = `/p/${encodeURIComponent(f.projectId)}`
  const node = (id: string) => `${project}/n/${encodeURIComponent(id)}`
  // What leads to different screens is never merged: the one that rang would not show the others.
  const plan = (p: Omit<Plan, 'group'>): Plan => ({ ...p, group: `${p.kind}:${p.screen}` })
  switch (f.what) {
    case 'browser_ask':
    case 'help': {
      const asked = f.what === 'browser_ask'
      const show = encodeURIComponent(asked ? f.tab : f.agentId)
      return plan({
        ...{ kind: asked ? 'approval' : 'help', role: 'view' },
        screen: `browser:${f.projectId}`,
        url: `${project}/browser?show=${show}`,
        words: () => (asked ? text.push.approval : text.push.help),
        until: asked ? f.expiresAt : now + helpLasts,
      })
    }
    case 'publish_asked':
      return plan({
        ...{ kind: 'approval', role: 'view', screen: `node:${f.nodeId}`, url: `${node(f.nodeId)}?ask=${f.number}` },
        words: () => text.push.approval,
        until: now + day,
      })
    case 'app_live':
      return plan({
        ...{ kind: 'app_live', role: 'view', screen: `node:${f.nodeId}`, url: node(f.nodeId) },
        words: () => text.push.appLive,
        until: now + day,
      })
    case 'site_asked':
    case 'automation_failed': {
      const site = f.what === 'site_asked'
      return plan({
        ...{ kind: site ? 'approval' : 'automation', role: 'develop', screen: `automation:${f.projectId}` },
        url: `${project}/automation?show=${encodeURIComponent(f.triggerId)}`,
        words: () => (site ? text.push.approval : text.push.automation),
        until: now + day,
      })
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
   * is tried once more later. `seen`: they are looking at its screen, and it goes when they stop. `behind`:
   * another of its group is on its way to this device, and it goes only if that one does not arrive.
   */
  state: 'line' | 'sending' | 'again' | 'seen' | 'behind'
  readonly behind: Job[]
  /** Until it has its turn again. */
  timer: ReturnType<typeof setTimeout> | null
}
/** The one of a group that rang last on a device, or is about to. */
type Rung = { readonly job: Job; arrivedAt: number | null }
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

  /** By device and group, oldest first. */
  const rung = new Map<string, Rung>()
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

  const placeOf = (job: Job) => `${job.device} ${job.plan.group}`

  /** Whether `job` needs no sound of its own: the last of its group arrived just now, and still waits. */
  function covers(last: Rung, { fact }: Job): boolean {
    if (last.arrivedAt === null) return false
    const ago = at() - last.arrivedAt
    // The first version is gone by now, so whether it was seen is asked of what took its place.
    if (fact.what === 'app_live') return ago < pushPolicy.appMergeMs && fact.another
    return ago < pushPolicy.mergeMs && stillWaits(() => last.job.fact.holds())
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
    const place = placeOf(job)
    const last = rung.get(place)
    if (last?.job === job && last.arrivedAt === null) rung.delete(place)
    for (const next of job.behind.splice(0)) enter(next)
  }
  /** Has its turn again after this long. */
  function later(job: Job, state: 'again' | 'seen', ms: number): void {
    job.state = state
    job.timer = setTimeout(() => enter(job), ms)
  }

  /** Whether it is this one's turn to ring on its device. If not it was dropped, or waits behind the one it is. */
  function leads(device: PushDevice, job: Job): boolean {
    const place = placeOf(job)
    const last = rung.get(place)
    if (last && last.job !== job) {
      if (covers(last, job)) {
        over(job)
        return false
      }
      if (last.arrivedAt === null) {
        if (last.job.state === 'sending' || concerns(device, last.job)) {
          job.state = 'behind'
          last.job.behind.push(job)
          return false
        }
        // Settled before it arrived: it gives way now, and not at its next try.
        over(last.job)
      }
    }
    rung.delete(place)
    rung.set(place, { job, arrivedAt: null })
    if (rung.size > pushPolicy.remembered) {
      const [oldest] = [...rung].find(([, r]) => r.arrivedAt !== null) ?? []
      if (oldest) rung.delete(oldest)
    }
    return true
  }

  async function attempt(job: Job): Promise<void> {
    // It gave way while it stood in line.
    if (!pending.get(job.fact.userId)?.has(job)) return
    const device = store.device(job.device)
    const subject = deps.subject()
    if (!device || !subject || device.userId !== job.fact.userId || !concerns(device, job)) return over(job)
    const { fact, plan } = job
    const looked = lookingFor(fact.userId, plan.screen)
    if (looked > 0) return later(job, 'seen', looked)
    if (!leads(device, job)) return
    job.state = 'sending'
    const body = inLanguage(languageOf(device), () => plan.words())
    const arrival = await post(device, { body, url: plan.url, tag: plan.group }, plan.until - at(), subject)
    if (stop.signal.aborted) return
    record(device, arrival)
    if (arrival.kind === 'arrived') {
      const mine = rung.get(placeOf(job))
      if (mine) mine.arrivedAt = at()
      fact.arrived?.()
    }
    if (arrival.kind !== 'later') return over(job)
    const step = timing.retryMs[job.tries++]
    const wait = step === undefined ? null : Math.max(step, Math.min(arrival.after ?? 0, 10 * minute))
    if (wait !== null && at() + wait < plan.until) return later(job, 'again', wait)
    over(job)
  }

  /** Never throws and waits for nothing: what happened has happened, whether anybody hears of it or not. */
  function tell(fact: PushFact): void {
    try {
      const plan = planOf(fact, at())
      const theirs = [...(pending.get(fact.userId) ?? [])]
      const waits = (device: PushDeviceId) =>
        theirs.some((j) => j.device === device && j.fact.what === fact.what && j.fact.id === fact.id)
      for (const { id } of store.devicesOf(fact.userId))
        if (!waits(id)) add({ device: id, fact, plan, tries: 0, state: 'line', behind: [], timer: null })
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
    const devices = store.devicesOf(userId)
    const others = devices.filter((d) => d.loginId !== loginId && d.endpoint !== url.href)
    if (others.length >= pushPolicy.devicesEach) return fail.notAllowed(text.push.tooMany(pushPolicy.devicesEach))
    // What is still on its way to this browser goes to its new address.
    const id = devices.find((d) => d.loginId === loginId)?.id ?? newId.pushDevice()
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
    /**
     * What the browser is subscribed with now, which it may have changed by itself. false when notifications
     * are off for this login: only a person turns them on.
     */
    renew(session: Session, s: Subscription) {
      const { userId, loginId } = person(session)
      const had = store.devicesOf(userId).find((d) => d.loginId === loginId)
      if (!had) return { on: false }
      if (had.endpoint !== s.endpoint || had.p256dh !== s.p256dh || had.auth !== s.auth) put(session, s)
      return { on: true }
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
    seen(
      session: Session,
      screen: { readonly node: string } | { readonly automation: ProjectId } | { readonly browser: ProjectId } | null,
    ) {
      const { userId, loginId } = person(session)
      for (const [key, l] of looking) if (l.until <= at()) looking.delete(key)
      const name =
        screen &&
        ('node' in screen
          ? `node:${screen.node}`
          : 'browser' in screen
            ? `browser:${screen.browser}`
            : `automation:${screen.automation}`)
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
      const moving = ({ state }: Job) => state !== 'seen' && state !== 'behind'
      while ([...pending.values()].some((theirs) => [...theirs].some(moving))) await Bun.sleep(5)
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
