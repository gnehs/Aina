/**
 * Everything that runs on the machine by the system user it runs as, and ending all of one user: how a
 * project's commands and the server side of an app are told apart, and how nothing of either stays behind.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { createSteps, Tools } from './linux-steps'
import { type Process, parseStat } from './processes'

export type Held = Pick<Process, 'pid' | 'parent' | 'session'> & { readonly uid: number; readonly memoryKb: number }

/** Read from `status`: what `ls` shows for /proc a process can hide. */
export function everyone(): Held[] {
  return readdirSync('/proc').flatMap((pid) => {
    if (!/^\d+$/.test(pid)) return []
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8')
      const kb = (name: string) => Number(status.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? 0)
      const { parent, session } = parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))
      // What was written out and what it takes to find it all again is held too.
      const memoryKb = kb('RssAnon') + kb('RssShmem') + kb('VmSwap') + kb('VmPTE')
      return [{ pid: Number(pid), parent, session, uid: kb('Uid'), memoryKb }]
    } catch {
      return []
    }
  })
}

/** Where every user may leave files that outlive its processes. */
const forAll = ['/dev/shm', '/dev/mqueue']

/** Whether nothing of that user is left, running or lying where others could find it. */
export async function endUser(
  uid: number,
  { tools, steps }: { readonly tools: Tools; readonly steps: ReturnType<typeof createSteps> },
  log: (message: string) => void,
): Promise<boolean> {
  const running = () => everyone().filter((p) => p.uid === uid)
  // `kill -1` as that user is one step for the kernel, so nothing can start faster than it dies.
  for (let i = 0; i < 40 && running().length > 0; i++) {
    const { argv, cwd, env } = steps.user(uid, [tools.sh, '-c', 'kill -9 -1'])
    Bun.spawnSync([...argv], { cwd, env, stdio: ['ignore', 'ignore', 'ignore'] })
    await Bun.sleep(25)
  }
  const left = running()
  if (left.length) {
    log(`user ${uid} still runs ${left.map((p) => p.pid).join(', ')}`)
    return false
  }
  for (const folder of forAll) {
    if (!existsSync(folder)) continue
    for (const name of readdirSync(folder)) {
      const file = join(folder, name)
      if (lstatSync(file, { throwIfNoEntry: false })?.uid === uid) rmSync(file, { recursive: true, force: true })
    }
  }
  return true
}
