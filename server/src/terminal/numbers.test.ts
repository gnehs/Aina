/**
 * The system gives the number of a process that is gone to a later one. What had a project's number before
 * is not the project's: it must not be counted, answered for, or ended with it. Runs where host.test.ts does.
 */
import { afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { alive, idOf } from '../testing/terminal'
import { createLinux } from './linux'
import { createMacos } from './macos'
import type { Exit } from './sandbox'

const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)

const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

async function opened() {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-numbers-')))
  if (!mac) chmodSync(dir, 0o711)
  const sandbox = (mac ? createMacos : createLinux)({
    ...{ workspaces: join(dir, 'w'), runtime: join(dir, 'r'), kit: null },
    ...{ self: [process.execPath, join(import.meta.dir, 'main.ts')], log: console.error },
  })
  expect(await sandbox.check()).toBeNull()
  const way: Exit = {
    policy: { byName: () => 'not_listed', byAddress: async () => 'not_listed', trusts: () => false },
  }
  const place = await sandbox.open(idOf(1), way, { processes: () => 100, timeZone: 'UTC' })
  stops.push(async () => {
    await place.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { place, pids: () => place.processes().map((p) => p.pid) }
}

test.skipIf(!able)('who has the number of a command that ended is left alone when the project ends', async () => {
  const { place, pids } = await opened()
  const other = Bun.spawn(['/bin/bash', '-c', 'sleep 60 & echo $!; wait'], { detached: true, stdout: 'pipe' })
  stops.push(() => other.signalCode ?? process.kill(-other.pid, 'SIGKILL'))
  const { value } = await other.stdout.getReader().read()
  const child = Number(Buffer.from(value ?? []).toString())
  // To the place, this was one of its commands. It ended, and the number went to someone else.
  place.started({ pid: other.pid, exited: Promise.resolve(0) })
  await Bun.sleep(0)
  const seen = pids().filter((pid) => pid === other.pid || pid === child)
  await place.close()
  await Bun.sleep(50)
  expect({ seen, alive: [alive(other.pid), alive(child)] }).toEqual({ seen: [], alive: [true, true] })
})

test.skipIf(!mac)('when a process began reads the same after this Mac moved to another time zone', async () => {
  const script = `import { everyone } from ${JSON.stringify(join(import.meta.dir, 'macos.ts'))}
    console.log(everyone().find((p) => p.pid === ${process.pid}).born)`
  const born = async (zone: string) => {
    const env = { ...process.env, TZ: zone }
    return (await new Response(Bun.spawn([process.execPath, '-e', script], { env }).stdout).text()).trim()
  }
  const here = await born('Asia/Taipei')
  expect(here).toContain(String(new Date().getFullYear()))
  expect(await born('America/Lima')).toBe(here)
})
