/**
 * A Mac, for trying Aina out: `sandbox-exec` around each command. Weaker than Linux, because everything
 * runs as the person who started Aina, so it is off unless AINA_TERMINAL=macos asks for it.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { startProxy } from '../programs/proxy'
import { answerAt } from './dev'
import { createFamily, type Family, type Seen } from './macos-family'
import { profile } from './macos-profile'
import type { Problem } from './protocol'
import { commonEnv, folderKb, kitPnpm, kitTools, linkKit, type Place, type Sandbox, signal } from './sandbox'

const path = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

export function everyone(): Seen[] {
  // When a process began is told in the time of the zone, and this Mac may move to another one meanwhile.
  const ps = Bun.spawnSync(['/bin/ps', '-axo', 'pid=,ppid=,pgid=,rss=,lstart='], { env: { TZ: 'UTC', LC_ALL: 'C' } })
  const lines = ps.stdout.toString().trim().split('\n')
  return lines.map((l) => {
    const [pid = 0, parent = 0, session = 0, memoryKb = 0, ...born] = l.trim().split(/\s+/)
    return {
      pid: Number(pid),
      parent: Number(parent),
      session: Number(session),
      memoryKb: Number(memoryKb),
      born: born.join(' '),
    }
  })
}

/**
 * Whether commands can read or write the clipboard, each by itself. On the pasteboard for rulers, which
 * nobody misses: the person's own may be empty, which proves nothing, and is not this program's to change.
 * It is one for the whole Mac, so only what was put there for this look counts, and only if it stayed.
 */
function reachesClipboard(run: (script: string) => Bun.SyncSubprocess<'pipe', 'pipe'>): 'read' | 'write' | null {
  const ruler = (tool: string, text?: string) =>
    Bun.spawnSync([tool, '-pboard', 'ruler'], { env: {}, stdin: text ? Buffer.from(text) : 'ignore' }).stdout.toString()
  for (let i = 0; i < 5; i++) {
    const [outside, inside] = [crypto.randomUUID(), crypto.randomUUID()]
    ruler('/usr/bin/pbcopy', outside)
    const read = run('/usr/bin/pbpaste -pboard ruler').stdout.toString()
    const stayed = ruler('/usr/bin/pbpaste') === outside
    const wrote = run(`echo ${inside} | /usr/bin/pbcopy -pboard ruler`).success
    const after = ruler('/usr/bin/pbpaste')
    if (read) return 'read'
    if (wrote || after.includes(inside)) return 'write'
    if (stayed) {
      ruler('/usr/bin/pbcopy')
      return null
    }
  }
  // Nothing stays there from outside either: no clipboard to reach, as over SSH with nobody logged in.
  return null
}

const freePort = () =>
  new Promise<number>((done, reject) => {
    const probe = createServer().once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const at = probe.address()
      probe.close(() => (at && typeof at === 'object' ? done(at.port) : reject(new Error('no port'))))
    })
  })
function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
/** Which processes answer at a port of this Mac. */
const listenersAt = (port: number) =>
  Bun.spawnSync(['/usr/sbin/lsof', '-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'], { stderr: 'ignore' })
    .stdout.toString()
    .split('\n')
    .flatMap((l) => (l.startsWith('p') ? [Number(l.slice(1))] : []))

/** Where the packages really are: the kit is links into Aina's own node_modules, and to its sdk. */
function kitFolders(kit: string | null): string[] {
  if (!kit) return []
  const names = ['*', '@*/*'].flatMap((g) => [...new Bun.Glob(g).scanSync({ cwd: kit, onlyFiles: false })])
  const real = names.map((n) => realpathSync(join(kit, n)).replace(/^(.*?\/node_modules)\/.*$/, '$1'))
  return [...new Set([realpathSync(kit), ...real])]
}

export function createMacos(opts: {
  readonly workspaces: string
  readonly runtime: string
  /** The packages every project finds (sandbox.ts), or null for none. */
  readonly kit: string | null
  readonly log: (message: string) => void
  /** Added to the profile, to try what happens when it no longer holds. */
  readonly moreRules?: string
}): Sandbox {
  let opens = 0
  /** What runs in each project that is open. */
  const families = new Map<string, Family>()
  const developer = existsSync('/usr/bin/xcode-select')
    ? Bun.spawnSync(['/usr/bin/xcode-select', '-p'], { stderr: 'ignore' }).stdout.toString().trim()
    : ''
  // The real tools, not the ones that ask Xcode where they are and want to write a cache outside.
  const own = developer ? ['usr/bin', 'Toolchains/XcodeDefault.xctoolchain/usr/bin'].map((p) => join(developer, p)) : []
  const tools = [...own, dirname(process.execPath), ...path].filter((p) => existsSync(p))
  if (opts.kit) {
    tools.push(join(opts.kit, '.bin'), kitTools(opts.kit))
    // Before one this Mac may have.
    tools.unshift(kitPnpm(opts.kit))
  }
  // As in the image: what asks for Node gets Bun, unless this Mac has a Node.
  const nodeIsBun = join(opts.runtime, 'bin')
  tools.push(nodeIsBun)
  const sdk = developer
    ? Bun.spawnSync(['/usr/bin/xcrun', '--show-sdk-path'], { stderr: 'ignore' }).stdout.toString().trim()
    : ''

  const inside = (home: string, port: number, argv: readonly string[]) => [
    '/usr/bin/sandbox-exec',
    '-D',
    `HOME=${home}`,
    '-D',
    `RUN=${join(realpathSync(opts.runtime), home.split('/').at(-1) ?? '')}`,
    '-p',
    profile({
      port,
      read: [
        realpathSync(process.execPath),
        join(import.meta.dir, '..'),
        join(realpathSync(opts.workspaces), 'node_modules'),
      ],
      run: kitFolders(opts.kit),
      kit: opts.kit && realpathSync(join(opts.kit, '..')),
    }) + (opts.moreRules ?? ''),
    ...argv,
  ]

  /** Whether nothing of the project is left. */
  async function end(project: string): Promise<boolean> {
    const family = families.get(project)
    if (!family) return true
    for (let i = 0; i < 40; i++) {
      const left = family.members()
      if (!left.length) return true
      for (const p of left) signal(p.pid, 'SIGKILL')
      await Bun.sleep(25)
    }
    const left = family.members()
    if (left.length) opts.log(`terminal ${project}: still runs ${left.map((p) => p.pid).join(', ')}`)
    return left.length === 0
  }

  const projects = () =>
    existsSync(opts.workspaces)
      ? readdirSync(opts.workspaces, { withFileTypes: true }).flatMap((d) =>
          d.isDirectory() && !d.name.startsWith('.') ? [d.name] : [],
        )
      : []

  return {
    kind: 'macos',
    projects,

    async check() {
      const no = (problem: Problem, detail = '') => ({ problem, detail })
      if (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec')) return no('system')
      mkdirSync(opts.workspaces, { recursive: true, mode: 0o700 })
      linkKit(opts.workspaces, opts.kit)
      rmSync(opts.runtime, { recursive: true, force: true })
      mkdirSync(nodeIsBun, { recursive: true, mode: 0o700 })
      symlinkSync(process.execPath, join(nodeIsBun, 'node'))
      const [mine, other] = ['.probe-a', '.probe-b'].map((n) => join(realpathSync(opts.workspaces), n))
      if (!mine || !other) return no('system')
      for (const dir of [mine, other]) mkdirSync(dir, { recursive: true })
      writeFileSync(join(other, 'x'), 'secret')
      writeFileSync(join(mine, 'x'), 'own')
      try {
        // Port 1 for the way out: nothing answers there.
        const run = (script: string) =>
          Bun.spawnSync(inside(mine, 1, ['/bin/bash', '-c', script]), { cwd: mine, env: { PATH: tools.join(':') } })
        const own = run('cat x')
        if (own.stdout.toString() !== 'own') return no('system', own.stderr.toString().trim())
        if (run(`cat '${join(other, 'x')}'`).success) return no('not_apart', "another project's files")
        if (run(`ls '${homedir()}'`).success) return no('not_apart', 'the home folder')
        const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('reached') })
        const reached = run(`exec 3<>/dev/tcp/127.0.0.1/${server.port}`).success
        await server.stop(true)
        if (reached) return no('no_network')
        const clipboard = reachesClipboard(run)
        if (clipboard) return no('not_apart', `clipboard, ${clipboard}`)
        const script = run(`/usr/bin/osascript -e 'tell application "Finder" to get name of startup disk'`)
        if (script.success) return no('not_apart', 'AppleScript')
        return null
      } finally {
        for (const dir of [mine, other]) rmSync(dir, { recursive: true, force: true })
      }
    },

    async open(project, exit, given) {
      const dir = join(opts.workspaces, project)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      chmodSync(dir, 0o700)
      mkdirSync(join(dir, '.tmp'), { recursive: true, mode: 0o700 })
      const home = realpathSync(dir)
      const run = join(realpathSync(opts.runtime), project)
      mkdirSync(run, { recursive: true, mode: 0o700 })
      const proxy = await startProxy(exit)
      const family = createFamily(everyone)
      families.set(project, family)
      // A short name: the path of a socket has 103 bytes to fit in.
      const dev = { socket: join(realpathSync(opts.runtime), `dev${++opens}`), port: await freePort() }
      let checked = { at: Number.NEGATIVE_INFINITY, pids: [] as number[] }
      const shutDev = await answerAt(dev.socket, async () => {
        // Every project and everything else on this Mac shares its ports, so whose server this is gets asked.
        if (performance.now() - checked.at > 1000 || !checked.pids.every(isAlive)) {
          const pids = listenersAt(dev.port)
          const own = new Set(family.members().map((p) => p.pid))
          if (!pids.length || !pids.every((pid) => own.has(pid))) return null
          checked = { at: performance.now(), pids }
        }
        return connect({ port: dev.port, host: '127.0.0.1' })
      })
      const place: Place = {
        home,
        dev,
        env: {
          ...commonEnv(home, proxy.port, dev.port, { kit: opts.kit, timeZone: given.timeZone }),
          LANG: 'en_US.UTF-8',
          BASH_SILENCE_DEPRECATION_WARNING: '1',
          ...(sdk ? { SDKROOT: sdk } : {}),
          PATH: [`${home}/.local/bin`, `${home}/.bun/bin`, ...tools].join(':'),
        },
        async enter(argv, within) {
          // A project that closed its folder to itself could never open it again: the way in ends there.
          chmodSync(home, 0o700)
          return { argv: inside(home, proxy.port, argv), ...within }
        },
        diskKb: () => folderKb('/usr/bin/du', home, { cwd: '/', env: {} }),
        started: family.started,
        script(name, text) {
          const file = join(run, name)
          writeFileSync(file, text, { mode: 0o600 })
          return file
        },
        dropScript: (name) => rmSync(join(run, name), { force: true }),
        processes: family.members,
        keeper: () => null,
        recheck: () => proxy.recheck(),
        async close() {
          await end(project)
          shutDev()
          proxy.stop()
          families.delete(project)
          rmSync(run, { recursive: true, force: true })
        },
      }
      return place
    },

    async sizeKb(project) {
      const dir = join(opts.workspaces, project)
      if (!lstatSync(dir, { throwIfNoEntry: false })) return 0
      return folderKb('/usr/bin/du', dir, { cwd: '/', env: {} })
    },

    within(project, argv) {
      const dir = join(opts.workspaces, project)
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null
      const home = join(realpathSync(opts.workspaces), project)
      // Port 1 for the way out: nothing answers there.
      return { argv: inside(home, 1, argv(home)), cwd: '/', env: { PATH: tools.join(':') } }
    },

    end,

    async remove(project) {
      if (!(await end(project))) return false
      rmSync(join(opts.workspaces, project), { recursive: true, force: true })
      return true
    },

    kill() {
      for (const family of families.values()) for (const p of family.members()) signal(p.pid, 'SIGKILL')
    },
  }
}
