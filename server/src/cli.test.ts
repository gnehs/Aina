import { afterEach, expect, test } from 'bun:test'
import { existsSync, rmSync } from 'node:fs'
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
    env: { ...process.env, AINA_LANGUAGE: 'zh-TW', AINA_DATA: dataDir, PORT: '0', AINA_ORIGIN: '' },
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

async function command(dataDir: string, base: string, ...args: string[]) {
  const r = Bun.spawn(['bun', join(src, 'cli.ts'), ...args], {
    env: { ...process.env, AINA_LANGUAGE: 'zh-TW', AINA_DATA: dataDir, AINA_ORIGIN: base },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err, code] = await Promise.all([r.stdout.text(), r.stderr.text(), r.exited])
  return { code, out, err }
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

  const printed = await command(dir, server.base, 'login-link', 'ann')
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

  const reset = await command(dir, server.base, 'reset-link', 'ann')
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

  const wrong = [['reset-link', 'nobody'], ['login-link', 'nobody'], ['login-link'], ['no-such-command']]
  const refused = await Promise.all(wrong.map((args) => command(dir, server.base, ...args)))
  expect(refused.map((r) => r.code)).toEqual([1, 1, 2, 2])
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

test('settings that keep everyone out are taken back by the command while the server runs', async () => {
  const dir = tempDir('aina-cli-settings')
  const server = await startServer(dir, /\/auth\/setup\/\S+\n/)
  const answers = async () => (await fetch(`${server.base}/auth/methods`)).status
  const becomes = async (status: number) => {
    for (let i = 0; i < 100 && (await answers()) !== status; i++) await Bun.sleep(50)
    return answers()
  }
  expect(await answers()).toBe(200)

  const set = await command(dir, '', 'settings', 'set', 'origins', 'https://typo.example')
  expect([set.code, set.err]).toEqual([0, ''])
  expect(await becomes(403)).toBe(403)

  const listed = await command(dir, '', 'settings')
  expect(listed.out).toContain('https://typo.example')
  const reset = await command(dir, '', 'settings', 'reset', 'origins')
  expect([reset.code, reset.err]).toEqual([0, ''])
  expect(await becomes(200)).toBe(200)

  const wrong = [
    ['set', 'sso.client_secret', 'in-the-shell-history'],
    ['set', 'files.max_mb', 'many'],
    ['set', 'no.such', '1'],
    ['reset', 'no.such'],
  ]
  const refused = await Promise.all(wrong.map((args) => command(dir, '', 'settings', ...args)))
  expect(refused.map((r) => r.code)).toEqual([1, 1, 1, 1])
  for (const { err } of refused) expect(err).not.toContain('in-the-shell-history')
  const log = await server.stop()
  expect(log).not.toContain('in-the-shell-history')
}, 30_000)

test('the settings command neither needs the master key nor makes one', async () => {
  const dir = tempDir('aina-cli-key')
  const server = await startServer(dir, /\/auth\/setup\/\S+\n/)
  await server.stop()
  rmSync(join(dir, 'master.key'))
  expect((await command(dir, '', 'settings', 'reset', 'all')).code).toBe(0)
  expect(existsSync(join(dir, 'master.key'))).toBe(false)
}, 30_000)
