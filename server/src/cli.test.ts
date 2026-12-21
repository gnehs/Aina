import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from './testing/tmp'

const running: { kill(): void }[] = []
afterEach(() => {
  for (const p of running.splice(0)) p.kill()
  cleanupTempDirs()
})

const src = import.meta.dir

/** Starts the real server (src/main.ts) on a free port and waits for a line of its log matching `until`. */
async function startServer(dataDir: string, until: RegExp) {
  const proc = Bun.spawn(['bun', join(src, 'main.ts')], {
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
  const base = log.match(/listening on (http:\/\/localhost:\d+)/)?.[1]
  if (!base) throw new Error(`no address in:\n${log}`)
  /** Stops the server and returns everything it logged. */
  const stop = async () => {
    proc.kill()
    for (let r = await reader.read(); !r.done; r = await reader.read()) log += new TextDecoder().decode(r.value)
    return log
  }
  return { base, log, stop }
}

function command(dataDir: string, base: string, ...args: string[]) {
  const r = Bun.spawnSync(['bun', join(src, 'cli.ts'), ...args], {
    env: { ...process.env, AINA_DATA: dataDir, AINA_ORIGIN: base },
  })
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
}

const cookieOf = (res: Response) => res.headers.get('set-cookie')?.match(/aina_login=[^;]+/)?.[0] ?? ''

test('a login link printed by the command while the server runs is redeemed by that server', async () => {
  const dir = tempDir('aina-cli')
  const server = await startServer(dir, /\/auth\/setup\/\S+\n/)
  const setup = server.log.match(/http:\/\/localhost:\d+\/auth\/setup\/\S+/)?.[0] ?? ''
  const created = await fetch(setup, {
    method: 'POST',
    headers: { origin: server.base },
    body: new URLSearchParams({ username: 'ann', displayName: '小安' }),
    redirect: 'manual',
  })
  expect(created.status).toBe(303)

  const printed = command(dir, server.base, 'login-link', 'ann')
  expect({ code: printed.code, err: printed.err }).toEqual({ code: 0, err: '' })
  const link = printed.out.match(/http:\/\/\S+\/auth\/login\/\S+/)?.[0] ?? ''
  expect(link.startsWith(`${server.base}/auth/login/`)).toBe(true)

  expect((await fetch(link)).status).toBe(200)
  const redeemed = await fetch(link, { method: 'POST', headers: { origin: server.base }, redirect: 'manual' })
  expect(redeemed.status).toBe(303)
  const me = await fetch(`${server.base}/api/actions/account.me`, {
    method: 'POST',
    headers: { cookie: cookieOf(redeemed), origin: server.base, 'content-type': 'application/json' },
    body: '{}',
  })
  expect(await me.json()).toMatchObject({ ok: true, value: { username: 'ann', isAdmin: true } })
  expect((await fetch(link, { redirect: 'manual' })).status).toBe(404)

  const reset = command(dir, server.base, 'reset-link', 'ann')
  expect({ code: reset.code, err: reset.err }).toEqual({ code: 0, err: '' })
  const resetLink = reset.out.match(/http:\/\/\S+\/auth\/reset\/\S+/)?.[0] ?? ''
  expect(resetLink.startsWith(`${server.base}/auth/reset/`)).toBe(true)
  const replaced = await fetch(resetLink, {
    method: 'POST',
    headers: { origin: server.base },
    body: new URLSearchParams({ password: '一二三四五六七八九十' }),
    redirect: 'manual',
  })
  expect(replaced.status).toBe(303)
  const old = await fetch(`${server.base}/api/actions/account.me`, {
    method: 'POST',
    headers: { cookie: cookieOf(redeemed), origin: server.base, 'content-type': 'application/json' },
    body: '{}',
  })
  expect(old.status).toBe(401)
  expect(command(dir, server.base, 'reset-link', 'nobody').code).toBe(1)

  expect(command(dir, server.base, 'login-link', 'nobody').code).toBe(1)
  expect(command(dir, server.base, 'login-link').code).toBe(2)
  expect(command(dir, server.base, 'no-such-command').code).toBe(2)
}, 20_000)

test('a restart after the first account exists prints no setup link', async () => {
  const dir = tempDir('aina-cli')
  const first = await startServer(dir, /\/auth\/setup\/\S+\n/)
  const setup = first.log.match(/http:\/\/localhost:\d+\/auth\/setup\/\S+/)?.[0] ?? ''
  await fetch(setup, {
    method: 'POST',
    headers: { origin: first.base },
    body: new URLSearchParams({ username: 'ann', displayName: '小安' }),
    redirect: 'manual',
  })
  await first.stop()

  const again = await startServer(dir, /listening on .*\n/)
  await Bun.sleep(300)
  expect(await again.stop()).not.toContain('/auth/setup/')
}, 20_000)
