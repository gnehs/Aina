/**
 * What another process uses, as the kernel counts it, so nothing that process does can change the answer.
 * null where there is no /proc (macOS) and for a process that is gone.
 */
import { readFileSync } from 'node:fs'

export type Usage = { readonly rssMb: number; readonly cpuMs: number }

/** Always a hundred a second in what the kernel shows, whatever it counts in itself. */
const msPerTick = 10

export function usageOf(pid: number): Usage | null {
  if (process.platform !== 'linux') return null
  try {
    const held = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, 'latin1'))
    const stat = readFileSync(`/proc/${pid}/stat`, 'latin1')
    // The name comes second, in brackets, and may have spaces and brackets of its own.
    const [user, system] = stat
      .slice(stat.lastIndexOf(')') + 2)
      .split(' ')
      .slice(11, 13)
    if (!held) return null
    return { rssMb: Number(held[1]) / 1024, cpuMs: (Number(user) + Number(system)) * msPerTick }
  } catch {
    return null
  }
}
