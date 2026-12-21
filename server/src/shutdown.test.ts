import { afterEach, expect, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from './testing/tmp'

const running: { kill(): void }[] = []
afterEach(() => {
  for (const p of running.splice(0)) p.kill()
  cleanupTempDirs()
})

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const path = join(dir, f)
    return statSync(path).isDirectory() ? filesUnder(path) : [path.slice(dir.length + 1)]
  })

/** The real server (src/main.ts) on a free port, once it has printed `until`. */
async function startServer(dataDir: string, until: RegExp) {
  const proc = Bun.spawn(['bun', join(import.meta.dir, 'main.ts')], {
    env: { ...process.env, AINA_DATA: dataDir, PORT: '0', AINA_ORIGIN: '' },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  running.push(proc)
  const reader = proc.stdout.getReader()
  let log = ''
  while (!until.test(log)) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`server exited before printing ${until}:\n${log}`)
    log += new TextDecoder().decode(value)
  }
  reader.releaseLock()
  void proc.stdout.pipeTo(new WritableStream())
  const base = log.match(/listening on (http:\/\/localhost:\d+)/)?.[1] ?? ''
  return { proc, base, log }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`after ${signal} the server exits 0, leaves no -wal or -shm, and starts again with every write`, async () => {
    const dir = tempDir('aina-shutdown')
    const first = await startServer(dir, /\/auth\/setup\/\S+\n/)
    const setup = first.log.match(/http:\/\/localhost:\d+\/auth\/setup\/\S+/)?.[0] ?? ''
    const created = await fetch(setup, {
      method: 'POST',
      headers: { origin: first.base },
      body: new URLSearchParams({ username: 'ann', displayName: '小安', timezone: 'UTC' }),
      redirect: 'manual',
    })
    const cookie = created.headers.get('set-cookie')?.match(/aina_login=[^;]+/)?.[0] ?? ''
    const call = async (base: string, name: string, input: unknown) => {
      const res = await fetch(`${base}/api/actions/${name}`, {
        method: 'POST',
        headers: { origin: base, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      return ((await res.json()) as { value: Record<string, unknown> }).value
    }
    const [notes] = (await call(first.base, 'projects.list', {})).projects as { id: string }[]
    const projectId = notes?.id ?? ''
    const titles = ['一', '二', '三']
    for (const [basis, title] of titles.entries()) {
      await call(first.base, 'tree.create_node', { projectId, basis, parentId: null, kind: 'doc', title })
    }
    await call(first.base, 'timemachine.create_restore_point', { projectId, name: '關閉前' })
    expect(filesUnder(dir).filter((f) => f.endsWith('-wal')).length).toBeGreaterThan(0)

    first.proc.kill(signal)
    expect(await first.proc.exited).toBe(0)
    expect(filesUnder(dir).filter((f) => /-(wal|shm)$/.test(f))).toEqual([])

    const again = await startServer(dir, /listening on .*\n/)
    const tree = (await call(again.base, 'projects.get', { projectId })).tree as { title: string }[]
    expect(tree.map((n) => n.title)).toEqual(expect.arrayContaining(titles))
    const { points } = (await call(again.base, 'timemachine.list_restore_points', { projectId })) as {
      points: { name: string | null }[]
    }
    expect(points.map((p) => p.name)).toContain('關閉前')
    again.proc.kill('SIGTERM')
    expect(await again.proc.exited).toBe(0)
  }, 30_000)
}

test('a request that never finishes holds the shutdown back for a bounded time, under Docker’s 10 seconds', async () => {
  const dir = tempDir('aina-shutdown')
  const server = await startServer(dir, /listening on .*\n/)
  const { port, host } = new URL(server.base)
  const socket = connect(Number(port), '127.0.0.1')
  await new Promise((resolve) => socket.on('connect', resolve))
  socket.write(
    `POST /auth/password HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${server.base}\r\n` +
      'Content-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"username',
  )
  await Bun.sleep(200)
  const sent = Date.now()
  server.proc.kill('SIGTERM')
  expect(await server.proc.exited).toBe(0)
  expect(Date.now() - sent).toBeLessThan(9_000)
  socket.destroy()
  expect(filesUnder(dir).filter((f) => /-(wal|shm)$/.test(f))).toEqual([])
}, 20_000)
