/**
 * One person's browser in one project: a Chromium process, its proxy, and its tabs. A tab outlives the
 * process: closing for idleness, running out of memory and crashing all just put every tab to sleep, and
 * the next use of one starts what is needed and opens its address again.
 */
import type { ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { hideAppKeys, isAppAddress, isNextOf } from '../core/app-tab'
import { cleanName } from '../core/filename'
import type { Refusal } from '../core/reach'
import { type ProxyOptions, type ProxyServer, startProxy } from '../programs/proxy'
import { act, entryBeside, inspect, shortcut } from './acting'
import { type AppAnswer, type AppTicket, createAppRequests } from './app-requests'
import { type Cast, createCast } from './cast'
import { type Cdp, type CdpEvent, type CdpTooLong, connectCdp, type Json } from './cdp'
import { createDevtools, type Devtools } from './devtools'
import { maskFor } from './devtools-mask'
import type { AgentLook, AgentSeen, DevtoolsAnswer, DevtoolsWant } from './devtools-types'
import { createFrames, type Frames, type Place } from './frames'
import type { Graphics } from './graphics'
import { identityOf, launchChromium, viewport, windowBar } from './launch'
import {
  type ActResult,
  type AgentAction,
  BrowserFailure,
  type ElementRef,
  type EventName,
  type Events,
  type FailureCode,
  type HumanInput,
  type Inspected,
  type LaneId,
  type PageSize,
  type Pass,
  type Snapshot,
  type Spot,
  type TabId,
  type TabInfo,
} from './protocol'
import { filledFields, keyOf, readPage } from './reading'
import { script } from './script'

/** The running side of a tab. */
export type Page = {
  readonly target: string
  readonly session: string
  readonly frames: Frames
  readonly cast: Cast
  /** By session. Only the developer tools listen to them. */
  readonly workers: Map<string, { readonly target: string; readonly url: string }>
  readonly send: (method: string, params?: Json, session?: string) => Promise<Json>
}
export type Tab = {
  readonly id: TabId
  readonly lane: LaneId
  url: string
  title: string
  loading: boolean
  page: Page | null
  /** Element numbers. They keep counting for as long as the tab lives, so an old one never means a new element. */
  readonly refs: Map<ElementRef, Place>
  readonly refByPlace: Map<string, ElementRef>
  nextRef: number
  /** Fields a person filled in. Their contents are never read out to an agent. */
  readonly sealed: Set<string>
  size: PageSize | null
  opener: TabId | null
  /** The right button is going down: what comes after it waits until the page has seen it. */
  pressing: Promise<unknown>
  watched: boolean
  lastFrame: number
  lastDialog: { message: string; accepted: boolean } | null
  /** An open file chooser: the input it is for. */
  chooser: { place: Place; multiple: boolean } | null
  dialogOpen: boolean
  /** Made when somebody first asks for them. Until then nothing is collected. */
  tools: Devtools | null
  /** A page an agent made is all this tab ever shows. In a browser context of its own: no cookies, and
   * nothing one agent's page keeps is there for another's. */
  app: AppTicket | null
  context: string | null
  /** While its page is being started: whoever needs the page waits for this, not for a blank one. */
  waking: Promise<Page> | null
  /** Where such a tab was when a person took over, and where it is again once they give it back. */
  back: string
}

const everything = [{ urlPattern: '*' }]

export const lanePolicy = {
  /** Popups count: a page cannot open windows without end. */
  maxTabs: 8,
  ownTabs: 20,
  settleMs: 8_000,
} as const
const mostTabs = (lane: LaneId) => (lane === 'owner' ? lanePolicy.ownTabs : lanePolicy.maxTabs)
const usual: PageSize = { ...viewport, touch: false, sharp: false }

type Lane = {
  /** The person is in control: pages may ask them things, and agents are answered nothing. */
  human: boolean
  /** When a person last gave it back. */
  givenBackAt: number
  abort: AbortController
  queue: Promise<unknown>
}

type Emit = <N extends EventName>(name: N, value: Events[N], body?: Uint8Array) => void
export type ChromeOptions = {
  readonly profile: string
  /** The profile's own folder. */
  readonly dir: string
  readonly exe: string
  readonly proxy: Pick<ProxyOptions, 'policy' | 'resolve' | 'realDns' | 'resolveReal'>
  readonly graphics: Graphics
  readonly maxDownloadBytes: number
  readonly words: { readonly hidden: string; readonly captcha: string }
  readonly emit: Emit
}

/**
 * What starts held until it is let go. Workers are named although nothing here needs them: Chromium holds
 * them as well once it holds anything, and one that is not attached would never be let go.
 */
const heldTargets = [{ type: 'iframe' }, { type: 'worker' }]

/** At most 20 pictures a second. A still page sends none. */
const frameMs = 50

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** Of an address as it is told on. A page can make its own two million letters long. */
const longestShownUrl = 8_000
const webUrl = (url: string) => /^https?:\/\//i.test(url)
/** What a tab may show: the web, a blank page, and Chromium's own page for a site that did not answer. */
const mayShow = (url: string) => url === '' || /^(https?|blob|data|chrome-error):|^about:(blank|srcdoc)/i.test(url)

function writePrivate(path: string, content: string) {
  writeFileSync(`${path}.new`, content, { mode: 0o600 })
  renameSync(`${path}.new`, path)
}
function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return fallback
  }
}

const failureFor: { readonly [W in Refusal]: FailureCode } = {
  aina: 'refused_address',
  never: 'refused_address',
  not_listed: 'refused_address',
  not_opened: 'closed_address',
  stand_in: 'stand_in_address',
}

export function createChrome(opts: ChromeOptions) {
  const { emit, profile, dir } = opts
  const paths = {
    tabs: join(dir, 'aina-tabs.json'),
    cookies: join(dir, 'aina-cookies.json'),
    downloads: join(dir, 'aina-downloads'),
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  rmSync(paths.downloads, { recursive: true, force: true })

  const tabs = new Map<TabId, Tab>()
  const lanes = new Map<LaneId, Lane>()
  type Download = Pick<Events['download'], 'lane' | 'tab' | 'app' | 'id' | 'name'>
  const downloads = new Map<string, { of: Download; done: boolean }>()
  /** Hosts the proxy turned away, newest last, to explain a page that did not open. */
  const refused: { readonly target: string; readonly why: Refusal }[] = []
  /** Passwords seen in fields when a person gave control back. In memory only, to take them out of readings. */
  const secrets = new Set<string>()
  type Running = { proc: ChildProcess; cdp: Cdp; proxy: ProxyServer }
  let running: Running | null = null
  let starting: Promise<Running> | null = null
  let stopping: Events['stopped']['why'] | 'asked' | null = null
  let nextTab = 1
  let lastUsed = Date.now()
  /** Pages being made by this program and not yet attached. */
  let making = 0
  /** Where a person last pressed: a tab opened with Ctrl or the middle button does not say what it came from. */
  let pressed: { tab: TabId; at: number } | null = null
  const crashes: number[] = []

  const makeTab = (id: TabId, lane: LaneId, url: string, title: string): Tab => ({
    id,
    lane,
    url,
    title,
    loading: false,
    page: null,
    refs: new Map(),
    refByPlace: new Map(),
    nextRef: 1,
    sealed: new Set(),
    size: null,
    opener: null,
    pressing: Promise.resolve(),
    watched: false,
    lastFrame: 0,
    lastDialog: null,
    chooser: null,
    dialogOpen: false,
    tools: null,
    app: null,
    context: null,
    waking: null,
    back: '',
  })
  const saved = readJson<{ next: number; tabs: { id: string; lane: string; url: string; title: string }[] }>(
    paths.tabs,
    { next: 1, tabs: [] },
  )
  nextTab = saved.next
  for (const t of saved.tabs) tabs.set(t.id, makeTab(t.id, t.lane, t.url, t.title))

  const redact = (s: string) => {
    let out = s
    for (const secret of secrets) out = out.replaceAll(secret, opts.words.hidden)
    return out
  }
  const infoOf = (t: Tab): TabInfo => ({
    id: t.id,
    lane: t.lane,
    url: redact(t.url).slice(0, longestShownUrl),
    title: redact(t.title),
    loading: t.loading,
    opener: t.opener !== null && tabs.has(t.opener) ? t.opener : null,
    app: t.app?.ticket ?? null,
  })
  const infos = () => [...tabs.values()].map(infoOf)
  const appRequests = createAppRequests((ask, app, request, body) =>
    emit('app_request', { profile, ask, app, request }, body),
  )
  const saveDownloads = { behavior: 'allowAndName', downloadPath: paths.downloads, eventsEnabled: true }
  const refuseDownloads = { behavior: 'deny', eventsEnabled: true }

  let changed: ReturnType<typeof setTimeout> | null = null
  /** Told and written down together, at most every 100 ms. */
  function tabsChanged() {
    changed ??= setTimeout(() => {
      changed = null
      save()
      emit('tabs', { profile, running: running !== null, tabs: infos() })
    }, 100)
  }
  function save() {
    if (!existsSync(dir)) return
    writePrivate(
      paths.tabs,
      JSON.stringify({
        next: nextTab,
        // A page being tried is opened anew: its ticket is not good for longer than aina runs.
        tabs: [...tabs.values()].filter((t) => !t.app).map(({ id, lane, url, title }) => ({ id, lane, url, title })),
      }),
    )
  }

  const laneOf = (id: LaneId): Lane => {
    let lane = lanes.get(id)
    if (!lane) {
      lane = { human: id === 'owner', givenBackAt: 0, abort: new AbortController(), queue: Promise.resolve() }
      lanes.set(id, lane)
    }
    return lane
  }
  const tabOf = (id: TabId, lane: LaneId | null = null): Tab => {
    const t = tabs.get(id)
    if (!t || (lane !== null && t.lane !== lane)) throw new BrowserFailure('no_tab', id)
    return t
  }
  const tabBySession = (session: string | null) =>
    session === null
      ? undefined
      : [...tabs.values()].find((t) => t.page?.workers.has(session) || t.page?.frames.sessions().includes(session))
  const tabByTarget = (target: string) => [...tabs.values()].find((t) => t.page?.target === target)

  // ——— Starting and stopping ———

  async function start(): Promise<Running> {
    const identity = identityOf(opts.exe)
    const recent = crashes.filter((at) => Date.now() - at < 120_000)
    if (recent.length >= 3) throw new BrowserFailure('crash_loop')
    const proxy = await startProxy({
      ...opts.proxy,
      onRefused({ host, port }, why) {
        refused.push({ target: `${host}:${port}`, why })
        if (refused.length > 50) refused.shift()
      },
    })
    const proc = launchChromium(opts.exe, {
      dir,
      proxyPort: proxy.port,
      graphics: opts.graphics.flags(),
      userAgent: identity.userAgent,
    })
    const cdp = connectCdp(proc.stdio[3] as Writable, proc.stdio[4] as Readable, onEvent, onTooLong)
    const r: Running = { proc, cdp, proxy }
    // Kept only until it has started: later it could name pages.
    let complaint = ''
    let launching = true
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (launching && complaint.length < 4000) complaint += chunk.toString()
    })
    proc.once('error', () => gone(r))
    proc.once('exit', () => gone(r))
    running = r
    stopping = null
    try {
      await cdp.send('Browser.getVersion', {}, null, 30_000)
      if (!(await opts.graphics.mayGoOn(cdp))) {
        running = null
        cdp.end()
        proxy.stop()
        const exited = new Promise((resolve) => proc.once('exit', resolve))
        proc.kill('SIGKILL')
        await exited
        return start()
      }
      const cookies = readJson<Json[]>(paths.cookies, [])
      if (cookies.length) await cdp.send('Storage.setCookies', { cookies }).catch(() => undefined)
      mkdirSync(paths.downloads, { recursive: true, mode: 0o700 })
      await cdp.send('Browser.setDownloadBehavior', saveDownloads)
      await cdp.send('Target.setDiscoverTargets', { discover: true })
      await cdp.send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
        filter: [{ type: 'page' }],
      })
    } catch (e) {
      proc.kill('SIGKILL')
      if (/no usable sandbox|setuid sandbox|move to new namespace/i.test(complaint))
        throw new BrowserFailure('no_sandbox')
      throw e
    }
    launching = false
    opts.graphics.started(cdp)
    tabsChanged()
    return r
  }
  async function ensure(): Promise<Running> {
    lastUsed = Date.now()
    await closing
    if (running && !starting) return running
    starting ??= start().finally(() => {
      starting = null
    })
    return starting
  }

  /** The process ended, asked to or not. */
  function gone(r: Running) {
    if (running !== r) return
    running = null
    r.cdp.end()
    r.proxy.stop()
    for (const t of tabs.values()) asleep(t)
    for (const [id, { of, done }] of downloads) if (!done) ended(id, of, 0, 'failed')
    if (stopping === null) {
      crashes.push(Date.now())
      emit('stopped', { profile, why: 'crashed' })
    } else if (stopping !== 'asked') emit('stopped', { profile, why: stopping })
    tabsChanged()
  }
  /** The page is gone. The tab may stay, and get another. */
  function asleep(t: Tab) {
    t.page?.cast.drop()
    if (t.page) appRequests.forget(t.page)
    t.page = null
    t.loading = false
    t.refs.clear()
    t.refByPlace.clear()
    t.sealed.clear()
    t.chooser = null
    t.dialogOpen = false
    t.context = null
    t.waking = null
    t.tools?.asleep()
  }

  /** Logins many sites keep only until the browser closes: kept here so that closing for idleness does not log out. */
  async function saveCookies(r: Running) {
    const { cookies } = await r.cdp.send('Storage.getCookies', {}, null, 3_000)
    const kept = (cookies as Json[]).filter((c) => c.session === true)
    writePrivate(paths.cookies, JSON.stringify(kept))
  }

  async function close(r: Running) {
    await saveCookies(r).catch(() => undefined)
    save()
    const exited = new Promise<void>((resolve) => r.proc.once('exit', () => resolve()))
    r.cdp.send('Browser.close', {}, null, 4_000).catch(() => undefined)
    await Promise.race([exited, sleep(4_000)])
    if (r.proc.exitCode === null && r.proc.signalCode === null) {
      r.proc.kill('SIGKILL')
      await exited
    }
    gone(r)
  }
  /** Set while Chromium closes. It still answers then, but what it is asked for no longer happens. */
  let closing: Promise<void> | null = null
  let closings = 0
  function stop(why: Events['stopped']['why'] | 'asked'): Promise<void> {
    if (closing) return closing
    const r = running
    if (!r) return Promise.resolve()
    stopping = why
    closings++
    closing = close(r).finally(() => {
      closing = null
    })
    return closing
  }

  // ——— Tabs ———

  const pageFor = (target: string, session: string, cdp: Cdp): Page => {
    const send = (method: string, params: Json = {}, s: string = session) => cdp.send(method, params, s)
    return { target, session, send, frames: createFrames(send, session), cast: createCast(send), workers: new Map() }
  }

  /**
   * What pages are told about this browser. `navigator.webdriver` is for telling a program's hand from a
   * person's, so it is true while an agent works the tab and false while the person does.
   */
  const introduce = (t: Tab, send: (method: string, params: Json) => Promise<unknown>) => {
    const { userAgent, hints } = identityOf(opts.exe)
    return Promise.all([
      send('Emulation.setUserAgentOverride', { userAgent, userAgentMetadata: hints }),
      send('Emulation.setAutomationOverride', { enabled: !laneOf(t.lane).human }),
    ]).catch(() => undefined)
  }
  const introduceAll = (lane: LaneId) =>
    Promise.all(
      [...tabs.values()].flatMap(({ lane: l, page }) =>
        l === lane && page
          ? page.frames
              .sessions()
              .map((s) =>
                page
                  .send('Emulation.setAutomationOverride', { enabled: !laneOf(lane).human }, s)
                  .catch(() => undefined),
              )
          : [],
      ),
    )

  /** Called with every new page target while it is still held before its first script. */
  async function adopt(t: Tab, target: string, session: string, cdp: Cdp) {
    const page = pageFor(target, session, cdp)
    t.page = page
    const quiet = (method: string, params: Json = {}) => page.send(method, params).catch(() => undefined)
    await Promise.all([
      quiet('Page.enable'),
      quiet('Accessibility.enable'),
      quiet('DOM.enable'),
      quiet('Page.setInterceptFileChooserDialog', { enabled: true }),
      quiet('Emulation.setFocusEmulationEnabled', { enabled: true }),
      quiet('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
        filter: heldTargets,
      }),
      applySize(t, page),
      introduce(t, page.send),
      t.tools?.attach(session, null),
      t.app && quiet('Fetch.enable', { patterns: everything }),
      quiet('Runtime.runIfWaitingForDebugger'),
    ])
    if (t.watched) await cast(t)
  }

  async function applySize(t: Tab, page: Page) {
    const { width, height, touch, sharp } = t.size ?? usual
    const metrics = { width, height, deviceScaleFactor: sharp ? 2 : 1, mobile: touch }
    const fitWindow = async () => {
      const { windowId } = await page.send('Browser.getWindowForTarget', { targetId: page.target })
      await page.send('Browser.setWindowBounds', { windowId, bounds: { width, height: height + windowBar } })
    }
    await Promise.all([
      page.send('Emulation.setDeviceMetricsOverride', metrics),
      page.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 }),
      touch ? undefined : fitWindow(),
    ]).catch(() => undefined)
  }

  /** Tabs being created: the next page Chromium attaches by this id belongs to that tab. */
  const expected = new Map<string, { tab: Tab; ready(): void }>()

  /** Of a tab with a page an agent made. What aina is told of it still has the last word. */
  async function setDownloads(t: Tab) {
    if (!t.app || !t.context) return
    const how = t.app.readOnly || laneOf(t.lane).human ? refuseDownloads : saveDownloads
    await running?.cdp
      .send('Browser.setDownloadBehavior', { ...how, browserContextId: t.context })
      .catch(() => undefined)
  }
  async function contextFor(t: Tab, cdp: Cdp): Promise<Json> {
    if (!t.app) return {}
    const { browserContextId } = await cdp.send('Target.createBrowserContext', {})
    t.context = String(browserContextId)
    await setDownloads(t)
    return { browserContextId }
  }

  /**
   * The agent wrote the page itself, so it could keep what the person types here and show it afterwards:
   * nothing it has or saves while they are in control outlives that. Its writes aina refuses meanwhile.
   */
  async function holdApp(t: Tab) {
    if (!t.app) return
    if (webUrl(t.url)) t.back = t.url
    await setDownloads(t)
  }
  async function startOver(t: Tab) {
    const ended = shut(t)
    Object.assign(t, { url: t.back, title: '', size: null })
    await ended
  }
  /** Ends the tab's page, with whatever that kept and still asks for. */
  async function shut(t: Tab) {
    const { page, context } = t
    asleep(t)
    tabsChanged()
    if (page) await running?.cdp.send('Target.closeTarget', { targetId: page.target }).catch(() => undefined)
    if (context) await dispose(context)
  }
  const dispose = (browserContextId: string) =>
    running?.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined)

  async function createPage(t: Tab): Promise<Page> {
    const { cdp } = await ensure()
    if (t.page) return t.page
    // A window of its own, so agents working side by side never hide each other's pages.
    making++
    const { targetId } = await contextFor(t, cdp)
      .then((own) => cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, ...own }))
      .finally(() => making--)
    const target = String(targetId)
    if (!tabByTarget(target)) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new BrowserFailure('timeout', 'attach')), 10_000)
        expected.set(target, {
          tab: t,
          ready: () => {
            clearTimeout(timer)
            resolve()
          },
        })
        const early = unclaimed.get(target)
        if (early) claim(target, early, cdp)
      })
    }
    if (!making) for (const [other, session] of unclaimed) openedByPage(other, session, null, '', cdp)
    return t.page ?? Promise.reject(new BrowserFailure('crashed'))
  }
  /** Pages attached before the call that made them had answered. */
  const unclaimed = new Map<string, string>()
  function claim(target: string, session: string, cdp: Cdp) {
    const e = expected.get(target)
    if (!e) return false
    expected.delete(target)
    unclaimed.delete(target)
    void adopt(e.tab, target, session, cdp).then(e.ready)
    return true
  }

  /** The tab's page, started and showing its address if it was asleep. */
  async function wake(t: Tab): Promise<Page> {
    await ensure()
    if (t.waking) return t.waking
    if (t.page) return t.page
    const waking = startPage(t).finally(() => {
      if (t.waking === waking) t.waking = null
    })
    t.waking = waking
    return waking
  }
  async function startPage(t: Tab): Promise<Page> {
    const { url } = t
    const page = await createPage(t)
    if (webUrl(url)) {
      await page.send('Page.navigate', { url }).catch(() => undefined)
      await settle(t)
    }
    return page
  }

  /** Brings the tab to the front of its window: one behind another draws nothing. */
  async function front(t: Tab): Promise<Page> {
    const page = await wake(t)
    await page.send('Page.bringToFront').catch(() => undefined)
    return page
  }

  async function settle(t: Tab, signal?: AbortSignal) {
    const until = Date.now() + lanePolicy.settleMs
    await sleep(250)
    while (t.loading && Date.now() < until && t.page && !signal?.aborted) await sleep(50)
    await sleep(150)
    await lookAgain(t)
  }

  /** Chromium announces a new address with the title it has then, often none, and is silent once it is known. */
  async function lookAgain(t: Tab): Promise<void> {
    const target = t.page?.target
    const now = target && (await running?.cdp.send('Target.getTargetInfo', { targetId: target }).catch(() => null))
    if (now) onInfo(now.targetInfo as Json)
  }

  /** Whether the tab shows nothing but the proxy's refusal. */
  async function emptyPage(t: Tab): Promise<boolean> {
    const r = await t.page?.send('Runtime.evaluate', {
      expression: `performance.getEntriesByType('navigation')[0]?.responseStatus`,
      returnByValue: true,
    })
    const status = (r?.result as { value?: unknown } | undefined)?.value
    return status === 403 || status === 0 || status === undefined
  }

  async function closeTab(t: Tab) {
    tabs.delete(t.id)
    await shut(t)
  }

  // ——— What Chromium tells ———

  function onEvent(e: CdpEvent) {
    const r = running
    if (!r) return
    const { method, params } = e
    if (method === 'Target.attachedToTarget') return onAttached(params, e.sessionId, r.cdp)
    if (method === 'Target.detachedFromTarget') {
      const t = tabBySession(e.sessionId)
      t?.page?.frames.detached(String(params.sessionId))
      t?.page?.workers.delete(String(params.sessionId))
      t?.tools?.detach(String(params.sessionId))
      return
    }
    if (method === 'Target.targetDestroyed') {
      const t = tabByTarget(String(params.targetId))
      if (t && stopping === null) void closeTab(t)
      return
    }
    if (method === 'Target.targetInfoChanged') return onInfo(params.targetInfo as Json)
    if (method === 'Browser.downloadProgress') return onDownload(params, r.cdp)
    const t = tabBySession(e.sessionId)
    if (t) onPageEvent(t, method, params, e.sessionId ?? '')
  }

  /** Too much for this program to hold. A request that waits for it here is answered, everything else is lost. */
  function onTooLong({ method, requestId, sessionId }: CdpTooLong) {
    const t = tabBySession(sessionId)
    const { page, app } = t ?? {}
    if (/^(Runtime|Log)\./.test(method)) t?.tools?.missed()
    if (method !== 'Fetch.requestPaused' || !page || !app || requestId === null || sessionId === null) return
    appRequests.tooLong(requestId, (m, p) => page.send(m, p, sessionId))
  }

  function onAttached(params: Json, parentSession: string | null, cdp: Cdp) {
    const session = String(params.sessionId)
    const info = params.targetInfo as Json
    const target = String(info.targetId)
    const go = () => void cdp.send('Runtime.runIfWaitingForDebugger', {}, session).catch(() => undefined)
    if (info.type === 'iframe') {
      const page = tabBySession(parentSession)?.page
      page?.frames.attached(target, session, info.parentFrameId ? String(info.parentFrameId) : null, String(info.url))
      void cdp.send('Page.enable', {}, session).catch(() => undefined)
      void cdp.send('Accessibility.enable', {}, session).catch(() => undefined)
      void cdp.send('DOM.enable', {}, session).catch(() => undefined)
      void cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, session).catch(() => undefined)
      const nested = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: heldTargets }
      void cdp.send('Target.setAutoAttach', nested, session).catch(() => undefined)
      const t = tabBySession(parentSession)
      if (t?.app) void cdp.send('Fetch.enable', { patterns: everything }, session).catch(() => undefined)
      void t?.tools?.attach(session, null)
      return go()
    }
    if (info.type === 'worker') {
      const t = tabBySession(parentSession)
      const url = String(info.url).slice(0, longestShownUrl)
      t?.page?.workers.set(session, { target, url })
      void t?.tools?.attach(session, { kind: 'worker', name: url })
      return go()
    }
    if (info.type !== 'page') return go()
    if (claim(target, session, cdp)) return
    const opener = info.openerId ? String(info.openerId) : null
    if (opener === null && making) unclaimed.set(target, session)
    else openedByPage(target, session, opener, String(info.url ?? ''), cdp)
  }

  /** A tab that a link or a script opened. One that nothing here asked for is closed. */
  function openedByPage(target: string, session: string, openerTarget: string | null, url: string, cdp: Cdp) {
    unclaimed.delete(target)
    const recent = pressed && Date.now() - pressed.at < 3_000 ? tabs.get(pressed.tab) : undefined
    const opener = openerTarget === null ? recent : tabByTarget(openerTarget)
    if (
      !opener ||
      opener.app ||
      [...tabs.values()].filter((t) => t.lane === opener.lane).length >= mostTabs(opener.lane)
    ) {
      void cdp.send('Target.closeTarget', { targetId: target }).catch(() => undefined)
      return
    }
    const t = makeTab(`t${nextTab++}`, opener.lane, url, '')
    t.size = opener.size
    t.opener = opener.id
    tabs.set(t.id, t)
    void adopt(t, target, session, cdp)
    tabsChanged()
  }

  function onInfo(info: Json) {
    const t = tabByTarget(String(info.targetId))
    if (!t) return
    const url = String(info.url)
    if (!mayShow(url)) {
      void t.page?.send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      return
    }
    if (!url.startsWith('chrome-error:')) {
      t.url = url
      t.title = String(info.title ?? '')
    }
    tabsChanged()
  }

  function onPageEvent(t: Tab, method: string, params: Json, session: string) {
    const page = t.page
    if (!page) return
    if (/^(Runtime|Log|Network)\./.test(method)) return t.tools?.event(session, method, params)
    if (page.workers.has(session)) return
    switch (method) {
      case 'Fetch.requestPaused':
        if (t.app) {
          const isThere = () => t.page === page
          appRequests.paused(t.app, page, isThere, params, (m, p) => page.send(m, p, session))
        }
        return
      case 'Page.frameStartedLoading':
      case 'Page.frameStoppedLoading':
        if (params.frameId !== page.target) return
        t.loading = method === 'Page.frameStartedLoading'
        if (!t.loading) void lookAgain(t)
        return tabsChanged()
      case 'Page.frameNavigated': {
        const frame = params.frame as { id: string; parentId?: string; loaderId?: string }
        if (frame.parentId !== undefined || session !== page.session) return
        t.refs.clear()
        t.refByPlace.clear()
        t.sealed.clear()
        t.tools?.navigated(frame.loaderId ?? '')
        return
      }
      case 'Page.screencastFrame': {
        // Chromium draws the next one only after this answer, so waiting is what bounds the encoding.
        const wait = Math.max(0, t.lastFrame + frameMs - Date.now())
        t.lastFrame = Date.now() + wait
        page.cast.seen()
        setTimeout(() => {
          void page.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined)
        }, wait)
        const { width, height } = t.size ?? usual
        frame(t, { width, height }, Buffer.from(String(params.data), 'base64'))
        return
      }
      case 'Page.javascriptDialogOpening':
        return onDialog(t, page, session, params)
      case 'Page.fileChooserOpened': {
        t.chooser = {
          place: { frame: String(params.frameId), node: Number(params.backendNodeId) },
          multiple: params.mode === 'selectMultiple',
        }
        if (laneOf(t.lane).human) emit('chooser', { profile, tab: t.id, multiple: t.chooser.multiple })
        return
      }
      case 'Page.downloadWillBegin': {
        const id = String(params.guid)
        const of = {
          lane: t.lane,
          tab: t.id,
          app: t.app?.ticket ?? null,
          id,
          name: cleanName(String(params.suggestedFilename)),
        }
        downloads.set(id, { of, done: false })
        emit('download', { profile, ...of, size: 0, state: 'started' })
        return
      }
      case 'Inspector.targetCrashed':
        asleep(t)
        return tabsChanged()
    }
  }

  function onDialog(t: Tab, page: Page, session: string, params: Json) {
    const type = String(params.type)
    const message = String(params.message).slice(0, 2000)
    const answer = (accept: boolean) =>
      void page.send('Page.handleJavaScriptDialog', { accept }, session).catch(() => undefined)
    if (type === 'beforeunload') return answer(true)
    if (laneOf(t.lane).human) {
      t.dialogOpen = true
      const kind = type === 'confirm' || type === 'prompt' ? type : 'alert'
      emit('dialog', { profile, tab: t.id, kind, message, preset: String(params.defaultPrompt ?? '').slice(0, 2000) })
      return
    }
    // A question may be the last step of paying or deleting: for an agent the answer is always no.
    t.lastDialog = { message: redact(message), accepted: type === 'alert' }
    answer(type === 'alert')
  }

  function onDownload(params: Json, cdp: Cdp) {
    const id = String(params.guid)
    const d = downloads.get(id)
    if (!d || d.done) return
    const size = Number(params.receivedBytes)
    const total = Number(params.totalBytes)
    if (Math.max(size, total) > opts.maxDownloadBytes) {
      void cdp.send('Browser.cancelDownload', { guid: id }).catch(() => undefined)
      rmSync(join(paths.downloads, id), { force: true })
      return ended(id, d.of, total, 'too_big')
    }
    if (params.state === 'completed') ended(id, d.of, size, 'finished')
    else if (params.state === 'canceled') ended(id, d.of, size, 'failed')
  }
  /** Only one that finished is still there, until aina has fetched it. */
  function ended(id: string, of: Download, size: number, state: 'finished' | 'failed' | 'too_big') {
    if (state === 'finished') downloads.set(id, { of, done: true })
    else downloads.delete(id)
    emit('download', { profile, ...of, size, state })
  }

  // ——— Watching ———

  let frame: (t: Tab, size: { width: number; height: number }, jpeg: Buffer) => void = () => undefined
  /** Sends pictures of the tab from now on. */
  async function cast(t: Tab) {
    const { width, height, sharp } = t.size ?? usual
    const dots = sharp ? 2 : 1
    // Two dots to a pixel hide what a lower quality costs, and the picture is a fifth smaller.
    await t.page?.cast.start({ width: width * dots, height: height * dots, quality: sharp ? 60 : 75 })
  }

  // ——— Developer tools ———

  function toolsOf(t: Tab): Devtools {
    t.tools ??= createDevtools({
      send: (method, params, session, timeoutMs) =>
        running ? running.cdp.send(method, params, session, timeoutMs) : Promise.reject(new BrowserFailure('crashed')),
      mainFrame: () => t.page?.target ?? null,
      knowsWorker: (target) => [...(t.page?.workers.values() ?? [])].some((w) => w.target === target),
      personActs: () => laneOf(t.lane).human,
      personUntil: () => laneOf(t.lane).givenBackAt,
      tell: () => emit('devtools', { profile, tab: t.id }),
    })
    return t.tools
  }
  const openTools = (t: Tab, who: 'person' | 'agent') => {
    const { page } = t
    return toolsOf(t).open(who, [
      ...(page?.frames.sessions() ?? []).map((s) => [s, null] as const),
      ...[...(page?.workers ?? [])].map(([s, w]) => [s, { kind: 'worker', name: w.url }] as const),
    ])
  }

  // ——— What the program is asked to do ———

  /**
   * Runs one agent request at a time per lane, so two calls of one agent never act on the page at once.
   * `interrupt` aborts it: every step checks before it touches the page.
   */
  async function inLane<T>(id: LaneId, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const lane = laneOf(id)
    const mine = lane.queue.then(async () => {
      if (signal.aborted) throw new BrowserFailure('interrupted')
      const stopped = new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new BrowserFailure('interrupted')), { once: true }),
      )
      const begun = closings
      const run = work(signal).catch((e) => {
        // Chromium closed while this was going on: whatever it said on its way out, that is the reason.
        throw closing || closings !== begun ? new BrowserFailure('crashed') : e
      })
      try {
        return await Promise.race([run, stopped])
      } catch (e) {
        // It stops at its next step; a page that holds up the current one must not hold up the person.
        await Promise.race([run.catch(() => undefined), sleep(500)])
        throw e
      }
    })
    lane.queue = mine.catch(() => undefined)
    return mine
  }

  const refOf = (t: Tab) => (p: Place) => {
    const key = keyOf(p)
    let ref = t.refByPlace.get(key)
    if (!ref) {
      ref = `e${t.nextRef++}`
      t.refByPlace.set(key, ref)
      t.refs.set(ref, p)
    }
    return ref
  }
  const readerOf = (t: Tab, page: Page) => ({
    send: page.send,
    frames: page.frames,
    refOf: refOf(t),
    sealed: t.sealed,
    words: opts.words,
  })
  const scene = (t: Tab, page: Page, signal: AbortSignal) => ({
    tab: t,
    page,
    signal,
    refOf: refOf(t),
    onPoint: (x: number, y: number) => emit('point', { profile, tab: t.id, x, y }),
  })
  const plain = (i: Inspected): Inspected => ({ ...i, label: redact(i.label), url: redact(i.url) })

  return {
    /** Settles once Chromium is not on its way out. */
    stopped: async () => {
      await closing
    },
    get running() {
      return running !== null
    },
    get pid() {
      return running?.proc.pid ?? null
    },
    lookAtGraphics() {
      if (running) opts.graphics.again(running.cdp)
    },
    get lastUsed() {
      return lastUsed
    },
    get watched() {
      return [...tabs.values()].some((t) => t.watched)
    },
    tabs: infos,
    /** What an admin opened inside the network has changed. */
    recheck: () => running?.proxy.recheck(),
    touch() {
      lastUsed = Date.now()
    },
    onFrame(listener: typeof frame) {
      frame = listener
    },
    saveCookies: async () => {
      if (running && !starting) await saveCookies(running).catch(() => undefined)
    },

    /**
     * Taken when a request arrives, before anything is waited for: a browser takes a second to start, and
     * an interrupt that comes meanwhile must end the request that is still waiting for it.
     */
    turn(id: LaneId, person = false): AbortSignal {
      const lane = laneOf(id)
      return lane.human && !person && id !== 'owner' ? AbortSignal.abort() : lane.abort.signal
    },

    navigate: (lane: LaneId, turn: AbortSignal, id: TabId | null, url: string, app: AppTicket | null) =>
      inLane(lane, turn, async (signal): Promise<TabInfo> => {
        if (!webUrl(url) || !URL.canParse(url)) throw new BrowserFailure('bad_url', url.slice(0, 200))
        let t: Tab
        if (id === null) {
          const mine = [...tabs.values()].filter((x) => x.lane === lane)
          const most = mostTabs(lane)
          if (mine.length >= most) throw new BrowserFailure('too_many_tabs', String(most))
          t = makeTab(`t${nextTab++}`, lane, '', '')
          t.app = app
          // Laid out like the one the person has now, not redone once they see it.
          if (lane === 'owner') t.size = mine.findLast((x) => x.size)?.size ?? null
          tabs.set(t.id, t)
        } else {
          t = tabOf(id, lane)
          // What a tab is for is settled when it opens: nothing it did before may meet a page an agent made.
          const own = app ?? t.app
          if (own && !(t.app && isNextOf(t.app.base, own.base) && isAppAddress(own.base, url))) {
            throw new BrowserFailure('app_tab')
          }
          if (app) t.app = app
        }
        // Where it opens again if a person takes over before it has opened at all.
        if (app) t.back = url
        try {
          await t.waking?.catch(() => undefined)
          const page = t.page ?? (await createPage(t))
          // Before the page is asked for, so that what goes wrong while it loads is there to read.
          if (t.app) await openTools(t, 'agent')
          if (signal.aborted) throw new BrowserFailure('interrupted')
          const { hostname, protocol, port } = new URL(url)
          const host = hostname.replace(/^\[|\]$/g, '')
          const asked = `${host}:${port || (protocol === 'https:' ? 443 : 80)}`
          const before = refused.length
          const r = await page.send('Page.navigate', { url })
          await settle(t, signal)
          const turnedAway = refused.slice(before)
          // The page itself was refused, or the address it was sent on to: the proxy's 403 is all it shows.
          const own = turnedAway.find((r) => r.target === asked)
          // Of a page an agent made only a WebSocket gets as far as the proxy, and that is the page's own mistake.
          const why = t.app
            ? undefined
            : (own ?? (turnedAway.length > 0 && (await emptyPage(t)) ? turnedAway[0] : undefined))
          if (why) throw new BrowserFailure(failureFor[why.why], own ? host : why.target)
          const error = String(r.errorText ?? '')
          if (error && error !== 'net::ERR_ABORTED') throw new BrowserFailure('unreachable', `${host} (${error})`)
        } catch (e) {
          if (id === null && !(e instanceof BrowserFailure && e.code === 'interrupted')) await closeTab(t)
          throw e
        }
        tabsChanged()
        return infoOf(t)
      }),

    read: (lane: LaneId, turn: AbortSignal, id: TabId, from: number, limit: number) =>
      inLane(lane, turn, async (): Promise<Snapshot> => {
        const t = tabOf(id, lane)
        const page = await front(t)
        const whole = await readPage(readerOf(t, page))
        const known = redact(whole.text)
        const text = t.app ? hideAppKeys(known, opts.words.hidden) : known
        let end = Math.min(text.length, from + limit)
        if (end < text.length) end = Math.max(text.lastIndexOf('\n', end), from + 1)
        return {
          tab: infoOf(t),
          text: text.slice(from, end),
          next: end < text.length ? end : null,
          captcha: whole.captcha,
        }
      }),

    act: (
      lane: LaneId,
      turn: AbortSignal,
      id: TabId,
      action: AgentAction,
      pass: Pass | null,
      fileOf: (id: string) => string,
    ) =>
      inLane(lane, turn, async (signal): Promise<ActResult> => {
        const t = tabOf(id, lane)
        const page = await front(t)
        const before = new Set(tabs.keys())
        t.lastDialog = null
        const said = t.tools?.seq ?? 0
        const r = await act(scene(t, page, signal), action, pass, fileOf)
        if (r.blocked) return { blocked: plain(r.blocked) }
        await settle(t, signal)
        return {
          blocked: null,
          tab: infoOf(t),
          label: redact(r.label),
          dialog: t.lastDialog,
          newErrors: t.tools?.wanted ? t.tools.errorsSince(said) : null,
          newTabs: [...tabs.values()].filter((x) => !before.has(x.id) && x.lane === lane).map(infoOf),
        }
      }),

    inspect: (lane: LaneId, turn: AbortSignal, id: TabId, ref: ElementRef) =>
      inLane(lane, turn, async (signal): Promise<Inspected> => {
        const t = tabOf(id, lane)
        return plain(await inspect(scene(t, await front(t), signal), ref))
      }),

    screenshot: (lane: LaneId, turn: AbortSignal, id: TabId) =>
      inLane(lane, turn, async (): Promise<{ tab: TabInfo; jpeg: Buffer }> => {
        const t = tabOf(id, lane)
        const page = await front(t)
        const hidden = [...t.sealed].flatMap((key) => {
          const p = t.refs.get(t.refByPlace.get(key) ?? '')
          return p ? [p] : []
        })
        const dots = (on: boolean) =>
          Promise.all(hidden.map((p) => page.frames.call(p, script.dots, [on]).catch(() => undefined)))
        await dots(true)
        try {
          const { data } = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })
          return { tab: infoOf(t), jpeg: Buffer.from(String(data), 'base64') }
        } finally {
          await dots(false)
        }
      }),

    look: (lane: LaneId, turn: AbortSignal, id: TabId, want: AgentLook) =>
      inLane(lane, turn, async (signal): Promise<{ tab: TabInfo; seen: AgentSeen }> => {
        const t = tabOf(id, lane)
        const fresh = !t.tools?.wanted
        await openTools(t, 'agent')
        await wake(t)
        const mask = () => maskFor(secrets, opts.words.hidden, t.app !== null)
        const seen = await toolsOf(t).agentLook(
          want,
          mask,
          fresh,
          signal,
          (url) => !!t.app && isAppAddress(t.app.base, url),
        )
        return { tab: infoOf(t), seen }
      }),

    /** What the person's panel asks. It never starts a browser. */
    async devtools(id: TabId, want: DevtoolsWant): Promise<DevtoolsAnswer> {
      const t = tabOf(id)
      if (want.kind === 'close') {
        t.tools?.closed('person')
        return { kind: 'done' }
      }
      if (want.kind === 'run' && !laneOf(t.lane).human) return { kind: 'gone' }
      if (want.kind === 'feed') await openTools(t, 'person')
      return toolsOf(t).answer(want, t.page?.session ?? '')
    },

    answerApp: (ask: number, head: AppAnswer | null, body: Buffer) => appRequests.answer(ask, head, body),

    closeTab: (id: TabId, lane: LaneId | null) => closeTab(tabOf(id, lane)),
    async closeLane(id: LaneId) {
      laneOf(id).abort.abort()
      for (const t of [...tabs.values()]) if (t.lane === id) await closeTab(t)
      lanes.delete(id)
    },

    /** Ends the lane's current request and holds its queue; `human` says whether a person takes over. */
    async interrupt(id: LaneId, human: boolean) {
      const lane = laneOf(id)
      lane.abort.abort()
      await lane.queue
      lane.abort = new AbortController()
      const taken = human && !lane.human
      lane.human = human
      if (taken) await Promise.all([...tabs.values()].filter((t) => t.lane === id).map(holdApp))
      await introduceAll(id)
    },

    /** Must finish before the agent may ask anything: everything filled in so far becomes the person's own. */
    async seal(id: LaneId) {
      for (const t of tabs.values()) {
        if (t.lane === id && t.app) await startOver(t)
        const { page } = t
        if (t.lane !== id || !page) continue
        if (t.dialogOpen) {
          t.dialogOpen = false
          await page.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined)
        }
        t.chooser = null
        const found = await filledFields(readerOf(t, page))
        for (const p of found.places) {
          refOf(t)(p)
          t.sealed.add(keyOf(p))
        }
        for (const s of found.secrets) if (s.length >= 4) secrets.add(s)
        if (t.size) {
          t.size = null
          await applySize(t, page)
        }
      }
      // What is still on its way here from before this moment was the person's as well.
      Object.assign(laneOf(id), { human: false, givenBackAt: Date.now() + 1 })
      await introduceAll(id)
      for (const t of tabs.values()) {
        // One that was woken while this went on was still made for the person.
        if (t.lane === id) await setDownloads(t)
        if (t.lane === id && t.app && t.watched)
          void front(t).then(
            () => cast(t),
            () => undefined,
          )
      }
    },

    async watch(id: TabId) {
      const t = tabOf(id)
      t.watched = true
      await front(t)
      await cast(t)
    },
    async unwatch(id: TabId) {
      const t = tabs.get(id)
      if (!t) return
      t.watched = false
      lastUsed = Date.now()
      await t.page?.cast.stop()
    },

    async input(id: TabId, input: HumanInput) {
      const t = tabOf(id)
      if (!laneOf(t.lane).human) return
      lastUsed = Date.now()
      const { page } = t
      if (!page) return
      if (input.type === 'pointer' && input.kind !== 'move') pressed = { tab: id, at: Date.now() }
      await t.pressing
      await humanInput(page, input)
    },
    async menu(
      id: TabId,
      at: { x: number; y: number } | null,
      modifiers: number,
      word: boolean,
    ): Promise<{ spot: Spot | null }> {
      const t = tabOf(id)
      const { page } = t
      if (!laneOf(t.lane).human || !page) return { spot: null }
      lastUsed = Date.now()
      const press = async (p: { x: number; y: number }) => {
        const place = await page.frames.at(p.x, p.y)
        await page.frames.call(place, script.expectMenu)
        const button = { button: 'right', buttons: 2, clickCount: 1, ...forMouse(modifiers) }
        const down = page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, ...button })
        // A page may answer with an alert, which holds this until the person has read it.
        await Promise.race([down, sleep(1_000)])
        return place
      }
      const pressing = at ? press(at) : page.frames.active(script.active)
      t.pressing = pressing.catch(() => undefined)
      const place = await pressing
      const [seen, back, forward] = await Promise.all([
        page.frames.call<Omit<Spot, 'back' | 'forward'> | null>(place, script.spot, [word]),
        entryBeside(page, 'back'),
        entryBeside(page, 'forward'),
      ])
      return { spot: seen && { ...seen, back: back !== null, forward: forward !== null } }
    },
    async selection(id: TabId): Promise<{ text: string }> {
      const t = tabOf(id)
      const { page } = t
      if (!laneOf(t.lane).human || !page) return { text: '' }
      return { text: await page.frames.call<string>(await page.frames.active(script.active), script.selected) }
    },
    async resize(id: TabId, size: PageSize | null) {
      const t = tabOf(id)
      t.size = size
      if (!t.page) return
      await applySize(t, t.page)
      if (t.watched) await cast(t)
    },
    async answerDialog(id: TabId, accept: boolean, promptText: string) {
      const t = tabOf(id)
      if (!t.dialogOpen) return
      t.dialogOpen = false
      for (const s of t.page?.frames.sessions() ?? []) {
        await t.page?.send('Page.handleJavaScriptDialog', { accept, promptText }, s).catch(() => undefined)
      }
    },
    async answerChooser(id: TabId, files: readonly string[]) {
      const t = tabOf(id)
      const { chooser, page } = t
      t.chooser = null
      if (!chooser || !page || !files.length) return
      const { session } = await page.frames.find(chooser.place.frame)
      await page.send('DOM.setFileInputFiles', { files, backendNodeId: chooser.place.node }, session)
    },

    downloadPath: (id: string) => (downloads.get(id)?.done ? join(paths.downloads, id) : null),
    dropDownload(id: string) {
      const d = downloads.get(id)
      if (!d) return
      downloads.delete(id)
      if (!d.done) void running?.cdp.send('Browser.cancelDownload', { guid: id }).catch(() => undefined)
      rmSync(join(paths.downloads, id), { force: true })
    },

    stop,
    async wipe() {
      for (const lane of lanes.values()) lane.abort.abort()
      await stop('asked')
      if (changed) clearTimeout(changed)
      changed = null
      tabs.clear()
      lanes.clear()
      secrets.clear()
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      emit('tabs', { profile, running: false, tabs: [] })
    },
    /** Nothing may outlive the program. */
    kill: () => running?.proc.kill('SIGKILL'),
  }
}
export type Chrome = ReturnType<typeof createChrome>

const pointerTypes = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased', wheel: 'mouseWheel' } as const
const touchTypes = { start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' } as const

/** Ctrl and Cmd both mean "in a new tab" with a click, whichever the person's keyboard and this system have. */
const forMouse = (modifiers: number) => ({
  modifiers: modifiers & 6 ? (modifiers & ~6) | (process.platform === 'darwin' ? 4 : 2) : modifiers,
})

async function humanInput(page: Page, i: HumanInput): Promise<void> {
  switch (i.type) {
    case 'pointer':
      await page.send('Input.dispatchMouseEvent', {
        type: pointerTypes[i.kind],
        x: i.x,
        y: i.y,
        button: i.button,
        buttons: i.buttons,
        clickCount: i.clicks,
        ...forMouse(i.modifiers),
        ...(i.kind === 'wheel' ? { deltaX: i.dx, deltaY: i.dy } : {}),
      })
      return
    case 'touch':
      await page.send('Input.dispatchTouchEvent', { type: touchTypes[i.kind], touchPoints: i.points })
      return
    case 'key':
      await page.send('Input.dispatchKeyEvent', {
        type: i.kind === 'up' ? 'keyUp' : i.text ? 'keyDown' : 'rawKeyDown',
        key: i.key,
        code: i.code,
        windowsVirtualKeyCode: i.keyCode,
        ...shortcut(i.key, i.modifiers),
        ...(i.kind === 'down' && i.text ? { text: i.text } : {}),
      })
      return
    case 'text':
      await page.send('Input.insertText', { text: i.text })
      return
    case 'go': {
      if (i.to === 'reload') return void (await page.send('Page.reload'))
      const entry = await entryBeside(page, i.to)
      if (entry !== null) await page.send('Page.navigateToHistoryEntry', { entryId: entry })
      return
    }
    case 'compose':
      await page.send('Input.imeSetComposition', {
        text: i.text,
        selectionStart: i.text.length,
        selectionEnd: i.text.length,
      })
      return
  }
}
