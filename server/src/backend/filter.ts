/**
 * What a process, and all it will ever start, cannot ask of the kernel: the ways to others that Landlock
 * (programs/linux-steps.ts), which closes every file, says nothing about, and the ways to hold memory that no process is
 * seen to hold, so that the limit on memory (linux.ts) would not count it. The kernel runs this before each
 * call (seccomp), from before Bun starts. None of it can be taken back from inside.
 *
 * What stays: pipes and pairs of connected sockets, which is how programs are started and talked to. What
 * those may hold is counted (linux.ts).
 */

/** How the kernel names the two processors, and the calls on each. */
const kinds = {
  x64: {
    ...{ name: 0xc000003e, socket: 41, socketpair: 53, bind: 49, setsockopt: 54, unshare: 272, setns: 308 },
    ...{ clone: 56, clone3: 435, mmap: 9, memfd_create: 319, memfd_secret: 447, vmsplice: 278 },
    ...{ shmget: 29, msgget: 68, semget: 64, flock: 73, fcntl: 72, inotify_add_watch: 254 },
    ...{ getpgid: 121, getsid: 124, getpriority: 140, ioprio_get: 252, sched_getaffinity: 204 },
    ...{ sched_getattr: 315, sched_getparam: 143, sched_getscheduler: 145, sched_rr_get_interval: 148 },
  },
  arm64: {
    ...{ name: 0xc00000b7, socket: 198, socketpair: 199, bind: 200, setsockopt: 208, unshare: 97, setns: 268 },
    ...{ clone: 220, clone3: 435, mmap: 222, memfd_create: 279, memfd_secret: 447, vmsplice: 75 },
    ...{ shmget: 194, msgget: 186, semget: 190, flock: 32, fcntl: 25, inotify_add_watch: 27 },
    ...{ getpgid: 155, getsid: 156, getpriority: 141, ioprio_get: 31, sched_getaffinity: 123 },
    ...{ sched_getattr: 275, sched_getparam: 121, sched_getscheduler: 120, sched_rr_get_interval: 127 },
  },
} as const
type Processor = keyof typeof kinds
type Call = Exclude<keyof (typeof kinds)['x64'], 'name'>

const [EACCES, ENOSYS] = [13, 38]
const [SOCK_STREAM, SOL_SOCKET, SO_SNDBUF] = [1, 1, 7]
/** `MAP_SHARED`, and `MAP_ANONYMOUS`: no file. */
const [shared, noFile] = [0x01, 0x20]
/** What `fcntl` does with locks on parts of a file: ask for one, and take one in five ways. The last is `F_NOTIFY`. */
const [F_GETLK, F_OFD_GETLK, takes, F_NOTIFY] = [5, 36, [6, 7, 37, 38], 1026]
/** Every flag of `clone` that makes a new namespace. */
const newNamespaces = 0x7e020000
/** Calls of the other kind of 64-bit program an x64 kernel may run have this bit. */
const otherKind = 0x40000000

type Step = readonly [code: number, ifTrue: number, ifFalse: number, value: number]
const load = (offset: number): Step => [0x20, 0, 0, offset]
const equal = (value: number, ifTrue: number, ifFalse: number): Step => [0x15, ifTrue, ifFalse, value]
const atLeast = (value: number, ifTrue: number, ifFalse: number): Step => [0x35, ifTrue, ifFalse, value]
const any = (bits: number, ifTrue: number, ifFalse: number): Step => [0x45, ifTrue, ifFalse, bits]
const only = (bits: number): Step => [0x54, 0, 0, bits]
const end = (what: number): Step => [0x06, 0, 0, what]
const [allow, refuse, unknown] = [end(0x7fff0000), end(0x00050000 | EACCES), end(0x00050000 | ENOSYS)]
/** Says that it was done, and does nothing. */
const pretend = end(0x00050000)
const kill = end(0x80000000)
const [call, processor] = [load(0), load(4)]
const argument = (n: 0 | 1 | 2 | 3) => load(16 + n * 8)
/** The kernel tells these of any process, and whoever runs it can choose them. 0 is the one that asks. */
const ofItself = (n: 0 | 1): readonly Step[] => [argument(n), equal(0, 1, 0), refuse, allow]

const rules: readonly (readonly [Call, readonly Step[]])[] = [
  // Whoever can reach a socket's file can talk through it. What it was handed is connected already. Also what
  // connections on its own machine hold would be nobody's memory.
  ['socket', [refuse]],
  // The kind, without its flags. Any other could be turned to someone else later.
  ['socketpair', [argument(1), only(0xf), equal(SOCK_STREAM, 1, 0), refuse, allow]],
  // A lock is seen by all who can open the file, and which part it is on may be any number: a letter to
  // everyone, on a file that can only be read. SQLite asks for them on files of its own and goes on without.
  ['flock', [pretend]],
  [
    'fcntl',
    [
      argument(1),
      ...takes.flatMap((command) => [equal(command, 0, 1), pretend]),
      ...[F_GETLK, F_OFD_GETLK, F_NOTIFY].flatMap((command) => [equal(command, 0, 1), refuse]),
      allow,
    ],
  ],
  // Tells which of the system's files another one opens.
  ['inotify_add_watch', [refuse]],
  ['getpgid', ofItself(0)],
  ['getsid', ofItself(0)],
  ['getpriority', ofItself(1)],
  ['ioprio_get', ofItself(1)],
  ['sched_getaffinity', ofItself(0)],
  ['sched_getattr', ofItself(0)],
  ['sched_getparam', ofItself(0)],
  ['sched_getscheduler', ofItself(0)],
  ['sched_rr_get_interval', ofItself(0)],
  // A name everyone can read in /proc/<pid>/net/unix.
  ['bind', [refuse]],
  // What a socket may hold stays what linux.ts counts it for.
  ['setsockopt', [argument(1), equal(SOL_SOCKET, 0, 3), argument(2), equal(SO_SNDBUF, 0, 1), refuse, allow]],
  // Sockets in another network of its own would not be seen.
  ['unshare', [refuse]],
  ['setns', [refuse]],
  ['clone', [argument(0), any(newNamespaces, 0, 1), refuse, allow]],
  // Its flags are out of sight from here. Everyone goes on with `clone`.
  ['clone3', [unknown]],
  // Files that are only in memory. Programs with a use for them go on without.
  ['memfd_create', [unknown]],
  ['memfd_secret', [unknown]],
  // Shared memory without a file: what was let go of stays as long as any of it is held.
  ['mmap', [argument(3), only(0xf | noFile), equal(shared | noFile, 0, 1), refuse, allow]],
  // Puts pages in a pipe that then are no one's, and one of them can keep 2 MB.
  ['vmsplice', [unknown]],
  // Kept without any process.
  ['shmget', [refuse]],
  ['msgget', [refuse]],
  ['semget', [refuse]],
]

/** The program the kernel runs before each call, as an array of its 8-byte `sock_filter`. */
export function refusedCalls(kind = process.arch as Processor): Uint8Array {
  if (!(kind in kinds)) throw new Error(`no list for ${kind}`)
  const numbers = kinds[kind]
  const steps: readonly Step[] = [
    ...[processor, equal(numbers.name, 1, 0), kill],
    ...[call, atLeast(otherKind, 0, 1), refuse],
    ...rules.flatMap(([name, then]) => [equal(numbers[name], 0, then.length), ...then]),
    allow,
  ]
  const bytes = new DataView(new ArrayBuffer(steps.length * 8))
  for (const [i, [code, ifTrue, ifFalse, value]] of steps.entries()) {
    bytes.setUint16(i * 8, code, true)
    bytes.setUint8(i * 8 + 2, ifTrue)
    bytes.setUint8(i * 8 + 3, ifFalse)
    bytes.setUint32(i * 8 + 4, value, true)
  }
  return new Uint8Array(bytes.buffer)
}
