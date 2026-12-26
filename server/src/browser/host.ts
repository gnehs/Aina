/**
 * The browser program: every person's browsers, within limits, behind one Unix socket. It answers one
 * aina at a time, and when that connection ends every browser is closed with it.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { cleanName } from '../core/filename'
import type { OpenedAddress } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import { browserWords } from '../core/text-programs'
import { announcer, nothingTold, type Told } from '../programs/config'
import type { Lookup, Policy } from '../programs/dial'
import { treeMemory } from '../programs/processes'
import { createReach } from '../programs/reach'
import { type Handlers, serveProgram } from '../programs/serve'
import { type Chrome, createChrome } from './chrome'
import type { Live } from './config'
import { createFilms } from './film'
import { createGraphics } from './graphics'
import { type BrowserEvent, BrowserFailure, type EventName, type Events, type Requests } from './protocol'
import { createShooter } from './shooter'

export type HostConfig = {
  readonly socket: string
  /** Holds one folder per person: `<user>/browser/<project>`. */
  readonly users: string
  readonly chromium: string | null
  /** The program that makes H.264 of pictures, where there is one. */
  readonly h264: string | null
  readonly allowPrivate: readonly string[]
  readonly maxDownloadBytes: number
  /** What the program's own environment says of the settings. */
  readonly given: GivenSettings
  /** The settings, with what aina told last. */
  readonly read: (told: Told) => Live
  readonly words: { readonly hidden: string; readonly captcha: string }
  /** Where names lead and how they are reached. Tests, which open no real site, say so themselves. */
  readonly lookup?: Lookup
}

const takeBytes = 1024 * 1024
/** A browser used this recently is not closed to make room for another. */
const inUseMs = 60_000
/** A browser used this lately counts as in use when a picture is wanted. */
const quietMs = 30_000

export async function startHost(config: HostConfig, log: (message: string) => void = console.error) {
  let live = config.read(nothingTold)
  let graphics = createGraphics(live.graphics, log)
  const films = config.h264 ? createFilms(config.h264, log) : null
  const chromes = new Map<string, Chrome>()
  const incoming = join(config.users, '.incoming')
  rmSync(incoming, { recursive: true, force: true })
  mkdirSync(incoming, { recursive: true, mode: 0o700 })

  let opened: readonly OpenedAddress[] = []
  const reach = createReach({
    ...config.lookup,
    own: live.network.own,
    realDns: () => live.network.realDns,
    allowPrivate: config.allowPrivate,
  })
  const problem = () => (reach.knowsAina() ? null : 'no_address')
  const announce = announcer(log, () => {
    if (!config.chromium) return 'browser program: no Chromium found'
    const why = problem()
    return why
      ? `browser program: not offered, ${why} ${browserWords.notReady[why]}`
      : `browser program ready: ${config.chromium}`
  })
  const policy = reach.policy({ sites: () => null, opened: () => opened })
  const outside: Policy = { ...reach.policy({ sites: () => null, opened: () => [] }), trusts: () => false }

  const emit = <N extends EventName>(event: N, value: Events[N], body?: Uint8Array) => {
    server.emit({ event, value } as BrowserEvent, body)
  }

  const folderOf = (profile: string) => {
    const [user, project, extra] = profile.split('/')
    if (!user || !project || extra !== undefined || !/^\w+$/.test(user) || !/^\w+$/.test(project)) {
      throw new BrowserFailure('internal', 'profile')
    }
    return join(config.users, user, 'browser', project)
  }

  function chromeOf(profile: string): Chrome {
    const have = chromes.get(profile)
    if (have) return have
    const chrome = createChrome({
      profile,
      dir: folderOf(profile),
      exe: config.chromium ?? '',
      proxy: { ...reach.lookup, policy },
      outside,
      atStart: () => ({ graphics, timeZone: live.timeZone, maxMemoryMb: live.maxMemoryMb }),
      maxDownloadBytes: config.maxDownloadBytes,
      words: config.words,
      emit,
    })
    chrome.onFrame((tab, size, jpeg) => emit('frame', { profile, tab: tab.id, ...size }, jpeg))
    chromes.set(profile, chrome)
    return chrome
  }

  // Without the card: a picture is taken once, and needs no more than a page does.
  const uncarded = createGraphics('off', () => undefined)
  const shooter = createShooter({
    users: config.users,
    exe: config.chromium ?? '',
    graphics: () => uncarded.flags(),
    timeZone: () => live.timeZone,
    log,
    asks: (ask, app, request, body) => emit('shot_request', { ask, app, request }, body),
  })
  /** Whether a picture may be taken now: nobody watches or works a browser, and there is room for one more. */
  const idle = () => {
    const running = [...chromes.values()].filter((c) => c.running)
    return running.length < live.maxBrowsers && !running.some((c) => c.watched || Date.now() - c.lastUsed < quietMs)
  }

  /** The profile's browser, with room made for it if it has to start. */
  let making: Promise<unknown> = Promise.resolve()
  async function ready(profile: string): Promise<Chrome> {
    if (!config.chromium) throw new BrowserFailure('no_chromium')
    if (!reach.knowsAina()) throw new BrowserFailure('no_address')
    const chrome = chromeOf(profile)
    chrome.touch()
    await shooter.cancel()
    await chrome.stopped()
    if (chrome.running) return chrome
    const turn = making.then(async () => {
      const person = profile.split('/')[0]
      for (;;) {
        const others = [...chromes].filter(([k, c]) => k !== profile && c.running)
        const own = others.filter(([k]) => k.split('/')[0] === person)
        const over = own.length >= live.maxPerPerson ? own : others.length >= live.maxBrowsers ? others : null
        if (!over) return
        const free = over.filter(([, c]) => !c.watched && Date.now() - c.lastUsed > inUseMs)
        const oldest = free.sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]
        if (!oldest) throw new BrowserFailure('busy')
        await oldest[1].stop('idle')
      }
    })
    making = turn.catch(() => undefined)
    await turn
    return chrome
  }

  async function inTurn<T>(
    i: { profile: string; lane: string },
    work: (c: Chrome, turn: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const turn = chromeOf(i.profile).turn(i.lane)
    return work(await ready(i.profile), turn)
  }

  /** Where files wait that a page in this browser is given. */
  const handover = (profile: string) => join(incoming, relative(config.users, folderOf(profile)))
  /** A handed-over file, by the id put_file gave. Nothing outside that folder can be named. */
  const handedOver = (profile: string, id: string) => {
    const dir = resolve(handover(profile), id)
    if (!dir.startsWith(incoming + sep) || !/^[\w-]+$/.test(id)) throw new BrowserFailure('internal', 'file')
    const name = readFileSync(join(dir, '.name'), 'utf8')
    return join(dir, name)
  }

  const handlers: Handlers<Requests> = {
    hello: async () => ({
      version: config.chromium,
      problem: problem(),
      graphics: graphics.report(),
      given: config.given,
    }),
    /**
     * Nothing that runs is closed for it: a lower memory limit, another card and another time zone wait for
     * a browser's next start, and fewer browsers for one of them to end by itself.
     */
    configure: async (told) => {
      const before = live
      live = config.read(told)
      if (live.graphics !== before.graphics) graphics = createGraphics(live.graphics, log)
      reach.learn(live.network.own)
      announce()
      await Promise.all([...chromes.values()].map((c) => c.recheck()))
      return {}
    },
    open_addresses: async ({ addresses }) => {
      opened = addresses
      await Promise.all([...chromes.values()].map((c) => c.recheck()))
      return {}
    },
    tabs: async ({ profile }) => {
      const c = chromeOf(profile)
      return { running: c.running, tabs: c.tabs() }
    },
    navigate: (i) => inTurn(i, (c, turn) => c.navigate(i.lane, turn, i.tab, i.url, i.app ?? null)),
    visit: async (i) =>
      (i.url === null ? chromeOf(i.profile) : await ready(i.profile)).visit(i.lane, i.tab, i.url, i.beside),
    find: async (i) => await chromeOf(i.profile).find(i.tab, i.text, i.step),
    zoom: async (i) => {
      await chromeOf(i.profile).zoom(i.tab, i.zoom)
      return {}
    },
    icon: async (i) => ({ value: {}, body: chromeOf(i.profile).icon(i.icon) ?? Buffer.alloc(0) }),
    sites: async (i) => chromeOf(i.profile).sites(),
    set_site: async (i) => chromeOf(i.profile).setSite(i.url, i.to),
    history: async (i) => chromeOf(i.profile).history(i.find, i.before),
    suggest: async (i) => chromeOf(i.profile).suggest(i.typed),
    forget_history: async (i) => {
      chromeOf(i.profile).forget(i.url)
      return {}
    },
    read: (i) => inTurn(i, (c, turn) => c.read(i.lane, turn, i.tab, i.from, i.limit)),
    act: (i) => {
      const fileOf = (id: string) => handedOver(i.profile, id)
      return inTurn(i, (c, turn) => c.act(i.lane, turn, i.tab, i.action, i.pass, fileOf))
    },
    inspect: (i) => inTurn(i, (c, turn) => c.inspect(i.lane, turn, i.tab, i.ref)),
    screenshot: async (i) => {
      const { tab, jpeg } = await inTurn(i, (c, turn) => c.screenshot(i.lane, turn, i.tab))
      return { value: tab, body: jpeg }
    },
    look: (i) => inTurn(i, (c, turn) => c.look(i.lane, turn, i.tab, i.want, i.readable)),
    devtools: async (i) => await chromeOf(i.profile).devtools(i.tab, i.want),
    app_answer: async (i, body) => {
      chromes.get(i.profile)?.answerApp(i.ask, i.head, body)
      return {}
    },
    site_answer: async (i) => {
      chromes.get(i.profile)?.answerSite(i.ask, i.may)
      return {}
    },
    snapshot: async (i) => {
      if (!config.chromium) throw new BrowserFailure('no_chromium')
      if (!idle()) throw new BrowserFailure('busy')
      return { value: {}, body: await shooter.shoot(i) }
    },
    shot_answer: async (i, body) => {
      shooter.answer(i.ask, i.head, body)
      return {}
    },
    move_tab: async (i) => {
      chromeOf(i.profile).move(i.tab, i.before)
      return {}
    },
    close_tab: async (i) => {
      await chromeOf(i.profile).closeTab(i.tab, i.lane)
      return {}
    },
    close_lane: async (i) => {
      await chromeOf(i.profile).closeLane(i.lane)
      return {}
    },
    interrupt: async (i) => {
      await chromeOf(i.profile).interrupt(i.lane, i.human)
      return {}
    },
    seal: async (i) => {
      await chromeOf(i.profile).seal(i.lane)
      return {}
    },
    touch: async (i) => {
      chromes.get(i.profile)?.touch()
      return {}
    },
    watch: async (i) => {
      await (await ready(i.profile)).watch(i.tab, i.light)
      return {}
    },
    unwatch: async (i) => {
      await chromeOf(i.profile).unwatch(i.tab)
      return {}
    },
    pace: async (i) => {
      await chromeOf(i.profile).pace(i.tab, i.light)
      return {}
    },
    film: async (i, jpeg) => {
      const made = graphics.films ? await films?.picture(i.viewer, jpeg) : null
      return made ? { value: { key: made.key }, body: made.body } : { key: null }
    },
    film_end: async (i) => {
      films?.end(i.viewer)
      return {}
    },
    input: async (i) => {
      await chromeOf(i.profile).input(i.tab, i.input)
      return {}
    },
    menu: async (i) => await chromeOf(i.profile).menu(i.tab, i.at, i.modifiers, i.word),
    selection: async (i) => await chromeOf(i.profile).selection(i.tab),
    resize: async (i) => {
      await chromeOf(i.profile).resize(i.tab, i.size)
      return {}
    },
    answer_dialog: async (i) => {
      await chromeOf(i.profile).answerDialog(i.tab, i.accept, i.text)
      return {}
    },
    answer_chooser: async (i) => {
      await chromeOf(i.profile).answerChooser(
        i.tab,
        i.files.map((id) => handedOver(i.profile, id)),
      )
      return {}
    },
    put_file: async (i, body) => {
      const id = i.id ?? randomUUID()
      if (i.id === null) {
        const dir = join(handover(i.profile), id)
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        await Bun.write(join(dir, '.name'), cleanName(i.name))
      }
      appendFileSync(handedOver(i.profile, id), body, { mode: 0o600 })
      return { id }
    },
    take_file: async (i) => {
      const path = chromeOf(i.profile).downloadPath(i.id)
      if (!path || !existsSync(path)) throw new BrowserFailure('internal', 'download')
      const buffer = Buffer.alloc(takeBytes)
      const fd = openSync(path, 'r')
      try {
        return { value: {}, body: buffer.subarray(0, readSync(fd, buffer, 0, takeBytes, i.offset)) }
      } finally {
        closeSync(fd)
      }
    },
    drop_file: async (i) => {
      chromeOf(i.profile).dropDownload(i.id)
      return {}
    },
    sleep: async (i) => {
      await chromes.get(i.profile)?.stop('asked')
      return {}
    },
    wipe: async (i) => {
      await chromeOf(i.profile).wipe()
      rmSync(handover(i.profile), { recursive: true, force: true })
      return {}
    },
  }

  const closeAll = async () => {
    await Promise.all([...chromes.values()].map((c) => c.stop('asked')))
    for (const c of chromes.values()) c.flush()
  }

  const server = await serveProgram<Requests, Events>({
    socket: config.socket,
    handlers,
    async onGone() {
      films?.stop()
      await shooter.cancel()
      await closeAll()
      chromes.clear()
    },
    log: (message) => log(`browser ${message}`),
  })

  const tick = setInterval(() => {
    films?.sweep()
    const running = [...chromes.values()].filter((c) => c.running)
    if (!running.length) return
    for (const c of running) {
      c.lookAtGraphics()
      if (!c.watched && Date.now() - c.lastUsed > live.idleMs) void c.stop('idle')
    }
    const used = treeMemory(running.flatMap((c) => c.pid ?? []))
    for (const c of running) {
      const limit = Math.max(c.promisedMb ?? 0, live.maxMemoryMb)
      if ((used.get(c.pid ?? 0) ?? 0) > limit) void c.stop('memory')
    }
  }, 5_000)
  const minutely = setInterval(() => {
    for (const c of chromes.values()) void c.saveCookies()
  }, 60_000)
  announce()

  return {
    whenDisconnected: server.whenDisconnected,
    async stop() {
      clearInterval(tick)
      clearInterval(minutely)
      server.close()
      films?.stop()
      await shooter.cancel()
      await closeAll()
    },
    /** For the last moment of the process, when nothing can be waited for. */
    kill() {
      films?.stop()
      shooter.kill()
      for (const c of chromes.values()) c.kill()
    },
  }
}
