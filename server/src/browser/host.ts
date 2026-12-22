/**
 * The browser program: every person's browsers, within limits, behind one Unix socket. It answers one
 * aina at a time, and when that connection ends every browser is closed with it.
 */
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { cleanName } from '../core/filename'
import { type Chrome, createChrome } from './chrome'
import { footprintKb } from './footprint'
import { createGraphics } from './graphics'
import {
  BrowserFailure,
  type EventName,
  type Events,
  encodeFrame,
  type FromBrowser,
  frameReader,
  type GraphicsReport,
  type RequestName,
  type Requests,
  type ToBrowser,
} from './protocol'

export type HostConfig = {
  readonly socket: string
  /** Holds one folder per person: `<user>/browser/<project>`. */
  readonly users: string
  readonly chromium: string | null
  readonly graphics: GraphicsReport['asked']
  readonly allowPrivate: readonly string[]
  readonly realDns: readonly string[]
  readonly denyHosts: readonly string[]
  readonly maxBrowsers: number
  readonly maxPerPerson: number
  readonly maxMemoryMb: number
  readonly idleMs: number
  readonly maxDownloadBytes: number
  readonly words: { readonly hidden: string; readonly captcha: string }
}

const takeBytes = 1024 * 1024
/** A browser used this recently is not closed to make room for another. */
const inUseMs = 60_000

/** Pid, parent and resident KB from /proc/<pid>/stat. The name before the last `)` may hold anything. */
export function parseStat(stat: string): [number, number, number] {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return [Number.parseInt(stat, 10), Number(rest[1]), Number(rest[21]) * 4]
}

/** Containers have no `ps`, so Linux is read from /proc. */
function processes(): [number, number, number][] {
  if (process.platform === 'linux') {
    return readdirSync('/proc').flatMap((pid) => {
      if (!/^\d+$/.test(pid)) return []
      try {
        return [parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))]
      } catch {
        return []
      }
    })
  }
  const lines = Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,rss=']).stdout.toString().trim().split('\n')
  return lines.map((l) => {
    const [pid = 0, parent = 0, rss = 0] = l.trim().split(/\s+/).map(Number)
    return [pid, parent, rss]
  })
}

/** Memory of a process and everything it started, in MB. Pages they share count once. */
export function treeMemory(roots: readonly number[]): Map<number, number> {
  const children = new Map<number, number[]>()
  const own = new Map<number, number>()
  for (const [pid, parent, rss] of processes()) {
    children.set(parent, [...(children.get(parent) ?? []), pid])
    own.set(pid, rss)
  }
  const proportional = (pid: number) => {
    if (process.platform !== 'linux') return footprintKb(pid) ?? own.get(pid) ?? 0
    try {
      return Number(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)?.[1] ?? own.get(pid) ?? 0)
    } catch {
      return own.get(pid) ?? 0
    }
  }
  const sum = (pid: number): number => proportional(pid) + (children.get(pid) ?? []).reduce((n, c) => n + sum(c), 0)
  return new Map(roots.map((pid) => [pid, sum(pid) / 1024]))
}

export async function startHost(config: HostConfig, log: (message: string) => void = console.error) {
  const graphics = createGraphics(config.graphics, log)
  const chromes = new Map<string, Chrome>()
  const incoming = join(config.users, '.incoming')
  rmSync(incoming, { recursive: true, force: true })
  mkdirSync(incoming, { recursive: true, mode: 0o700 })
  let client: Socket | null = null

  const send = (m: FromBrowser, body?: Uint8Array) => client?.write(encodeFrame(m, body))
  const emit = <N extends EventName>(event: N, value: Events[N]) => {
    if (event === 'stopped' && (value as Events['stopped']).why === 'crashed') graphics.crashed()
    send({ event, value } as FromBrowser)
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
      rules: { allowPrivate: config.allowPrivate, denyHosts: config.denyHosts, realDns: config.realDns },
      graphics,
      maxDownloadBytes: config.maxDownloadBytes,
      words: config.words,
      emit,
    })
    chrome.onFrame((tab, size, jpeg) => send({ event: 'frame', value: { profile, tab: tab.id, ...size } }, jpeg))
    chromes.set(profile, chrome)
    return chrome
  }

  /** The profile's browser, with room made for it if it has to start. */
  let making: Promise<unknown> = Promise.resolve()
  async function ready(profile: string): Promise<Chrome> {
    if (!config.chromium) throw new BrowserFailure('no_chromium')
    const chrome = chromeOf(profile)
    chrome.touch()
    await chrome.stopped()
    if (chrome.running) return chrome
    const turn = making.then(async () => {
      const person = profile.split('/')[0]
      for (;;) {
        const others = [...chromes].filter(([k, c]) => k !== profile && c.running)
        const own = others.filter(([k]) => k.split('/')[0] === person)
        const over = own.length >= config.maxPerPerson ? own : others.length >= config.maxBrowsers ? others : null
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
    person = false,
  ): Promise<T> {
    const turn = chromeOf(i.profile).turn(i.lane, person)
    return work(await ready(i.profile), turn)
  }

  /** A handed-over file, by the id put_file gave. Nothing outside that folder can be named. */
  const handedOver = (id: string) => {
    const dir = resolve(incoming, id)
    if (!dir.startsWith(incoming + sep) || !/^[\w-]+$/.test(id)) throw new BrowserFailure('internal', 'file')
    const name = readFileSync(join(dir, '.name'), 'utf8')
    return join(dir, name)
  }

  type Handler<N extends RequestName> = (
    input: Requests[N]['in'],
    body: Buffer,
  ) => Promise<Requests[N]['out'] | { value: Requests[N]['out']; body: Uint8Array }>
  const handlers: { readonly [N in RequestName]: Handler<N> } = {
    hello: async () => ({ version: config.chromium, graphics: graphics.report() }),
    tabs: async ({ profile }) => {
      const c = chromeOf(profile)
      return { running: c.running, tabs: c.tabs() }
    },
    navigate: (i) => inTurn(i, (c, turn) => c.navigate(i.lane, turn, i.tab, i.url), i.person),
    read: (i) => inTurn(i, (c, turn) => c.read(i.lane, turn, i.tab, i.from, i.limit)),
    act: (i) => inTurn(i, (c, turn) => c.act(i.lane, turn, i.tab, i.action, i.pass, handedOver)),
    inspect: (i) => inTurn(i, (c, turn) => c.inspect(i.lane, turn, i.tab, i.ref)),
    screenshot: async (i) => {
      const { tab, jpeg } = await inTurn(i, (c, turn) => c.screenshot(i.lane, turn, i.tab))
      return { value: tab, body: jpeg }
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
      await (await ready(i.profile)).watch(i.tab)
      return {}
    },
    unwatch: async (i) => {
      await chromeOf(i.profile).unwatch(i.tab)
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
      await chromeOf(i.profile).answerChooser(i.tab, i.files.map(handedOver))
      return {}
    },
    put_file: async (i, body) => {
      const id = i.id ?? randomUUID()
      if (i.id === null) {
        mkdirSync(join(incoming, id), { mode: 0o700 })
        await Bun.write(join(incoming, id, '.name'), cleanName(i.name))
      }
      appendFileSync(handedOver(id), body, { mode: 0o600 })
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
      return {}
    },
  }

  const handle = <N extends RequestName>(name: N, input: Requests[N]['in'], body: Buffer) => handlers[name](input, body)

  async function answer(m: ToBrowser, body: Buffer) {
    try {
      const r = await handle(m.name, m.input, body)
      if ('body' in r && r.body instanceof Uint8Array) send({ id: m.id, ok: true, value: r.value }, r.body)
      else send({ id: m.id, ok: true, value: r })
    } catch (e) {
      if (e instanceof BrowserFailure) return send({ id: m.id, ok: false, code: e.code, detail: e.detail })
      log(`browser ${m.name}: ${e instanceof Error ? e.message : String(e)}`)
      send({ id: m.id, ok: false, code: 'internal', detail: '' })
    }
  }

  const closeAll = async () => {
    await Promise.all([...chromes.values()].map((c) => c.stop('asked')))
  }

  let onDisconnect: (() => void) | null = null
  mkdirSync(dirname(config.socket), { recursive: true, mode: 0o700 })
  rmSync(config.socket, { force: true })
  const server = createServer((socket) => {
    if (client) return socket.destroy()
    client = socket
    const read = frameReader<ToBrowser>((m, body) => void answer(m, Buffer.from(body)))
    socket.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      client = null
      void closeAll().then(() => {
        chromes.clear()
        onDisconnect?.()
      })
    })
  })
  await new Promise<void>((done, reject) => {
    server.once('error', reject)
    server.listen(config.socket, () => done())
  })
  chmodSync(config.socket, 0o600)

  const tick = setInterval(() => {
    const running = [...chromes.values()].filter((c) => c.running)
    if (!running.length) return
    for (const c of running) {
      c.lookAtGraphics()
      if (!c.watched && Date.now() - c.lastUsed > config.idleMs) void c.stop('idle')
    }
    const used = treeMemory(running.flatMap((c) => c.pid ?? []))
    for (const c of running) if ((used.get(c.pid ?? 0) ?? 0) > config.maxMemoryMb) void c.stop('memory')
  }, 5_000)
  const minutely = setInterval(() => {
    for (const c of chromes.values()) void c.saveCookies()
  }, 60_000)

  return {
    whenDisconnected(then: () => void) {
      onDisconnect = then
    },
    async stop() {
      clearInterval(tick)
      clearInterval(minutely)
      server.close()
      client?.destroy()
      await closeAll()
      rmSync(config.socket, { force: true })
    },
    /** For the last moment of the process, when nothing can be waited for. */
    kill() {
      for (const c of chromes.values()) c.kill()
    },
  }
}
