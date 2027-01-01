/**
 * A seccomp BPF program that refuses only the calls that make a new namespace: unshare, setns, and
 * clone/clone3 carrying a namespace flag. The terminal sets up each command's sandbox with unshare and
 * nsenter (programs/linux-steps.ts) and then installs this on the command itself, through
 * `setpriv --seccomp-filter`, so the command and everything it starts cannot unshare again into a fresh
 * user namespace and hold full capabilities there (docs/decisions/16). The kernel runs it before each
 * call and it cannot be taken back from inside.
 *
 * Unlike backend/filter.ts this leaves sockets, memory and everything else alone: a project's commands
 * need the loopback network of their own that the setup gave them. The two share the encoding below by
 * intent, not by import, since they sit in different layers and guard different things.
 */

/** How the kernel names the two processors, and the few calls this filter names on each. */
const kinds = {
  x64: { name: 0xc000003e, unshare: 272, setns: 308, clone: 56, clone3: 435 },
  arm64: { name: 0xc00000b7, unshare: 97, setns: 268, clone: 220, clone3: 435 },
} as const
type Processor = keyof typeof kinds
type Call = Exclude<keyof (typeof kinds)['x64'], 'name'>

const [EACCES, ENOSYS] = [13, 38]
/** Every flag of `clone` that makes a new namespace (CLONE_NEW*: user, net, pid, ipc, uts, cgroup, ns). */
const newNamespaces = 0x7e020000
/** Calls of the other kind of 64-bit program an x64 kernel may run carry this bit. */
const otherKind = 0x40000000

type Step = readonly [code: number, ifTrue: number, ifFalse: number, value: number]
const load = (offset: number): Step => [0x20, 0, 0, offset]
const equal = (value: number, ifTrue: number, ifFalse: number): Step => [0x15, ifTrue, ifFalse, value]
const atLeast = (value: number, ifTrue: number, ifFalse: number): Step => [0x35, ifTrue, ifFalse, value]
const any = (bits: number, ifTrue: number, ifFalse: number): Step => [0x45, ifTrue, ifFalse, bits]
const end = (what: number): Step => [0x06, 0, 0, what]
const [allow, refuse] = [end(0x7fff0000), end(0x00050000 | EACCES)]
/** Answered as if missing, so that libc falls back to `clone`. */
const unknown = end(0x00050000 | ENOSYS)
const [call, processor] = [load(0), load(4)]
const argument = (n: 0 | 1 | 2 | 3) => load(16 + n * 8)

const rules: readonly (readonly [Call, readonly Step[]])[] = [
  ['unshare', [refuse]],
  ['setns', [refuse]],
  // Making a thread is fine; making a namespace is not.
  ['clone', [argument(0), any(newNamespaces, 0, 1), refuse, allow]],
  // Its flags are out of sight from here, so libc goes on with `clone`, which is checked above.
  ['clone3', [unknown]],
]

/** The program the kernel runs before each call, as an array of its 8-byte `sock_filter`. */
export function namespaceFilter(kind = process.arch as Processor): Uint8Array {
  if (!(kind in kinds)) throw new Error(`no list for ${kind}`)
  const numbers = kinds[kind]
  const steps: readonly Step[] = [
    ...[processor, equal(numbers.name, 1, 0), end(0x80000000)],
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
