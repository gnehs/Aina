/** The program's end of a project's server: what it does when nobody takes what was said. */
import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { devLimits } from '../core/dev-limits'
import { createRoom } from '../core/flow'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createDevClient } from './dev'

const socket = join(tempDir('aina-dev'), 's')
const server = Bun.serve({
  unix: socket,
  fetch: (r, s) => {
    if (s.upgrade(r)) return
    return new Response(new Uint8Array(new URL(r.url).pathname === '/small' ? 10 : 3000))
  },
  websocket: { open: (ws) => void ws.send('hello'), message: () => undefined },
})
afterAll(async () => {
  await server.stop(true)
  cleanupTempDirs()
})

function client(over: { behind?: number; all?: number } = {}) {
  const heard: string[] = []
  const dev = createDevClient({
    ...{ socket, port: 1, project: 'p', limits: devLimits },
    room: createRoom({ all: over.all ?? devLimits.room.all, each: devLimits.room.each }),
    behind: () => over.behind ?? 0,
    onSaid: (id, data) => heard.push(`${id}: ${data}`),
    onGone: (id) => heard.push(`${id} is gone`),
  })
  return { dev, heard }
}
const settled = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(10)
}

test('while aina takes nothing more, updates are cut off and not kept for it', async () => {
  const [near, far] = [client(), client({ behind: devLimits.behindBytes + 1 })]
  for (const { dev } of [near, far]) await dev.open('a', '/', 'vite-hmr')
  await settled(() => far.heard.length > 0 && near.heard.length > 0)
  expect([near.heard, far.heard]).toEqual([['a: hello'], ['a is gone']])
  near.dev.closeAll()
})

test('answers of all projects share one room, and each gives back what it took', async () => {
  const { dev } = client({ all: 2000 })
  const code = (path: string, id: string) =>
    dev.get(id, path, '*/*').then(
      (r) => r.body.length,
      (e: { code: string }) => e.code,
    )
  expect(await code('/large', '1')).toBe('busy')
  for (let i = 0; i < 300; i++) expect(await code('/small', `s${i}`)).toBe(10)
  const stuck = client({ behind: devLimits.room.each + 1 })
  expect(await stuck.dev.get('1', '/small', '*/*').catch((e: { code: string }) => e.code)).toBe('busy')
})
