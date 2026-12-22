/**
 * What a broken-into child would try. Every child tries it on itself before it takes any work (confine.ts),
 * and the server has one try it at the start with files of its own (pool.ts), because a kernel's version
 * does not say what the machine really refuses.
 */
import { closeSync, openSync, readFileSync } from 'node:fs'
import { connects, EPERM, errno, linux, runs } from './libc'

export type Targets = {
  /** Files that are there and that the server itself can read. */
  readonly files: readonly string[]
  /** Files of the server's own, which it can write. They are opened and left as they are. */
  readonly own: readonly string[]
  /** Where this machine listens. */
  readonly port: number
  /** Another process of the same user. */
  readonly pid: number
}

/** By number, for the ones without a function: x64, arm64. Asked for something impossible, so none does anything. */
const rawCalls = {
  execve: [59, 221],
  ptrace: [101, 117],
  process_vm_readv: [310, 270],
  pidfd_open: [434, 434],
  io_uring_setup: [425, 425],
  unshare: [272, 97],
} as const

const refused = (e: unknown) => (e as { code?: string }).code === 'EPERM'
/** Anything but the locks' own refusal counts as open: a file that is not there or is another user's proves nothing. */
function gotPast(act: () => unknown): boolean {
  try {
    act()
    return true
  } catch (e) {
    return !refused(e)
  }
}

/** What worked and must not have, by name. Empty when it is locked in. */
export function attempts({ files, own, port, pid }: Targets): string[] {
  const open = files.filter((path) => gotPast(() => readFileSync(path))).map((path) => `read ${path}`)
  for (const path of own) if (gotPast(() => closeSync(openSync(path, 'r+')))) open.push(`write ${path}`)
  for (const kind of ['tcp', 'udp'] as const) if (connects(kind, port)) open.push(kind)
  if (runs()) open.push('spawn')
  if (gotPast(() => process.kill(pid, 0))) open.push('signal')
  for (const [name, [x64, arm64]] of Object.entries(linux ? rawCalls : {})) {
    const number = process.arch === 'arm64' ? arm64 : x64
    if (linux && (linux.syscall(BigInt(number), 0xffffn, 0n, 0n, 0n, 0n) !== -1n || errno() !== EPERM)) open.push(name)
  }
  return open
}
