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
import type { TabSize } from '../core/browse'
import { type FindStep, type Found, longest, type SiteChange } from '../core/browse-view'
import { cleanName } from '../core/filename'
import type { Refusal } from '../core/reach'
import { movedBefore, placed } from '../core/tab-row'
import type { Policy } from '../programs/dial'
import { type ProxyOptions, type ProxyServer, startProxy } from '../programs/proxy'
import { act, entryBeside, inspect, shortcut } from './acting'
import { type AppAnswer, type AppTicket, createAppRequests } from './app-requests'
import { type Cast, createCast } from './cast'
import { type Cdp, type CdpEvent, type CdpTooLong, connectCdp, type Json } from './cdp'
import { createContents } from './contents'
import { covered } from './covering'
import { createDevtools, type Devtools } from './devtools'
import { maskFor } from './devtools-mask'
import type { AgentLook, AgentSeen, DevtoolsAnswer, DevtoolsWant } from './devtools-types'
import { createDots } from './dots'
import { createFind } from './find'
import { createFrames, type Frames, isolatedWorld, type Place } from './frames'
import type { Graphics } from './graphics'
import { eased, underBinding, underFrom, underMs, underScript, wheelSaid } from './hover'
import { createIcons, type IconKey, type Painter } from './icons'
import { jpegSize } from './image'
import { identityOf, launchChromium, narrowestWindow, viewport, windowBar } from './launch'
import { createOutside, type Outside } from './outside'
import { createPlaces, keptAddress } from './places'
import { createPressGuard, type PressGuard } from './press-guard'
import {
  type ActResult,
  type AgentAction,
  BrowserFailure,
  type Dots,
  type ElementRef,
  type EventName,
  type Events,
  type FailureCode,
  type HumanInput,
  type Inspected,
  type LaneId,
  type PageSize,
  type Pass,
  type Pointer,
  type Sites,
  type Snapshot,
  type Spot,
  type TabId,
  type TabInfo,
} from './protocol'
import { filledFields, keyOf, readPage } from './reading'
import { guardListens, longestLabel, script } from './script'
import { cut } from './shown'
import { createTravel, type Whereabouts, webUrl, whereabouts } from './travel'
import { createTurnedAway, type NoWay, targetOf } from './trouble'
import { createWheel, type Wheel } from './wheel'
import { createZooms, siteOf } from './zooms'

/** The running side of a tab. */
export type Page = {
  readonly target: string
  readonly session: string
  readonly frames: Frames
  readonly cast: Cast
  readonly guard: PressGuard
  readonly find: ReturnType<typeof createFind>
  readonly wheel: Wheel
  /** By session. Only the developer tools listen to them. */
  readonly workers: Map<string, { readonly target: string; readonly url: string }>
  /** Of a page an agent made: what asks sites in its place. There once it has been let to one. */
  outside: Promise<Blank & { readonly is: Outside }> | null
  readonly send: (method: string, params?: Json, session?: string, timeoutMs?: number) => Promise<Json>
}
export type Tab = Readonly<Whereabouts> & {
  readonly id: TabId
  readonly lane: LaneId
  page: Page | null
  /** Element numbers. They keep counting for as long as the tab lives, so an old one never means a new element. */
  readonly refs: Map<ElementRef, Place>
  readonly refByPlace: Map<string, ElementRef>
  nextRef: number
  /** Fields a person filled in. Their contents are never read out to an agent. */
  readonly sealed: Set<string>
  /** For the agent. */
  layout: TabSize
  /** For the person who has it. null: as the agent has it. */
  size: PageSize | null
  /** Whoever watches cannot keep up: fewer pictures of it, and sharp ones only once it stands. */
  light: boolean
  /** For a screen with two dots to a pixel. */
  readonly dots: ReturnType<typeof createDots>
  /** What the pictures were last asked to have. */
  castDots: Dots
  /** Until the page may stand still. */
  looking: ReturnType<typeof setTimeout> | null
  opener: TabId | null
  /** The right button is going down: what comes after it waits until the page has seen it. */
  pressing: Promise<unknown>
  watched: boolean
  /** When the last light picture was answered, or will be. */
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
  /** Its page while that is being made. */
  opening: Promise<Page> | null
  zoom: number
  /** Where such a tab was when a person took over, and where it is again once they give it back. */
  back: string
}

const everything = [{ urlPattern: '*' }]

type FrameSeen = {
  readonly id: string
  readonly url: string
  readonly parentId?: string
  readonly loaderId?: string
  readonly urlFragment?: string
  readonly unreachableUrl?: string
}

export const lanePolicy = {
  /** Popups count: a page cannot open windows without end. */
  maxTabs: 8,
  ownTabs: 20,
  settleMs: 8_000,
} as const
const mostTabs = (lane: LaneId) => (lane === 'owner' ? lanePolicy.ownTabs : lanePolicy.maxTabs)
/** One dot to a pixel: a place in a screenshot is the same place on the page. */
const layouts: { readonly [S in TabSize]: PageSize } = {
  desktop: { ...viewport, touch: false, sharp: false },
  phone: { width: 390, height: 844, touch: true, sharp: false },
}
const sizeOf = (t: Pick<Tab, 'size' | 'layout'>): PageSize => t.size ?? layouts[t.layout]

type Lane = {
  /** The person is in control: pages may ask them things, and agents are answered nothing. */
  human: boolean
  /** When a person last gave it back. */
  givenBackAt: number
  abort: AbortController
  queue: Promise<unknown>
}

export type StartedWith = {
  readonly graphics: Graphics
  readonly timeZone: string | null
  readonly maxMemoryMb: number
}
type Emit = <N extends EventName>(name: N, value: Events[N], body?: Uint8Array) => void
export type ChromeOptions = {
  readonly profile: string
  /** The profile's own folder. */
  readonly dir: string
  readonly exe: string
  readonly proxy: Pick<ProxyOptions, 'policy' | 'resolve' | 'realDns' | 'resolveReal' | 'connect'>
  /** What the sites an app may reach are held to: public ones only, whatever is opened inside the network. */
  readonly outside: Policy
  /** For the next start. A browser that runs keeps what it started with. */
  readonly atStart: () => StartedWith
  readonly maxDownloadBytes: number
  readonly words: { readonly hidden: string }
  readonly emit: Emit
}

/**
 * What starts held until it is let go. Workers are named although nothing here needs them: Chromium holds
 * them as well once it holds anything, and one that is not attached would never be let go.
 */
const heldTargets = [{ type: 'iframe' }, { type: 'worker' }]

/** Of the page of an app an agent tries out: whatever gets past the pausing of its requests ends at the proxy. */
const nowhere: Policy = { byName: () => 'never', byAddress: async () => 'never', trusts: () => false }

/** A browser context whose requests all take this proxy. */
const through = (proxy: ProxyServer | undefined) => {
  if (!proxy) throw new BrowserFailure('crashed')
  return { proxyServer: `http://127.0.0.1:${proxy.port}`, proxyBypassList: '<-loopback>' }
}

/** A page with nothing in it, away from every login. */
type Blank = { readonly session: string; readonly send: Painter['send']; readonly close: () => void }

/** For a screen that cannot keep up: 30 a second, not the 60 Chromium draws. */
const lightFrameMs = 33

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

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

const isRefusal = (why: NoWay): why is Refusal => why !== 'no_name' && why !== 'no_answer'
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
    zooms: join(dir, 'aina-zooms.json'),
    icons: join(dir, 'aina-icons'),
    history: join(dir, 'aina-history.json'),
    sites: join(dir, 'aina-sites.json'),
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  rmSync(paths.downloads, { recursive: true, force: true })

  const tabs = new Map<TabId, Tab>()
  const lanes = new Map<LaneId, Lane>()
  type Download = Pick<Events['download'], 'lane' | 'tab' | 'app' | 'id' | 'name'>
  const downloads = new Map<string, { of: Download; done: boolean }>()
  const turnedAway = createTurnedAway()
  const refusedSince = (at: number) =>
    turnedAway.since(at).flatMap(({ target, why }) => (isRefusal(why) ? [{ target, why }] : []))
  const zooms = createZooms(paths.zooms, writePrivate)
  const icons = createIcons(paths.icons, openPainter)
  const places = createPlaces(paths, (path, content) => {
    if (!existsSync(dir)) return
    try {
      writePrivate(path, content)
    } catch (e) {
      // A full disk loses a line of the history, not the browser.
      console.error(`browser places: ${e instanceof Error ? e.message : String(e)}`)
    }
  })
  /** Passwords seen in fields when a person gave control back, and what Aina filled in for an agent. */
  const contents = createContents(opts.words.hidden)
  type Running = {
    proc: ChildProcess
    cdp: Cdp
    proxy: ProxyServer
    /** For the pages of apps an agent tries out, and for what asks sites in their place. */
    closed: ProxyServer
    outside: ProxyServer
    with: StartedWith
  }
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
    ...whereabouts(url, title),
    page: null,
    refs: new Map(),
    refByPlace: new Map(),
    nextRef: 1,
    sealed: new Set(),
    layout: 'desktop',
    size: null,
    light: false,
    dots: createDots(),
    castDots: 1,
    looking: null,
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
    opening: null,
    zoom: 1,
    back: '',
  })
  type Saved = { id: string; lane: string; url: string; title: string; layout?: TabSize }
  const saved = readJson<{ next: number; tabs: Saved[] }>(paths.tabs, { next: 1, tabs: [] })
  nextTab = saved.next
  for (const { id, lane, url, title, layout = 'desktop' } of saved.tabs) {
    // Where it was saved at has been counted: waking it is not going there again.
    tabs.set(id, Object.assign(makeTab(id, lane, url, title), { layout, recorded: url }))
  }

  const { redact } = contents
  const infoOf = (t: Tab): TabInfo => ({
    id: t.id,
    lane: t.lane,
    url: cut(redact(t.pending ?? t.url), longest.url),
    title: redact(t.title),
    loading: t.loading,
    opener: t.opener !== null && tabs.has(t.opener) ? t.opener : null,
    icon: t.icon && icons.keyOf(t.icon.name),
    ...t.beside,
    zoom: t.zoom,
    trouble: t.trouble,
    app: t.app?.ticket ?? null,
    size: t.layout,
  })
  const infos = () => [...tabs.values()].map(infoOf)
  const appRequests = createAppRequests({
    own: (ask, app, request, body) => emit('app_request', { profile, ask, app, request }, body),
    site: (ask, app, wish) => emit('site_request', { profile, ask, app, wish }),
  })
  const saveDownloads = { behavior: 'allowAndName', downloadPath: paths.downloads, eventsEnabled: true }
  /** Said without `eventsEnabled` for one context, Chromium stops telling of downloads in all of them. */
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
        tabs: [...tabs.values()]
          .filter((t) => !t.app)
          .map(({ id, lane, url, pending, title, layout }) => ({ id, lane, url: pending ?? url, title, layout })),
      }),
    )
  }

  /** The map's own order is the order of the row. */
  function inOrder(ids: readonly TabId[]) {
    const row = ids.flatMap((id) => tabs.get(id) ?? [])
    tabs.clear()
    for (const t of row) tabs.set(t.id, t)
  }
  function addTab(t: Tab) {
    const ids = placed([...tabs.values()], t)
    tabs.set(t.id, t)
    inOrder(ids)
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
      onRefused: ({ host, port }, why) => turnedAway.add(`${host}:${port}`, why),
      onUnreachable: ({ host, port }, why) => turnedAway.add(`${host}:${port}`, why),
    })
    const closed = await startProxy({ policy: nowhere })
    const outside = await startProxy({ ...opts.proxy, policy: opts.outside })
    const startedWith = opts.atStart()
    const proc = launchChromium(opts.exe, {
      dir,
      proxyPort: proxy.port,
      graphics: startedWith.graphics.flags(),
      timeZone: startedWith.timeZone,
      userAgent: identity.userAgent,
    })
    const cdp = connectCdp(proc.stdio[3] as Writable, proc.stdio[4] as Readable, onEvent, onTooLong)
    const r: Running = { proc, cdp, proxy, closed, outside, with: startedWith }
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
      if (!(await startedWith.graphics.mayGoOn(cdp))) {
        running = null
        cdp.end()
        proxy.stop()
        closed.stop()
        outside.stop()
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
    startedWith.graphics.started(cdp)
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
    r.closed.stop()
    r.outside.stop()
    for (const t of tabs.values()) asleep(t)
    painter = null
    blanks.clear()
    icons.drop()
    for (const [id, { of, done }] of downloads) if (!done) ended(id, of, 0, 'failed')
    if (stopping === null) {
      crashes.push(Date.now())
      r.with.graphics.crashed()
      emit('stopped', { profile, why: 'crashed' })
    } else if (stopping !== 'asked') emit('stopped', { profile, why: stopping })
    tabsChanged()
  }
  /** The page is gone. The tab may stay, and get another. */
  function asleep(t: Tab) {
    stopLooking(t)
    t.page?.cast.drop()
    t.page?.wheel.stop()
    if (t.page) appRequests.forget(t.page)
    void t.page?.outside?.then((o) => o.close()).catch(() => undefined)
    t.page = null
    travel.asleep(t)
    t.refs.clear()
    t.refByPlace.clear()
    t.sealed.clear()
    t.chooser = null
    t.dialogOpen = false
    t.context = null
    t.waking = null
    t.opening = null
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
    const send: Page['send'] = (method, params = {}, s = session, timeoutMs) => cdp.send(method, params, s, timeoutMs)
    const frames = createFrames(send, session)
    return {
      target,
      session,
      send,
      frames,
      cast: createCast(send),
      guard: createPressGuard(send, frames),
      find: createFind(frames),
      wheel: createWheel((p) => sendPointer(send, p)),
      workers: new Map(),
      outside: null,
    }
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
      standBeside(page, session),
      introduce(t, page.send),
      t.tools?.attach(session, null),
      t.app && quiet('Fetch.enable', { patterns: everything }),
      quiet('Runtime.runIfWaitingForDebugger'),
    ])
    if (t.watched) await cast(t)
  }

  /** In every document there will be. The one there already has no page in it yet. */
  const standBeside = (page: Page, session: string) =>
    Promise.all(
      [guardListens, underScript].map((source) =>
        page.send('Page.addScriptToEvaluateOnNewDocument', { source, worldName: isolatedWorld }, session),
      ),
    ).catch(() => undefined)
  /** What the script calls. It exists only in the documents of this moment, so each new one asks for it again. */
  const hearUnder = (page: Page, session: string) =>
    void page
      .send('Runtime.addBinding', { name: underBinding, executionContextName: isolatedWorld }, session)
      .catch(() => undefined)

  /** The page's own pixels. Shown larger there are fewer of them, each drawn with more dots. */
  const layoutOf = (t: Tab) => {
    const { width, height } = sizeOf(t)
    return { width: Math.round(width / t.zoom), height: Math.round(height / t.zoom) }
  }
  /** Only the person's own tabs: an agent's page is always laid out the same, and a phone has its own way. */
  const zoomFor = (t: Tab, url: string) => (t.lane === 'owner' && !t.size?.touch ? zooms.of(siteOf(url)) : 1)
  async function applyZoom(t: Tab, url: string) {
    const zoom = zoomFor(t, url)
    if (zoom === t.zoom) return
    t.zoom = zoom
    tabsChanged()
    if (!t.page) return
    await applySize(t, t.page)
    if (t.watched) await cast(t)
  }

  async function applySize(t: Tab, page: Page) {
    const { width, height, touch, sharp } = sizeOf(t)
    // Also while the pictures have fewer dots: a page that is told of another number lays itself out again.
    const metrics = { ...layoutOf(t), deviceScaleFactor: (sharp ? 2 : 1) * t.zoom, mobile: touch }
    const fitWindow = async () => {
      const { windowId } = await page.send('Browser.getWindowForTarget', { targetId: page.target })
      await page.send('Browser.setWindowBounds', { windowId, bounds: { width, height: height + windowBar } })
    }
    await Promise.all([
      page.send('Emulation.setDeviceMetricsOverride', metrics),
      page.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 }),
      // A window asked to be narrower stops there, and stretches the page in it to its own width.
      touch || width < narrowestWindow ? undefined : fitWindow(),
    ]).catch(() => undefined)
  }

  /** Pages being made here: who to hand the session of the next one Chromium attaches by this id. */
  const expected = new Map<string, (session: string) => void>()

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
    const { browserContextId } = await cdp.send('Target.createBrowserContext', through(running?.closed))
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
    travel.putAt(t, t.back)
    t.size = null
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

  /** A page in a window of its own, so agents working side by side never hide each other's. */
  async function makeTarget(cdp: Cdp, own: () => Promise<Json>): Promise<{ target: string; session: string }> {
    making++
    const { targetId } = await own()
      .then((more) => cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, ...more }))
      .finally(() => making--)
    const target = String(targetId)
    const session = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new BrowserFailure('timeout', 'attach')), 10_000)
      expected.set(target, (s) => {
        clearTimeout(timer)
        resolve(s)
      })
      const early = unclaimed.get(target)
      if (early) claim(target, early)
    })
    if (!making) for (const [other, s] of unclaimed) openedByPage(other, s, null, '', cdp)
    return { target, session }
  }
  /** Pages attached before the call that made them had answered. */
  const unclaimed = new Map<string, string>()
  function claim(target: string, session: string) {
    const take = expected.get(target)
    if (!take) return false
    expected.delete(target)
    unclaimed.delete(target)
    take(session)
    return true
  }

  function createPage(t: Tab): Promise<Page> {
    if (t.page) return Promise.resolve(t.page)
    if (t.opening) return t.opening
    const opening = openPage(t).finally(() => {
      if (t.opening === opening) t.opening = null
    })
    t.opening = opening
    return opening
  }
  async function openPage(t: Tab): Promise<Page> {
    // The server of an app may still know what the person typed, until aina has heard that they gave it back.
    if (t.app) await givingBack.get(t.lane)
    const { cdp } = await ensure()
    if (t.page) return t.page
    const { target, session } = await makeTarget(cdp, () => contextFor(t, cdp)).catch((e: unknown) => {
      const { context } = t
      t.context = null
      if (context) void dispose(context)
      throw e
    })
    await adopt(t, target, session, cdp)
    if (!tabs.has(t.id)) {
      await cdp.send('Target.closeTarget', { targetId: target }).catch(() => undefined)
      throw new BrowserFailure('no_tab', t.id)
    }
    return t.page ?? Promise.reject(new BrowserFailure('crashed'))
  }

  /** Who hears what the blank pages tell, by session. */
  const blanks = new Map<string, (method: string, params: Json) => void>()
  async function openBlank(hear: (method: string, params: Json) => void, by: Json = {}): Promise<Blank> {
    const cdp = running?.cdp
    if (!cdp) throw new BrowserFailure('crashed')
    const { browserContextId } = await cdp.send('Target.createBrowserContext', by)
    const own = String(browserContextId)
    const { session } = await cdp
      .send('Browser.setDownloadBehavior', { ...refuseDownloads, browserContextId })
      .then(() => makeTarget(cdp, async () => ({ browserContextId, background: true })))
      .catch((e: unknown) => {
        void dispose(own)
        throw e
      })
    blanks.set(session, hear)
    return {
      session,
      send: (method, params = {}, timeoutMs) => cdp.send(method, params, session, timeoutMs),
      close() {
        blanks.delete(session)
        void dispose(own)
      },
    }
  }

  /** The blank page icons are fetched and drawn in. */
  let painter: Painter | null = null
  async function openPainter(): Promise<Painter> {
    const blank = await openBlank((method, params) => {
      if (method === 'Inspector.targetCrashed') is.isDead = true
      is.hear(method, params)
    })
    const is: Painter = {
      send: blank.send,
      hear: () => undefined,
      isDead: false,
      close() {
        if (painter === is) painter = null
        blank.close()
      },
    }
    painter = is
    try {
      await is.send('Runtime.runIfWaitingForDebugger')
      await is.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] })
    } catch (e) {
      is.close()
      throw e
    }
    return is
  }

  /** What asks sites for a page an agent made. It goes when the page does. */
  async function openOutside(page: Page) {
    let is: Outside | null = null
    const blank = await openBlank((method, params) => {
      if (method !== 'Inspector.targetCrashed') return is?.hear(method, params)
      // The next request gets another.
      page.outside = null
      blank.close()
    }, through(running?.outside))
    is = createOutside(blank.send)
    try {
      await blank.send('Fetch.enable', { patterns: [...everything, { urlPattern: '*', requestStage: 'Response' }] })
      await blank.send('Runtime.runIfWaitingForDebugger')
    } catch (e) {
      blank.close()
      throw e
    }
    return { ...blank, is }
  }
  async function askOutside(page: Page, ...asked: Parameters<Outside['ask']>) {
    page.outside ??= openOutside(page).catch((e: unknown) => {
      page.outside = null
      throw e
    })
    return (await page.outside).is.ask(...asked)
  }

  const travel = createTravel({
    settleMs: lanePolicy.settleMs,
    createPage,
    targetInfo: async (targetId) => {
      const r = await running?.cdp.send('Target.getTargetInfo', { targetId }).catch(() => null)
      return r ? (r.targetInfo as Json) : null
    },
    turnedAway,
    icons,
    places: {
      visit: (url, title, icon) => asKept(url, (to) => places.visit(to, redact(title), icon)),
      name: (url, title) => asKept(url, (to) => places.name(to, redact(title))),
      icon: (url, icon) => asKept(url, (to) => places.icon(to, icon)),
    },
    moved(t, url) {
      t.page?.find.forget()
      void applyZoom(t, url)
    },
    changed: tabsChanged,
  })
  /** Written down as it may be shown: what was filled in for an agent stays out. */
  function asKept(url: string, keep: (address: string) => void) {
    const address = keptAddress(url, redact)
    if (address !== null) keep(address)
  }
  const sitesNow = (): Sites => {
    const { sites, visited } = places.sites()
    return { sites: sites.map(keyed), visited }
  }
  /** The name of an icon's file stays here: what leaves is the key of this run. */
  const keyed = <T extends { readonly icon: string | null }>(x: T): T => ({ ...x, icon: x.icon && icons.keyOf(x.icon) })

  /** The tab's page, started and showing its address if it was asleep. */
  async function wake(t: Tab): Promise<Page> {
    await ensure()
    return travel.wake(t)
  }

  /** Brings the tab to the front of its window: one behind another draws nothing. */
  async function front(t: Tab): Promise<Page> {
    const page = await wake(t)
    await page.send('Page.bringToFront').catch(() => undefined)
    return page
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
    const blank = e.sessionId === null ? undefined : blanks.get(e.sessionId)
    if (blank) return blank(method, params)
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
    if (method === 'Target.targetInfoChanged') {
      const info = params.targetInfo as Json
      const t = tabByTarget(String(info.targetId))
      if (t) travel.told(t, info)
      return
    }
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
      if (page) void standBeside(page, session)
      page?.guard.attached(session)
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
      const url = String(info.url).slice(0, longest.url)
      t?.page?.workers.set(session, { target, url })
      void t?.tools?.attach(session, { kind: 'worker', name: url })
      return go()
    }
    if (info.type !== 'page') return go()
    if (claim(target, session)) return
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
    t.layout = opener.layout
    t.opener = opener.id
    travel.openedAt(t)
    addTab(t)
    void adopt(t, target, session, cdp)
    tabsChanged()
  }

  function onPageEvent(t: Tab, method: string, params: Json, session: string) {
    const page = t.page
    if (!page) return
    if (method === 'Runtime.bindingCalled') return onUnder(t, params)
    if (/^(Runtime|Log|Network)\./.test(method)) return t.tools?.event(session, method, params)
    if (page.workers.has(session)) return
    switch (method) {
      case 'Fetch.requestPaused':
        if (t.app) {
          const isThere = () => t.page === page
          const send = (m: string, p: Json) => page.send(m, p, session)
          appRequests.paused(t.app, page, isThere, params, send, (...asked) => askOutside(page, ...asked))
        }
        return
      case 'Page.frameStartedLoading':
      case 'Page.frameStoppedLoading':
        if (params.frameId === page.target) travel.loading(t, method === 'Page.frameStartedLoading')
        return
      case 'Page.domContentEventFired':
        if (session === page.session) travel.parsed(t)
        return
      case 'Page.navigatedWithinDocument':
        if (params.frameId === page.target) travel.movedWithin(t)
        return
      case 'Page.frameNavigated': {
        const frame = params.frame as FrameSeen
        hearUnder(page, session)
        if (frame.parentId !== undefined || session !== page.session) return
        void travel.arrived(
          t,
          page,
          frame.unreachableUrl ?? frame.url + (frame.urlFragment ?? ''),
          frame.unreachableUrl !== undefined,
          frame.loaderId ?? '',
        )
        page.wheel.arrived()
        t.refs.clear()
        t.refByPlace.clear()
        t.sealed.clear()
        t.tools?.navigated(frame.loaderId ?? '')
        return
      }
      case 'Page.screencastFrame': {
        const ack = () =>
          void page.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined)
        // At once: with some still to be answered Chromium holds back what it draws. For light pictures that is
        // what makes them fewer, and the last one still comes, which `everyNthFrame` would leave out.
        if (t.light) {
          const now = performance.now()
          t.lastFrame = Math.max(now, t.lastFrame + lightFrameMs)
          setTimeout(ack, t.lastFrame - now)
        } else ack()
        t.dots.pictured(performance.now())
        recast(t)
        const drawn = (params.metadata as { timestamp?: number } | undefined)?.timestamp ?? Date.now() / 1000
        if (!page.cast.seen(drawn)) return
        const age = Math.max(0, Date.now() - drawn * 1000)
        const jpeg = Buffer.from(String(params.data), 'base64')
        // Asked of the picture: one from before the size changed can still come after.
        const dots = (jpegSize(jpeg)?.[0] ?? 0) > sizeOf(t).width * 1.5 ? 2 : 1
        frame(t, { ...layoutOf(t), dots, age }, jpeg)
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
          name: cleanName(redact(String(params.suggestedFilename))),
        }
        downloads.set(id, { of, done: false })
        emit('download', { profile, ...of, size: 0, state: 'started' })
        return
      }
      case 'Inspector.targetCrashed':
        travel.crashed(t)
        // What it leaves behind is given back: the dead page, and a browser context of its own.
        return void shut(t)
    }
  }

  /** While a lane is on its way back to its agent, nothing new is marked on its pages. */
  const givingBack = new Map<LaneId, Promise<void>>()
  async function giveBack(id: LaneId) {
    for (const t of tabs.values()) {
      if (t.lane === id && t.app) await startOver(t)
      const { page } = t
      if (t.lane !== id || !page) continue
      if (t.dialogOpen) {
        t.dialogOpen = false
        await page.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined)
      }
      t.chooser = null
      await page.find.wipe()
      const found = await filledFields(readerOf(t, page))
      for (const p of found.places) {
        refOf(t)(p)
        t.sealed.add(keyOf(p))
      }
      for (const s of found.secrets) contents.add(s)
      if (t.size) {
        t.size = null
        await applySize(t, page)
      }
    }
    // What is still on its way here from before this moment was the person's as well.
    Object.assign(laneOf(id), { human: false, givenBackAt: Date.now() + 1 })
    for (const t of tabs.values()) if (t.lane === id) t.page?.wheel.stop()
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
  }

  function onUnder(t: Tab, params: Json) {
    if (params.name !== underBinding || !t.watched || !laneOf(t.lane).human) return
    if (params.payload === wheelSaid.kept) return t.page?.wheel.answered(true)
    if (params.payload === wheelSaid.let) return t.page?.wheel.answered(false)
    tellUnder(t, String(params.payload))
  }
  const tellUnder = eased<Tab, string>(underMs, (t, payload) => {
    const under = underFrom(payload)
    if (under && t.watched && laneOf(t.lane).human && t.page) emit('under', { profile, tab: t.id, ...under })
  })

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
    t.lastDialog = { message: cut(redact(String(params.message)), 2000), accepted: type === 'alert' }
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

  type Shown = { width: number; height: number; dots: Dots; age: number }
  let frame: (t: Tab, shown: Shown, jpeg: Buffer) => void = () => undefined
  /** Sends pictures of the tab from now on. */
  async function cast(t: Tab) {
    const { width, height } = sizeOf(t)
    const dots = wantedDots(t)
    t.castDots = dots
    lookAgain(t)
    // Two dots to a pixel hide what a lower quality costs, and the picture is a fifth smaller.
    const quality = dots === 2 ? 60 : 75
    await t.page?.cast.start({ width: width * dots, height: height * dots, quality })
  }

  function lighten(t: Tab, light: boolean) {
    t.light = light
    t.dots.lighten(light)
  }
  const wantedDots = (t: Tab): Dots => (sizeOf(t).sharp ? t.dots.at(performance.now()) : 1)
  /** Pictures with other dots, if that is what they should have by now. */
  function recast(t: Tab) {
    if (!t.watched || !t.page) return
    if (wantedDots(t) !== t.castDots) void cast(t)
    else lookAgain(t)
  }
  /** Nothing happens when a page stands still, so that has to be looked for. */
  function lookAgain(t: Tab) {
    const wait = t.dots.wait(performance.now())
    if (t.looking || wait === null || !sizeOf(t).sharp || !t.page) return
    t.looking = setTimeout(() => {
      t.looking = null
      recast(t)
    }, wait)
  }
  function stopLooking(t: Tab) {
    if (t.looking) clearTimeout(t.looking)
    t.looking = null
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
        if (closing || closings !== begun) throw new BrowserFailure('crashed')
        // It names what is on the page: a button, or the choices there are, one a line.
        if (!(e instanceof BrowserFailure) || !e.detail) throw e
        throw new BrowserFailure(e.code, e.detail.split('\n').map(named).join('\n'))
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
    contents,
    words: opts.words,
  })
  const scene = (t: Tab, page: Page, signal: AbortSignal) => ({
    tab: t,
    page,
    signal,
    refOf: refOf(t),
    contents,
    onPoint: (x: number, y: number) => emit('point', { profile, tab: t.id, x, y }),
    async layOut(as: TabSize) {
      t.layout = as
      save()
      await applySize(t, page)
      if (t.watched) await cast(t)
    },
  })
  /** What a page calls something, which script.ts has cut. */
  const named = (label: string) => contents.redactCut(label, longestLabel)
  const masked = (i: Inspected): Inspected => ({ ...i, label: named(i.label), url: redact(i.url) })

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
      running?.with.graphics.again(running.cdp)
    },
    /** The memory it was promised when it started. null while it does not run. */
    get promisedMb() {
      return running?.with.maxMemoryMb ?? null
    },
    get lastUsed() {
      return lastUsed
    },
    get watched() {
      return [...tabs.values()].some((t) => t.watched)
    },
    tabs: infos,
    /** What an admin opened inside the network has changed. */
    recheck: () => Promise.all([running?.proxy.recheck(), running?.outside.recheck()]),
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
    turn(id: LaneId): AbortSignal {
      const lane = laneOf(id)
      return lane.human ? AbortSignal.abort() : lane.abort.signal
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
          addTab(t)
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
          const asked = targetOf(url)
          const host = asked.slice(0, asked.lastIndexOf(':'))
          const begun = Date.now()
          travel.setOff(t)
          const r = await page.send('Page.navigate', { url })
          await travel.settle(t, signal)
          const refused = refusedSince(begun)
          // The page itself was refused, or the address it was sent on to: the proxy's 403 is all it shows.
          const own = refused.find((r) => r.target === asked)
          // Of a page an agent made only a WebSocket and Chromium's connecting ahead get as far as the proxy.
          const why = t.app ? undefined : (own ?? (refused.length > 0 && (await emptyPage(t)) ? refused[0] : undefined))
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

    /** The person goes somewhere, in a tab of theirs or in one they have taken over. */
    async visit(lane: LaneId, id: TabId | null, url: string | null, beside: TabId | null = null): Promise<TabInfo> {
      if (url !== null && (!webUrl(url) || !URL.canParse(url))) throw new BrowserFailure('bad_url', url.slice(0, 200))
      if (!laneOf(lane).human) throw new BrowserFailure('interrupted')
      if (id === null) {
        const mine = [...tabs.values()].filter((x) => x.lane === lane)
        const most = mostTabs(lane)
        if (mine.length >= most) throw new BrowserFailure('too_many_tabs', String(most))
        const t = makeTab(`t${nextTab++}`, lane, '', '')
        // Laid out like the one the person has now, not redone once they see it.
        t.size = mine.findLast((x) => x.size)?.size ?? null
        if (mine.some((x) => x.id === beside)) t.opener = beside
        addTab(t)
        try {
          if (url !== null) await travel.sendTo(t, url)
          return infoOf(t)
        } catch (e) {
          await closeTab(t)
          throw e
        } finally {
          tabsChanged()
        }
      }
      const t = tabOf(id, lane)
      if (url !== null) {
        if (t.app && !isAppAddress(t.app.base, url)) throw new BrowserFailure('app_tab')
        t.page?.wheel.stop()
        await travel.sendTo(t, url)
      }
      return infoOf(t)
    },

    /** The person puts a tab elsewhere in the row. */
    move(id: TabId, before: TabId | null) {
      inOrder(movedBefore([...tabs.keys()], id, before))
      tabsChanged()
    },

    async find(id: TabId, text: string, step: FindStep): Promise<Found> {
      const t = tabOf(id)
      if (!laneOf(t.lane).human || givingBack.has(t.lane) || !t.page) return { at: 0, count: 0 }
      lastUsed = Date.now()
      return t.page.find.step(text.slice(0, longest.find), step)
    },
    async zoom(id: TabId, zoom: number) {
      const t = tabOf(id, 'owner')
      zooms.set(siteOf(t.url), zoom)
      await Promise.all([...tabs.values()].map((x) => applyZoom(x, x.url)))
    },
    icon: (key: IconKey): Buffer | null => icons.read(key),
    sites: sitesNow,
    setSite(url: string, to: SiteChange): Sites {
      const address = keptAddress(url)
      if (address === null) throw new BrowserFailure('bad_url', url.slice(0, 200))
      if (to === 'pin') places.pin(address)
      else if (to === 'unpin') places.unpin(address)
      else places.remove(address)
      return sitesNow()
    },
    suggest(typed: string) {
      return { items: places.suggest(typed).map(keyed) }
    },
    history(find: string, before: number | null) {
      const { items, next } = places.history(find, before)
      return { items: items.map(keyed), next }
    },
    forget: (url: string | null) => places.forget(url),
    flush: places.flush,

    read: (lane: LaneId, turn: AbortSignal, id: TabId, from: number, limit: number) =>
      inLane(lane, turn, async (): Promise<Snapshot> => {
        const t = tabOf(id, lane)
        const page = await front(t)
        const known = redact(await readPage(readerOf(t, page)))
        const text = t.app ? hideAppKeys(known, opts.words.hidden) : known
        let end = Math.min(text.length, from + limit)
        if (end < text.length) end = Math.max(text.lastIndexOf('\n', end), from + 1)
        return {
          tab: infoOf(t),
          text: text.slice(from, end),
          next: end < text.length ? end : null,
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
        if (r.blocked) return { blocked: masked(r.blocked) }
        await travel.settle(t, signal)
        return {
          blocked: null,
          tab: infoOf(t),
          label: named(r.label),
          differs: r.differs === true,
          dialog: t.lastDialog,
          newErrors: t.tools?.wanted ? t.tools.errorsSince(said) : null,
          newTabs: [...tabs.values()].filter((x) => !before.has(x.id) && x.lane === lane).map(infoOf),
        }
      }),

    inspect: (lane: LaneId, turn: AbortSignal, id: TabId, ref: ElementRef) =>
      inLane(lane, turn, async (signal): Promise<Inspected> => {
        const t = tabOf(id, lane)
        return masked(await inspect(scene(t, await front(t), signal), ref))
      }),

    screenshot: (lane: LaneId, turn: AbortSignal, id: TabId) =>
      inLane(lane, turn, async (): Promise<{ tab: TabInfo; jpeg: Buffer }> => {
        const t = tabOf(id, lane)
        const page = await front(t)
        const sealed = [...t.sealed].flatMap((key) => t.refs.get(t.refByPlace.get(key) ?? '') ?? [])
        const { data } = await covered(page, contents.pattern(), sealed, () =>
          page.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }),
        )
        return { tab: infoOf(t), jpeg: Buffer.from(String(data), 'base64') }
      }),

    look: (lane: LaneId, turn: AbortSignal, id: TabId, want: AgentLook, readable: readonly string[]) =>
      inLane(lane, turn, async (signal): Promise<{ tab: TabInfo; seen: AgentSeen }> => {
        const t = tabOf(id, lane)
        const fresh = !t.tools?.wanted
        await openTools(t, 'agent')
        await wake(t)
        const mask = () => maskFor(contents.all, opts.words.hidden, t.app !== null)
        const seen = await toolsOf(t).agentLook(
          want,
          mask,
          fresh,
          signal,
          (url) => !!t.app && isAppAddress(t.app.base, url),
          readable,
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
    answerSite: (ask: number, may: boolean) => appRequests.answerSite(ask, may),

    closeTab: (id: TabId, lane: LaneId | null) => closeTab(tabOf(id, lane)),
    async closeLane(id: LaneId) {
      laneOf(id).abort.abort()
      for (const t of [...tabs.values()]) if (t.lane === id) await closeTab(t)
      lanes.delete(id)
    },

    /** Ends the lane's current request and holds its queue; `human` says whether a person takes over. */
    async interrupt(id: LaneId, human: boolean) {
      const lane = laneOf(id)
      const release = (outstanding: boolean) => {
        for (const t of tabs.values()) if (t.lane === id) t.page?.guard.release(outstanding)
      }
      lane.abort.abort()
      release(false)
      await lane.queue
      release(true)
      lane.abort = new AbortController()
      const taken = human && !lane.human
      lane.human = human
      if (taken) await Promise.all([...tabs.values()].filter((t) => t.lane === id).map(holdApp))
      await introduceAll(id)
    },

    /** Must finish before the agent may ask anything: everything filled in so far becomes the person's own. */
    async seal(id: LaneId) {
      const told = Promise.withResolvers<void>()
      givingBack.set(id, told.promise)
      try {
        await giveBack(id)
      } finally {
        // After the answer to this is on its way.
        setTimeout(() => {
          givingBack.delete(id)
          told.resolve()
        }, 0)
      }
    },

    async watch(id: TabId, light = false) {
      const t = tabOf(id)
      const first = !t.watched
      t.watched = true
      lighten(t, light)
      await front(t)
      if (first) t.dots.begin(performance.now())
      await cast(t)
    },
    async unwatch(id: TabId) {
      const t = tabs.get(id)
      if (!t) return
      t.watched = false
      stopLooking(t)
      t.page?.wheel.stop()
      lastUsed = Date.now()
      await t.page?.cast.stop()
    },

    async input(id: TabId, input: HumanInput) {
      const t = tabOf(id)
      if (!laneOf(t.lane).human) return
      lastUsed = Date.now()
      // What is there instead is Chromium's own page, or none: that is not what to load again.
      if (input.type === 'go' && input.to.startsWith('reload') && t.trouble && running) return travel.sendTo(t, t.url)
      const { page } = t
      if (!page) return
      if (input.type === 'pointer' && input.kind !== 'move') pressed = { tab: id, at: Date.now() }
      await t.pressing
      const scrolled = () => {
        t.dots.scrolled(performance.now())
        recast(t)
      }
      if (input.type === 'pointer' && input.kind === 'wheel') return page.wheel.turn(input, scrolled)
      // A hand that only moves, or lets go, does nothing new.
      if (input.type === 'pointer' ? input.kind === 'down' : input.type !== 'key' || input.kind === 'down') {
        page.wheel.stop()
      }
      const sent = humanInput(page, input)
      if (input.type === 'touch' && input.kind === 'move') scrolled()
      await sent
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
      page.wheel.stop()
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
    async pace(id: TabId, light: boolean) {
      const t = tabOf(id)
      lighten(t, light)
      recast(t)
    },
    async resize(id: TabId, size: PageSize | null) {
      const t = tabOf(id)
      t.size = size
      t.zoom = zoomFor(t, t.url)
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
      contents.clear()
      zooms.clear()
      places.clear()
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      emit('tabs', { profile, running: false, tabs: [] })
    },
    /** Nothing may outlive the program. */
    kill() {
      places.flush()
      running?.proc.kill('SIGKILL')
    },
  }
}
export type Chrome = ReturnType<typeof createChrome>

const pointerTypes = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased', wheel: 'mouseWheel' } as const
const touchTypes = { start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' } as const

/** Ctrl and Cmd both mean "in a new tab" with a click, whichever the person's keyboard and this system have. */
const forMouse = (modifiers: number) => ({
  modifiers: modifiers & 6 ? (modifiers & ~6) | (process.platform === 'darwin' ? 4 : 2) : modifiers,
})

const sendPointer = (send: Page['send'], i: Pointer) =>
  send('Input.dispatchMouseEvent', {
    type: pointerTypes[i.kind],
    x: i.x,
    y: i.y,
    button: i.button,
    buttons: i.buttons,
    clickCount: i.clicks,
    ...forMouse(i.modifiers),
    ...(i.kind === 'wheel' ? { deltaX: i.dx, deltaY: i.dy } : {}),
  })

async function humanInput(page: Page, i: HumanInput): Promise<void> {
  switch (i.type) {
    case 'pointer':
      await sendPointer(page.send, i)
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
      if (i.to === 'stop') return void (await page.send('Page.stopLoading'))
      if (i.to === 'reload' || i.to === 'reload_fresh') {
        return void (await page.send('Page.reload', { ignoreCache: i.to === 'reload_fresh' }))
      }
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
