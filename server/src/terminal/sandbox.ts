/** Where a project's commands run. One way for Linux (linux.ts), a weaker one for a Mac (macos.ts). */
import { existsSync, lstatSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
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

/** `exited` comes when it was collected. Until then the system gives its number to nobody else, afterwards it may. */
export type First = { readonly pid: number; readonly exited: Promise<unknown> }

/** One project's place: its folder, its user and its only way out. */
export type Place = {
  readonly home: string
  /** What to start so that `argv` runs inside and nowhere else, with `within` given to it alone. */
  enter(argv: readonly string[], within: Within): Promise<Start>
  /** Where this program reaches the one port of the project that an app is developed at. */
  readonly dev: { readonly socket: string; readonly port: number }
  /** What the project's own commands are told. */
  readonly env: Readonly<Record<string, string>>
  /** What the folder takes on the disk, also the parts the project closed to itself. */
  diskKb(): Promise<number>
  /** Told the first process of each command. Where projects have no user of their own, all there is to go by. */
  started(first: First): void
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
/** What the settings say of a place. */
export type Given = {
  /** How many processes it may have. Asked for each command. */
  readonly processes: () => number
  /** null: the system's own. */
  readonly timeZone: string | null
}

/** One word of a shell script, whatever is in it. */
export const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`

export type Sandbox = {
  readonly kind: 'linux' | 'macos'
  /** Tries every promise this program makes about projects. Without them there is no terminal. */
  check(): Promise<{ readonly problem: Problem; readonly detail: string } | null>
  open(project: string, exit: Exit, given: Given): Promise<Place>
  /** The folders there are. */
  projects(): readonly string[]
  /** false when something of the project still runs: the folder then stays. */
  remove(project: string): Promise<boolean>
  /** For the last moment of the program. */
  kill(): void
}

export const bridgePort = 3128
export const devPort = 5173

/** The same words everywhere: programs disagree on which case they read. */
export function commonEnv(
  home: string,
  proxyPort: number,
  devPort: number,
  { kit, timeZone }: { readonly kit: string | null; readonly timeZone: string | null },
): Record<string, string> {
  const proxy = `http://127.0.0.1:${proxyPort}`
  const direct = 'localhost,127.0.0.1,::1'
  return {
    HOME: home,
    SHELL: '/bin/bash',
    LANG: 'C.UTF-8',
    TERM: 'xterm-256color',
    TMPDIR: `${home}/.tmp`,
    AINA_DEV_PORT: String(devPort),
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
    // Bun looks no further than a folder it may not list, as the one above every project's is.
    ...(kit ? { NODE_PATH: kit } : {}),
    ...(timeZone ? { TZ: timeZone } : {}),
  }
}

/**
 * What every project finds without a network: a folder named `node_modules` above its own, where Node, tsc and
 * Vite look by themselves. The packages stand once on the machine and nobody can write to them.
 */
export function linkKit(workspaces: string, kit: string | null) {
  const link = join(workspaces, 'node_modules')
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link)
  if (kit && !existsSync(link)) symlinkSync(kit, link)
}

/** Everything `roots` started: by who started whom, and by session for what was left behind. */
export function familyOf<P extends OwnProcess>(roots: ReadonlySet<number>, all: readonly P[]): P[] {
  const members = new Set(roots)
  let size = 0
  while (size !== members.size) {
    size = members.size
    for (const p of all) if (members.has(p.parent) || (p.session > 0 && roots.has(p.session))) members.add(p.pid)
  }
  return all.filter((p) => members.has(p.pid))
}

/** The platform's own commands for the project, beside the packages they need. */
export const kitTools = (kit: string) => join(kit, '..', 'bin')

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
