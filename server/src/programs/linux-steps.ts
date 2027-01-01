/**
 * The way from root to a user and a network of its own, as command lines: for a project's commands
 * (terminal/) and for the server side of an app (backend/). Until its last step nothing a project can change
 * takes part: every program is named by its whole path, found once at the start, and they get a fixed
 * environment and `/` to stand in. `env` is that last step, and the first one that knows the project's PATH,
 * its other variables and its folder.
 */

/** Where a program stands and what it is told. */
export type Within = { readonly cwd: string; readonly env: Readonly<Record<string, string>> }
/** What a program beside aina really starts. On the way in it still is root, so `within` is not the project's yet. */
export type Start = Within & { readonly argv: readonly string[] }
/** Held by the kernel, for what starts and everything it starts. */
export type Limits = {
  /** How soon the kernel takes it when memory runs out: the higher, the sooner. */
  readonly oom: number
  /** Processes and threads together. */
  readonly processes: number
  /** More switches of `prlimit`. */
  readonly also?: readonly string[]
}

/** All that can be done with files, as `setpriv` names it. */
const fileRights = [
  ...(['execute', 'read-file', 'read-dir', 'write-file', 'remove-dir', 'remove-file', 'make-dir'] as const),
  ...(['make-reg', 'make-sock', 'make-fifo', 'make-sym', 'make-char', 'make-block', 'refer', 'truncate'] as const),
]
type FileRight = (typeof fileRights)[number]
const without = (...left: readonly FileRight[]) => fileRights.filter((r) => !left.includes(r))
/**
 * What Landlock can be told to refuse, by the age of the kernel: Linux 6.2 and later, 5.19, and 5.13. A kernel
 * takes no list with a word it does not know.
 */
export const knownRights: readonly (readonly FileRight[])[] = [
  fileRights,
  without('truncate'),
  without('truncate', 'refer'),
]
/** The only files there are for a process and all it starts, held by the kernel (Landlock). */
type Files = {
  /** What is refused everywhere else: one of `knownRights`. */
  readonly rights: readonly FileRight[]
  /** Folders to read and to start programs from. */
  readonly read: readonly string[]
  /** Files to read, that are not in one of those. */
  readonly files: readonly string[]
  /** Devices, which can be written to and keep nothing. */
  readonly devices: readonly string[]
  /** The one folder that is its own. */
  readonly own: string
}
/** 'none' only when the kernel itself says so: not built in (ENOSYS) or not started (EOPNOTSUPP). For Perl. */
export const askLandlock = `my $r = syscall(444, 0, 0, 1);
print $r > 0 ? "abi $r" : ($! == 38 || $! == 95) ? 'none' : "refused: $!"`
/** What a process and all it starts are shut off from, for good. */
export type Closed = {
  /** null: `root` closes them instead. */
  readonly files: Files | null
  /** Where the kernel has no Landlock: the folder that is all there is, and the namespaces it must not be in. */
  readonly root?: { readonly path: string; readonly net: string; readonly ipc: string }
  /** A file with the program the kernel runs before each of its calls (seccomp). */
  readonly calls?: string
  /** A Unix socket it is connected to before that, and finds as descriptor 3. */
  readonly socket?: string
}
/** Nothing else here can connect a socket and hand it on. `$^F`: Perl would close one that is 3 already on the way. */
const connectAndGo = `use Socket; use POSIX (); $^F = 3; my $s;
socket($s, AF_UNIX, SOCK_STREAM, 0) && connect($s, sockaddr_un(shift)) or die "no socket: $!";
POSIX::dup2(fileno($s), 3) or die "no descriptor: $!";
exec { $ARGV[0] } @ARGV or die $!`
/**
 * The same, and from there on the folder it is given is all there is. No folder stays open: from one that lies
 * outside, all else could be reached. Without rights in its namespace there is no way back (Linux: a second chroot
 * needs CAP_SYS_CHROOT, and whoever is in one gets no new user namespace to have that in).
 */
const connectRootAndGo = `use Socket; use Errno; use POSIX (); $^F = 3; my $s;
my ($path, $root, $net, $ipc) = splice(@ARGV, 0, 4);
my ($in, $shares) = map { readlink("/proc/self/ns/$_") // die "not_apart: its $_ cannot be told: $!" } 'net', 'ipc';
$in ne $net or die 'no_network: the network of the program';
$shares ne $ipc or die 'not_apart: the shared memory of the program';
sub lines { open(my $f, '<', "/proc/self/net/$_[0]") or $!{ENOENT} && $_[1] ? return () : die "$_[0]: $!"; <$f> }
die 'no_network: a route' if grep { !/^Iface|^\\s*$/ } lines('route');
die 'no_network: an address' if grep { !/ lo$/ } lines('if_inet6', 1);
if ($path) { socket($s, AF_UNIX, SOCK_STREAM, 0) && connect($s, sockaddr_un($path)) or die "no socket: $!" }
chroot($root) && chdir('/') or die "no root: $!";
-e '/proc' and die 'the root is what it was';
if ($path) { POSIX::dup2(fileno($s), 3) or die "no descriptor: $!" }
for my $fd (0 .. 255) { my @s = POSIX::fstat($fd); die "folder $fd is open" if @s && ($s[2] & 0170000) == 0040000 }
exec { $ARGV[0] } @ARGV or die $!`

export const systemPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
export const system: Within = { cwd: '/', env: { PATH: systemPath } }

const names = [
  ...(['bash', 'choom', 'chown', 'du', 'env', 'ip', 'mkdir', 'nsenter'] as const),
  ...(['perl', 'prlimit', 'setpriv', 'sh', 'unshare'] as const),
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

/**
 * `guard`: a seccomp filter (programs/seccomp.ts) put on a project's commands so they cannot unshare into a
 * fresh namespace after the setup steps made their sandbox. The setup itself runs before it is installed.
 */
export function createSteps(t: Tools, guard?: string) {
  const guarded = guard ? { calls: guard } : undefined
  const limits = ({ oom, processes, also = [] }: Limits) => [
    ...[t.choom, '-n', `${oom}`, '--'],
    ...[t.prlimit, `--nproc=${processes}:${processes}`, '--core=0', ...also, '--'],
  ]
  const asUser = (uid: number) => [
    ...[t.setpriv, '--reuid', `${uid}`, '--regid', `${uid}`, '--clear-groups'],
    ...['--no-new-privs', '--inh-caps', '-all', '--'],
  ]
  const only = ({ rights, read, files, devices, own }: Files) => {
    const rule = (what: readonly FileRight[], path: string) => [
      '--landlock-rule',
      `path-beneath:${what.join(',')}:${path}`,
    ]
    return [
      ...['--landlock-access', `fs:${rights.join(',')}`],
      ...read.flatMap((path) => rule(['execute', 'read-file', 'read-dir'], path)),
      ...files.flatMap((path) => rule(['read-file'], path)),
      ...devices.flatMap((path) => rule(['read-file', 'write-file'], path)),
      ...rule(
        rights.filter((r) => r !== 'make-char' && r !== 'make-block'),
        own,
      ),
    ]
  }
  const withoutRights = ({ files, root, calls, socket }: Partial<Closed> = {}) => [
    ...(root
      ? [t.perl, '-e', connectRootAndGo, socket ?? '', root.path, root.net, root.ipc]
      : socket
        ? [t.perl, '-e', connectAndGo, socket]
        : []),
    ...[t.setpriv, '--inh-caps', '-all', '--ambient-caps', '-all'],
    ...(files ? only(files) : []),
    ...(calls ? ['--seccomp-filter', calls] : []),
    '--',
  ]
  const as = ({ cwd, env }: Within) => [t.env, '-i', '-C', cwd, ...Object.entries(env).map(([k, v]) => `${k}=${v}`)]
  const start = (argv: readonly string[]): Start => ({ argv, ...system })
  /** A project's commands go before the program that runs them does. */
  const command = (processes: number): Limits => ({ oom: 500, processes })

  /** In a new network that holds nothing but loopback. */
  const alone = (uid: number, held: Limits, argv: readonly string[], within: Within, closed?: Partial<Closed>) =>
    start([
      ...[...limits(held), ...asUser(uid)],
      ...[t.unshare, '--user', '--map-current-user', '--keep-caps', '--net', '--ipc', '--'],
      ...[t.sh, '-c', '"$0" link set lo up && exec "$@"', t.ip],
      ...[...withoutRights(closed), ...as(within), ...argv],
    ])

  return {
    /** Only as another user. For small jobs of this program itself. */
    user: (uid: number, argv: readonly string[]) => start([...asUser(uid), ...argv]),
    /** A project's place, in a new network of its own. */
    apart: (uid: number, processes: number, argv: readonly string[]) =>
      alone(uid, command(processes), argv, system, guarded),
    /** The same with limits and surroundings of one's own, and shut off as `closed` says, for what runs by itself. */
    alone,
    /** In the network that process `holder` keeps. */
    enter: (uid: number, holder: number, processes: number, argv: readonly string[], within: Within) =>
      start([
        ...[...limits(command(processes)), ...asUser(uid)],
        ...[t.nsenter, '--preserve-credentials', '--user', '--net', '--ipc', '-t', `${holder}`, '--'],
        ...[...withoutRights(guarded), ...as(within), ...argv],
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
