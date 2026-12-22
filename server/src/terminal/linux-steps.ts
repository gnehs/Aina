/**
 * The way from root to a project's own user and network, as command lines. Until its last step nothing a
 * project can change takes part: every program is named by its whole path, found once at the start, and
 * they get a fixed environment and `/` to stand in. `env` is that last step, and the first one that knows
 * the project's PATH, its other variables and its folder.
 */
import type { Start, Within } from './sandbox'

export const systemPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
export const system: Within = { cwd: '/', env: { PATH: systemPath } }

const names = [
  ...(['bash', 'choom', 'chown', 'du', 'env', 'ip', 'mkdir', 'nsenter'] as const),
  ...(['prlimit', 'setpriv', 'sh', 'unshare'] as const),
]
type ToolName = (typeof names)[number]
/** Whole paths. */
export type Tools = Readonly<Record<ToolName, string>>

/** The system's own, whatever PATH this program was started with. */
export function findTools(path = systemPath): Tools | { readonly missing: ToolName } {
  const found: Partial<Record<ToolName, string>> = {}
  for (const name of names) {
    const file = Bun.which(name, { PATH: path })
    if (!file) return { missing: name }
    found[name] = file
  }
  return found as Tools
}

export function createSteps(t: Tools) {
  const limits = (processes: number) => [
    ...[t.choom, '-n', '500', '--'],
    ...[t.prlimit, `--nproc=${processes}:${processes}`, '--core=0', '--'],
  ]
  const asUser = (uid: number) => [
    ...[t.setpriv, '--reuid', `${uid}`, '--regid', `${uid}`, '--clear-groups'],
    ...['--no-new-privs', '--inh-caps', '-all', '--'],
  ]
  const withoutRights = [t.setpriv, '--inh-caps', '-all', '--ambient-caps', '-all', '--']
  const as = ({ cwd, env }: Within) => [t.env, '-i', '-C', cwd, ...Object.entries(env).map(([k, v]) => `${k}=${v}`)]
  const start = (argv: readonly string[]): Start => ({ argv, ...system })

  return {
    /** Only as another user. For small jobs of this program itself. */
    user: (uid: number, argv: readonly string[]) => start([...asUser(uid), ...argv]),
    /** In a new network that holds nothing but loopback. */
    apart: (uid: number, processes: number, argv: readonly string[]) =>
      start([
        ...[...limits(processes), ...asUser(uid)],
        ...[t.unshare, '--user', '--map-current-user', '--keep-caps', '--net', '--ipc', '--'],
        ...[t.sh, '-c', '"$0" link set lo up && exec "$@"', t.ip],
        ...[...withoutRights, ...as(system), ...argv],
      ]),
    /** In the network that process `holder` keeps. */
    enter: (uid: number, holder: number, processes: number, argv: readonly string[], within: Within) =>
      start([
        ...[...limits(processes), ...asUser(uid)],
        ...[t.nsenter, '--preserve-credentials', '--user', '--net', '--ipc', '-t', `${holder}`, '--'],
        ...[...withoutRights, ...as(within), ...argv],
      ]),
  }
}

/** Prints what `apartProblem` reads, from inside a project's place. */
export const lookAround = `echo "net=$(readlink /proc/self/ns/net)"
echo "up=$(ip -o link show up | cut -d: -f2 | tr -d ' ' | tr '\\n' ' ')"
grep -E '^(CapEff|NoNewPrivs)' /proc/self/status`

/** What is not as promised, told from inside. `own` is this program's network, which no project may be in. */
export function apartProblem(seen: string, own: string): 'no_network' | 'not_apart' | null {
  const said = (name: string) => seen.match(new RegExp(`^${name}[=:][ \\t]*(.*?)[ \\t]*$`, 'm'))?.[1]
  const net = said('net')
  if (!net?.startsWith('net:[') || net === own || said('up') !== 'lo') return 'no_network'
  return /^0+$/.test(said('CapEff') ?? '') && said('NoNewPrivs') === '1' ? null : 'not_apart'
}
