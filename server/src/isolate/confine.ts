/**
 * Locks this process in, for good: from here on it can open no file, reach no network, start no program and
 * touch no other process, whatever code it is made to run. What it has open stays: the socket pair to the
 * server (channel.ts) and standard error. It is done here and not by whoever starts the child, because a
 * process that still has to load its own code needs all those files, and one that has loaded it needs none.
 *
 * Linux: seccomp, which needs no rights, holds for threads that already run and is in every kernel since
 * 3.17 that was built with it. macOS: the system's sandbox, for development. See docs/decisions/33.
 */
import { CString, ptr, read } from 'bun:ffi'
import { readdirSync } from 'node:fs'
import { attempts } from './attempts'
import { darwin, errno, linux } from './libc'
import { filterFor, type Processor, seccompCall } from './seccomp'
import type { OpenReason } from './wire'

export class NotConfined extends Error {
  constructor(
    readonly why: OpenReason,
    readonly detail = '',
  ) {
    super(`${why} ${detail}`)
  }
}

/** What a kernel says to a call it was built without, or does not know. */
const absent = [22, 38]
const [PR_GET_SECCOMP, PR_SET_NO_NEW_PRIVS] = [21, 38]
const [SET_MODE_FILTER, everyThread] = [1n, 1n]

function listFor(processor: Processor, threads: readonly number[]): Uint8Array {
  try {
    return filterFor(processor, process.pid, threads)
  } catch (e) {
    throw new NotConfined('no_list', `${threads.length}, ${e instanceof Error ? e.message : e}`)
  }
}

function onLinux(libc: NonNullable<typeof linux>): void {
  if (libc.prctl(PR_GET_SECCOMP, 0n, 0n, 0n, 0n) === -1 && absent.includes(errno())) throw new NotConfined('no_seccomp')
  const threads = readdirSync('/proc/self/task').map(Number)
  const processor = process.arch as Processor
  const filter = listFor(processor, threads)
  const program = Buffer.alloc(16)
  program.writeUInt16LE(filter.length / 8, 0)
  program.writeBigUInt64LE(BigInt(ptr(filter)), 8)
  if (libc.prctl(PR_SET_NO_NEW_PRIVS, 1n, 0n, 0n, 0n) !== 0) throw new NotConfined('seccomp_refused', `${errno()}`)
  const call = BigInt(seccompCall[processor])
  const r = libc.syscall(call, SET_MODE_FILTER, everyThread, BigInt(ptr(program)), 0n, 0n)
  if (r === 0n) return
  // More than zero names a thread that did not take the filter.
  const code = r < 0n ? errno() : 0
  throw new NotConfined(absent.includes(code) ? 'no_seccomp' : 'seccomp_refused', `${code}`)
}

/**
 * Its own memory is all it may ask about. What the system reads for words and times is no one's secret, and
 * Bun loads some of it only when it is first needed.
 */
const profile = `(version 1)
(deny default)
(allow signal process-info* (target self))
(allow file-read* (subpath "/usr/share/icu") (subpath "/usr/share/zoneinfo") (subpath "/usr/share/zoneinfo.default")
  (subpath "/private/var/db/timezone"))
`

function onMac(libc: NonNullable<typeof darwin>): void {
  const error = new BigUint64Array(1)
  if (libc.sandbox_init(ptr(Buffer.from(`${profile}\0`)), 0n, ptr(error)) === 0) return
  const at = read.ptr(ptr(error))
  throw new NotConfined('sandbox_refused', at ? new CString(at as never).toString() : '')
}

/**
 * Returns only when this very process is locked in: that the system took the locks does not say that they
 * hold, and what the server's trial found is about another process, with other threads. Throws NotConfined.
 */
export function confine(): void {
  if (linux && process.arch in seccompCall) onLinux(linux)
  else if (darwin) onMac(darwin)
  else throw new NotConfined('unsupported', `${process.platform} ${process.arch}`)
  const left = attempts({ files: [import.meta.path], own: [import.meta.path], port: 9, pid: process.ppid })
  if (left.length) throw new NotConfined('leak', left.join(', '))
}
