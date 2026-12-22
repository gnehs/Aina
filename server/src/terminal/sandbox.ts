/** Where a project's commands run. One way for Linux (linux.ts), a weaker one for a Mac (macos.ts). */
import type { ProxyOptions } from '../programs/proxy'
import type { Problem } from './protocol'

export type OwnProcess = {
  readonly pid: number
  readonly parent: number
  readonly session: number
  readonly memoryKb: number
}

/** Where a program stands and what it is told. */
export type Within = { readonly cwd: string; readonly env: Readonly<Record<string, string>> }
/** What this program really starts. On the way in it still is root, so `within` is not the project's yet. */
export type Start = Within & { readonly argv: readonly string[] }

/** One project's place: its folder, its user and its only way out. */
export type Place = {
  readonly home: string
  /** What to start so that `argv` runs inside and nowhere else, with `within` given to it alone. */
  enter(argv: readonly string[], within: Within): Promise<Start>
  /** What the project's own commands are told. */
  readonly env: Readonly<Record<string, string>>
  /** What the folder takes on the disk, also the parts the project closed to itself. */
  diskKb(): Promise<number>
  /** Told the first process of each command. Where projects have no user of their own, all there is to go by. */
  started(pid: number): void
  /** Leaves a text where the project can read it, so it does not show in the list of processes. */
  script(name: string, text: string): string
  dropScript(name: string): void
  /** Everything that runs here, also what no longer belongs to a command. */
  processes(): readonly OwnProcess[]
  /** The one that only holds the place open and does nothing by itself. */
  keeper(): number | null
  /** The rules changed: end the connections they no longer cover. */
  recheck(): Promise<void>
  /** Ends everything that runs here. */
  close(): Promise<void>
}
export type Exit = Omit<ProxyOptions, 'socket'>

export type Sandbox = {
  readonly kind: 'linux' | 'macos'
  /** Tries every promise this program makes about projects. Without them there is no terminal. */
  check(): Promise<{ readonly problem: Problem; readonly detail: string } | null>
  open(project: string, exit: Exit): Promise<Place>
  /** The folders there are. */
  projects(): readonly string[]
  /** false when something of the project still runs: the folder then stays. */
  remove(project: string): Promise<boolean>
  /** For the last moment of the program. */
  kill(): void
}

export const bridgePort = 3128

/** The same words everywhere: programs disagree on which case they read. */
export function commonEnv(home: string, proxyPort: number): Record<string, string> {
  const proxy = `http://127.0.0.1:${proxyPort}`
  const direct = 'localhost,127.0.0.1,::1'
  return {
    HOME: home,
    SHELL: '/bin/bash',
    LANG: 'C.UTF-8',
    TERM: 'xterm-256color',
    TMPDIR: `${home}/.tmp`,
    http_proxy: proxy,
    https_proxy: proxy,
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    all_proxy: proxy,
    ALL_PROXY: proxy,
    no_proxy: direct,
    NO_PROXY: direct,
    NODE_USE_ENV_PROXY: '1',
    // The folder is the only thing they can write, and nothing outside it is theirs to break.
    PIP_BREAK_SYSTEM_PACKAGES: '1',
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
  }
}

/** Everything `roots` started: by who started whom, and by session for what was left behind. */
export function familyOf(roots: ReadonlySet<number>, all: readonly OwnProcess[]): OwnProcess[] {
  const members = new Set(roots)
  let size = 0
  while (size !== members.size) {
    size = members.size
    for (const p of all) if (members.has(p.parent) || (p.session > 0 && roots.has(p.session))) members.add(p.pid)
  }
  return all.filter((p) => members.has(p.pid))
}

export async function folderKb(du: string, dir: string, { cwd, env }: Within): Promise<number> {
  const job = Bun.spawn([du, '-skx', dir], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
  const kb = Number.parseInt(await new Response(job.stdout).text(), 10)
  if (Number.isNaN(kb)) throw new Error(`${du} gave no size`)
  return kb
}

export const signal = (pid: number, name: NodeJS.Signals) => {
  try {
    process.kill(pid, name)
  } catch {
    // Already gone.
  }
}
