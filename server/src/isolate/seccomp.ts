/**
 * The system calls a child still has once it is locked in, as the small program the Linux kernel runs
 * before each one. Everything that is not on the list fails with EPERM: opening files, sockets of any kind,
 * starting programs, reading or signalling other processes.
 *
 * A list of what is allowed, so a call that a later kernel adds is refused without anyone knowing of it.
 */
type Rule =
  | 'allow'
  /** Only when the low half of argument `arg` is one of these. The kernel looks at no more of them. */
  | { readonly arg: number; readonly oneOf: readonly number[] }
  /** Only with this bit set. */
  | { readonly arg: number; readonly bit: number }
  | { readonly error: number }
type Call = readonly [name: string, x64: number | null, arm64: number | null, rule?: Rule]

const EPERM = 1
const ENOSYS = 38
const cloneThread = 0x10000
/** Names for threads and for memory. The rest of prctl changes what the process is. */
const prctls = [15, 16, 0x53564d41]
/** Flags of a descriptor, not who gets signals about it (F_SETOWN), which reaches other processes. */
const fcntls = [1, 2, 3, 4, 1030]

/** `threads`: the child's threads so far. musl signals a thread by its number alone. */
const calls = (pid: number, threads: readonly number[]): readonly Call[] => [
  ['futex', 202, 98],
  ['read', 0, 63],
  ['write', 1, 64],
  ['clock_gettime', 228, 113],
  ['madvise', 28, 233],
  ['mmap', 9, 222],
  ['munmap', 11, 215],
  ['mprotect', 10, 226],
  ['epoll_pwait', 281, 22],
  ['epoll_pwait2', 441, 441],
  ['epoll_ctl', 233, 21],
  ['epoll_wait', 232, null],
  ['sched_yield', 24, 124],
  ['rt_sigprocmask', 14, 135],
  ['rt_sigaction', 13, 134],
  ['rt_sigreturn', 15, 139],
  ['sigaltstack', 131, 132],
  ['mremap', 25, 216],
  ['brk', 12, 214],
  ['pread64', 17, 67],
  ['readv', 19, 65],
  ['writev', 20, 66],
  ['lseek', 8, 62],
  ['fstat', 5, 80],
  ['close', 3, 57],
  ['getpid', 39, 172],
  ['getppid', 110, 173],
  ['gettid', 186, 178],
  ['getrandom', 318, 278],
  ['nanosleep', 35, 101],
  ['clock_nanosleep', 230, 115],
  ['clock_getres', 229, 114],
  ['gettimeofday', 96, 169],
  ['getrusage', 98, 165],
  ['sysinfo', 99, 179],
  ['getcpu', 309, 168],
  ['membarrier', 324, 283],
  ['rseq', 334, 293],
  ['set_robust_list', 273, 99],
  ['set_tid_address', 218, 96],
  ['restart_syscall', 219, 128],
  ['exit', 60, 93],
  ['exit_group', 231, 94],
  ['sched_getaffinity', 204, 123, { arg: 0, oneOf: [0, pid, ...threads] }],
  ['prlimit64', 302, 261, { arg: 0, oneOf: [0, pid] }],
  ['prctl', 157, 167, { arg: 0, oneOf: prctls }],
  ['fcntl', 72, 25, { arg: 1, oneOf: fcntls }],
  // A new thread, never a new process. glibc tries clone3 first, whose arguments cannot be looked at.
  ['clone', 56, 220, { arg: 0, bit: cloneThread }],
  ['clone3', 435, 435, { error: ENOSYS }],
  // The garbage collector stops the other threads this way, and the watchdog ends the process.
  ['kill', 62, 129, { arg: 0, oneOf: [pid] }],
  ['tgkill', 234, 131, { arg: 0, oneOf: [pid] }],
  ['tkill', 200, 130, { arg: 0, oneOf: threads }],
]

export const seccompCall = { x64: 317, arm64: 277 } as const
export type Processor = keyof typeof seccompCall
/** How the kernel names the two. A call made as any other kind of processor ends the process. */
const processors = { x64: 0xc000003e, arm64: 0xc00000b7 } as const

type Step = readonly [code: number, ifTrue: number, ifFalse: number, value: number]
const load = (offset: number): Step => [0x20, 0, 0, offset]
const equal = (value: number, ifTrue: number, ifFalse: number): Step => [0x15, ifTrue, ifFalse, value]
const has = (bits: number, ifTrue: number, ifFalse: number): Step => [0x45, ifTrue, ifFalse, bits]
/** The only step that can go further than 255: a condition keeps how far in one byte. */
const skip = (steps: number): Step => [0x05, 0, 0, steps]
const end = (what: number): Step => [0x06, 0, 0, what]
const allow = end(0x7fff0000)
const fails = (error: number) => end(0x00050000 | error)
const killed = end(0x80000000)
const argument = (n: number) => load(16 + 8 * n)

function steps(rule: Rule): readonly Step[] {
  if (rule === 'allow') return [allow]
  if ('error' in rule) return [fails(rule.error)]
  if ('bit' in rule) return [argument(rule.arg), has(rule.bit, 0, 1), allow, fails(EPERM)]
  return [argument(rule.arg), ...rule.oneOf.flatMap((v) => [equal(v, 0, 1), allow]), fails(EPERM)]
}

const mostSteps = 4096
const furthest = 255

/**
 * The program, as the array of 8-byte `sock_filter` the kernel takes. Its length grows with the threads.
 * Throws rather than write one that the kernel refuses, or reads as another list than this one.
 */
export function filterFor(processor: Processor, pid: number, threads: readonly number[]): Uint8Array {
  const program: Step[] = [load(4), equal(processors[processor], 1, 0), killed, load(0)]
  for (const [, x64, arm64, rule = 'allow'] of calls(pid, threads)) {
    const number = processor === 'x64' ? x64 : arm64
    if (number === null) continue
    const then = steps(rule)
    program.push(equal(number, 1, 0), skip(then.length), ...then)
  }
  program.push(fails(EPERM))
  if (program.length > mostSteps) throw new Error(`${program.length} steps, and the kernel takes ${mostSteps}`)
  const bytes = new DataView(new ArrayBuffer(program.length * 8))
  for (const [i, [code, ifTrue, ifFalse, value]] of program.entries()) {
    if (Math.max(ifTrue, ifFalse) > furthest) throw new Error(`step ${i} goes further than ${furthest}`)
    bytes.setUint16(i * 8, code, true)
    bytes.setUint8(i * 8 + 2, ifTrue)
    bytes.setUint8(i * 8 + 3, ifFalse)
    bytes.setUint32(i * 8 + 4, value, true)
  }
  return new Uint8Array(bytes.buffer)
}
