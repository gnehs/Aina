/**
 * A Mac, for trying Aina out: `sandbox-exec` around each command. Weaker than Linux, because everything
 * runs as the person who started Aina, so it is off unless AINA_TERMINAL=macos asks for it.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { startProxy } from '../programs/proxy'
import { profile } from './macos-profile'
import type { Problem } from './protocol'
import { commonEnv, familyOf, type OwnProcess, type Place, type Sandbox, signal } from './sandbox'

const path = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

/** `born` tells a process from a later one with the same number. */
type Seen = OwnProcess & { readonly born: string }
function everyone(): Seen[] {
  const lines = Bun.spawnSync(['/bin/ps', '-axo', 'pid=,ppid=,pgid=,rss=,lstart=']).stdout.toString().trim().split('\n')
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

export function createMacos(opts: {
  readonly workspaces: string
  readonly runtime: string
  readonly processes: number
}): Sandbox {
  /** Every process ever seen below this program, while it lives: one that left its parent is still known. */
  const known = new Map<string, Map<number, string>>()
  /** The first process of each command. */
  const roots = new Map<string, Set<number>>()
  const developer = Bun.which('xcode-select')
    ? Bun.spawnSync(['xcode-select', '-p'], { stderr: 'ignore' }).stdout.toString().trim()
    : ''
  // The real tools, not the ones that ask Xcode where they are and want to write a cache outside.
  const own = developer ? ['usr/bin', 'Toolchains/XcodeDefault.xctoolchain/usr/bin'].map((p) => join(developer, p)) : []
  const tools = [...own, dirname(process.execPath), ...path].filter((p) => existsSync(p))
  const sdk = developer
    ? Bun.spawnSync(['xcrun', '--show-sdk-path'], { stderr: 'ignore' }).stdout.toString().trim()
    : ''

  const inside = (home: string, port: number, argv: readonly string[]) => [
    '/usr/bin/sandbox-exec',
    '-D',
    `HOME=${home}`,
    '-D',
    `RUN=${join(realpathSync(opts.runtime), home.split('/').at(-1) ?? '')}`,
    '-p',
    profile({ port, read: [realpathSync(process.execPath), join(import.meta.dir, '..')] }),
    ...argv,
  ]

  function membersOf(project: string): Seen[] {
    const all = everyone()
    const mine = known.get(project) ?? new Map<number, string>()
    const alive = all.filter((p) => mine.get(p.pid) === p.born)
    const start = new Set([...alive.map((p) => p.pid), ...(roots.get(project) ?? [])])
    const family = new Set(familyOf(start, all).map((p) => p.pid))
    const found = all.filter((p) => family.has(p.pid) && p.pid !== process.pid)
    known.set(project, new Map(found.map((p) => [p.pid, p.born])))
    return found
  }
  async function end(project: string) {
    for (let i = 0; i < 40; i++) {
      const left = membersOf(project)
      if (!left.length) return
      for (const p of left) signal(p.pid, 'SIGKILL')
      await Bun.sleep(25)
    }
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
      rmSync(opts.runtime, { recursive: true, force: true })
      mkdirSync(opts.runtime, { recursive: true, mode: 0o700 })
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
        if (run(`cat '${join(other, 'x')}'`).success || run(`ls '${homedir()}'`).success) return no('not_apart')
        const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('reached') })
        const reached = run(`exec 3<>/dev/tcp/127.0.0.1/${server.port}`).success
        await server.stop(true)
        if (reached) return no('no_network')
        const clipboard = run('/usr/bin/pbpaste -Prefer txt >/dev/null && /usr/bin/pbcopy </dev/null')
        const script = run(`/usr/bin/osascript -e 'tell application "Finder" to get name of startup disk'`)
        if (clipboard.success || script.success) return no('not_apart', 'AppleScript')
        return null
      } finally {
        for (const dir of [mine, other]) rmSync(dir, { recursive: true, force: true })
      }
    },

    async open(project, exit) {
      const dir = join(opts.workspaces, project)
      mkdirSync(join(dir, '.tmp'), { recursive: true, mode: 0o700 })
      const home = realpathSync(dir)
      const run = join(realpathSync(opts.runtime), project)
      mkdirSync(run, { recursive: true, mode: 0o700 })
      const proxy = await startProxy(exit)
      const mine = new Set<number>()
      roots.set(project, mine)
      const place: Place = {
        home,
        env: {
          ...commonEnv(home, proxy.port),
          LANG: 'en_US.UTF-8',
          BASH_SILENCE_DEPRECATION_WARNING: '1',
          ...(sdk ? { SDKROOT: sdk } : {}),
          PATH: [`${home}/.local/bin`, `${home}/.bun/bin`, ...tools].join(':'),
        },
        enter: async (argv) => inside(home, proxy.port, argv),
        started: (pid) => mine.add(pid),
        script(name, text) {
          const file = join(run, name)
          writeFileSync(file, text, { mode: 0o600 })
          return file
        },
        dropScript: (name) => rmSync(join(run, name), { force: true }),
        processes: () => membersOf(project),
        recheck: () => proxy.recheck(),
        async close() {
          await end(project)
          proxy.stop()
          known.delete(project)
          roots.delete(project)
          rmSync(run, { recursive: true, force: true })
        },
      }
      return place
    },

    async remove(project) {
      await end(project)
      rmSync(join(opts.workspaces, project), { recursive: true, force: true })
    },

    kill() {
      for (const project of roots.keys()) for (const p of membersOf(project)) signal(p.pid, 'SIGKILL')
    },
  }
}
