/**
 * What macOS charges a process for, as Activity Monitor shows it. `ps` counts the pages Chromium's
 * processes share once for each of them: a browser with a dozen tabs looks more than twice its size.
 */
import { dlopen } from 'bun:ffi'

const lib =
  process.platform === 'darwin'
    ? dlopen('libproc.dylib', { proc_pid_rusage: { args: ['i32', 'i32', 'ptr'], returns: 'i32' } })
    : null

/** null when the process is gone, or this is not macOS. */
export function footprintKb(pid: number): number | null {
  if (!lib) return null
  // struct rusage_info_v2: a 16-byte id, then 64-bit numbers. ri_phys_footprint is the eighth of those.
  const usage = new BigUint64Array(32)
  return lib.symbols.proc_pid_rusage(pid, 2, usage) === 0 ? Number(usage[9]) / 1024 : null
}
