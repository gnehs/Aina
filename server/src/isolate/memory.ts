/** How much memory this process holds, in MB. Asked again and again after it can open nothing any more. */
import { openSync, readSync } from 'node:fs'
import { linux } from './libc'

const pageSizeName = 30
/** On Linux: `/proc/self/statm`, kept open. Its second number is the pages in memory. */
export const statm = linux && { fd: openSync('/proc/self/statm', 'r'), page: Number(linux.sysconf(pageSizeName)) }
export type Statm = typeof statm

const line = Buffer.alloc(128)
export function heldMb(from: Statm): number {
  if (!from) return process.memoryUsage.rss() / 1048576
  const n = readSync(from.fd, line, 0, line.length, 0)
  return (Number(line.toString('latin1', 0, n).split(' ')[1]) * from.page) / 1048576
}
