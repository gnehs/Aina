/**
 * What Bun looks up in /proc, answered without it, for a process that has none (linux.ts, `root`). For the
 * app's own use: nothing here keeps anything apart. A file of its own, that Bun loads before all others: once
 * anything has imported `node:fs`, those who import from it by name get Bun's own.
 */
import { heapStats } from 'bun:jsc'
import { join, resolve } from 'node:path'

const fs = process.getBuiltinModule('node:fs')

type Path = string | URL | Buffer
type Said = (e: unknown, path?: string) => void

/** Link by link, as the kernel goes. */
function realpath(path: Path): string {
  const asked = path instanceof URL ? Bun.fileURLToPath(path) : String(path)
  let at = '/'
  let rest = resolve(asked).split('/').filter(Boolean)
  for (let links = 0; rest.length; ) {
    const next = join(at, rest.shift() ?? '')
    if (!fs.lstatSync(next).isSymbolicLink()) {
      at = next
      continue
    }
    if (++links > 40) {
      throw Object.assign(new Error(`ELOOP: too many symbolic links encountered, realpath '${asked}'`), {
        code: 'ELOOP',
      })
    }
    rest = [...resolve(at, fs.readlinkSync(next)).split('/').filter(Boolean), ...rest]
    at = '/'
  }
  return at
}

const later = async (path: Path) => realpath(path)
const called = (path: Path, ...more: unknown[]) => {
  const say = more.at(-1) as Said
  later(path).then((found) => say(null, found), say)
}
const now = (path: Path) => realpath(path)
Object.assign(fs, {
  realpathSync: Object.assign(now, { native: now }),
  realpath: Object.assign(called, { native: called }),
})
Object.assign(fs.promises, { realpath: later })

// The most it ever had: what it has now is told in /proc alone.
const rss = () => process.resourceUsage().maxRSS * 1024
const memoryUsage = () => {
  const { heapCapacity, heapSize, extraMemorySize } = heapStats()
  return { rss: rss(), heapTotal: heapCapacity, heapUsed: heapSize, external: extraMemorySize, arrayBuffers: 0 }
}
process.memoryUsage = Object.assign(memoryUsage, { rss })
