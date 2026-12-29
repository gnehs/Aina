import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { clientAddress, parseTrustedProxies } from '../core/client-address'
import type { UserId } from '../core/ids'
import { createAuthenticator } from '../testing/authenticator'
import { type Browser, browser } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

// The clock stands still: attempts come back with time, and a slow machine takes long enough for one to.
beforeEach(() => void setSystemTime(new Date()))
afterEach(() => {
  setSystemTime()
  cleanupTempDirs()
})

const password = '一二三四五六七八九十'
const wrong = '錯的密碼錯的密碼錯的'

/** Quick to check: this is about how often one may guess, and not about what one guess costs. */
async function withPassword(w: World, userId: UserId) {
  const hash = await Bun.password.hash(password, { algorithm: 'argon2id', memoryCost: 8, timeCost: 1 })
  w.aina.aina.setPasswordHash(userId, hash)
}

type Options = { challenge: string; rp: { id: string }; user: { id: string } }

const login = (b: Browser, username: string, pw: string) => b.postJson('/auth/password', { username, password: pw })

/** Status codes counted: 401 means the password was checked; 429 means it was refused before any check. */
async function tally(responses: Promise<Response>[]) {
  const counts: Record<number, number> = {}
  for (const r of await Promise.all(responses)) counts[r.status] = (counts[r.status] ?? 0) + 1
  return counts
}

test('guesses sent all at once are counted before any is checked: past the budget none is checked', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const guesses = Array.from({ length: 300 }, (_, i) =>
    login(browser(w, { ip: `198.51.${i >> 8}.${i & 255}` }), 'ann', wrong),
  )
  expect(await tally(guesses)).toEqual({ 401: 10, 429: 290 })
  const refused = await login(browser(w, { ip: '198.51.100.1' }), 'ann', password)
  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  expect(await refused.json()).toMatchObject({ ok: false, error: { code: 'throttled' } })
  w.close()
})

test('a stranger using up an account’s attempts does not stop its owner on a browser that logged in before', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const laptop = browser(w, { ip: '192.0.2.10' })
  expect((await login(laptop, 'ann', password)).status).toBe(200)
  laptop.forgetLogin()

  const stranger = Array.from({ length: 200 }, (_, i) => login(browser(w, { ip: `203.0.113.${i}` }), 'ann', wrong))
  expect((await tally(stranger))[401]).toBe(10)
  // The same address as the laptop: what lets the owner in is the browser, not where it is.
  expect((await login(browser(w, { ip: '192.0.2.10' }), 'ann', password)).status).toBe(429)
  expect((await login(laptop, 'ann', password)).status).toBe(200)

  laptop.forgetLogin()
  const typos = await tally(Array.from({ length: 12 }, () => login(laptop, 'ann', wrong)))
  expect(typos).toEqual({ 401: 10, 429: 2 })
  w.close()
})

test('an unknown account name is limited exactly like a real one', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  for (const name of ['ann', 'ghost']) {
    const guesses = Array.from({ length: 30 }, (_, i) => login(browser(w, { ip: `198.18.0.${i}` }), name, wrong))
    expect([name, await tally(guesses)]).toEqual([name, { 401: 10, 429: 20 }])
  }
  w.close()
})

test('a login on a known browser does not give back the attempts an address spent on other accounts', async () => {
  const w = createWorld()
  const mallory = w.user('壞人', { username: 'mallory' })
  await withPassword(w, mallory.id)
  const own = browser(w, { ip: '198.51.100.7' })
  expect((await login(own, 'mallory', password)).status).toBe(200)

  const from = () => browser(w, { ip: '198.51.100.7' })
  let spent = 0
  for (let round = 0; round < 4; round++) {
    const batch = Array.from({ length: 25 }, (_, i) => login(from(), `victim${round * 25 + i}`, wrong))
    spent += (await tally(batch))[401] ?? 0
  }
  expect(spent).toBe(100)
  expect((await login(from(), 'victim-next', wrong)).status).toBe(429)
  own.forgetLogin()
  expect((await login(own, 'mallory', password)).status).toBe(200)
  expect((await login(from(), 'victim-next', wrong)).status).toBe(429)
  w.close()
})

test('behind a proxy nobody declared, the proxy’s address is not a switch for the whole site', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const viaProxy = (client: string) => browser(w, { ip: '10.0.0.2', headers: { 'x-forwarded-for': client } })
  let checked = 0
  for (let round = 0; round < 6; round++) {
    const batch = Array.from({ length: 25 }, (_, i) => login(viaProxy(`203.0.113.${i}`), `guess${round}x${i}`, wrong))
    checked += (await tally(batch))[401] ?? 0
  }
  expect(checked).toBe(150)
  expect((await login(viaProxy('198.51.100.20'), 'ann', password)).status).toBe(200)
  w.close()
  // About 150 argon2 checks run for real here too, see below.
}, 30_000)

test('with the proxy declared, each client behind it has its own address limit', async () => {
  const w = createWorld()
  for (const [n, trust] of ['1', '10.0.0.0/8'].entries()) {
    const trustedProxies = parseTrustedProxies(trust) ?? { kind: 'none' as const }
    const client = (ip: string) => browser(w, { ip: '10.0.0.2', trustedProxies, headers: { 'x-forwarded-for': ip } })
    let spent = 0
    for (let round = 0; round < 5; round++) {
      const batch = Array.from({ length: 25 }, (_, i) =>
        login(client(`203.0.113.${50 + n * 2}`), `p${n}spray${round}x${i}`, wrong),
      )
      spent += (await tally(batch))[401] ?? 0
    }
    expect([trust, spent]).toEqual([trust, 100])
    expect((await login(client(`203.0.113.${50 + n * 2}`), `p${n}one-more`, wrong)).status).toBe(429)
    expect((await login(client(`203.0.113.${51 + n * 2}`), `p${n}one-more`, wrong)).status).toBe(401)
  }
  w.close()
  // About 200 argon2 checks run for real here, which can pass bun's 5 second default on a busy machine.
}, 30_000)

test('an address the proxy did not add cannot be forged through X-Forwarded-For', () => {
  const trust = parseTrustedProxies('10.0.0.0/8') ?? { kind: 'none' as const }
  const headers = new Headers({ 'x-forwarded-for': '198.51.100.99, 203.0.113.5, 10.0.0.9' })
  expect(clientAddress(headers, '10.0.0.2', trust)).toEqual({ known: true, ip: '203.0.113.5' })
  expect(clientAddress(headers, '203.0.113.77', trust)).toEqual({ known: true, ip: '203.0.113.77' })
  expect(clientAddress(new Headers(), '::ffff:192.0.2.1', { kind: 'none' })).toEqual({ known: true, ip: '192.0.2.1' })
  expect(parseTrustedProxies('nonsense')).toBeNull()
})

test('the login page may ask for passkey options as often as it loads; failed assertions are what is limited', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const key = createAuthenticator('http://localhost:3000')
  await w.ok(ann.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
  })
  const at = (ip: string) => browser(w, { ip })
  const options = await tally(
    Array.from({ length: 200 }, () => at('198.51.100.3').postJson('/auth/passkey/options', {})),
  )
  expect(options).toEqual({ 200: 200 })

  const forged = {
    id: 'AAAA',
    rawId: 'AAAA',
    type: 'public-key',
    response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' },
  }
  const failures = await tally(Array.from({ length: 40 }, () => at('198.51.100.3').postJson('/auth/passkey', forged)))
  expect(failures).toEqual({ 401: 30, 429: 10 })

  const elsewhere = at('198.51.100.4')
  const request = (await (await elsewhere.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  expect((await elsewhere.postJson('/auth/passkey', await key.get(request.options))).status).toBe(200)
  w.close()
})

test('checking the current password is limited apart from the login form', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const stranger = Array.from({ length: 30 }, (_, i) => login(browser(w, { ip: `203.0.113.${i}` }), 'ann', wrong))
  expect((await tally(stranger))[429]).toBe(20)

  const change = (current: string) =>
    w.invoke(ann.session, 'account.set_password', { currentPassword: current, newPassword: '新的密碼新的密碼新的' })
  for (let i = 0; i < 4; i++) expect(await change(wrong)).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(await change(password)).toMatchObject({ ok: true })
  for (let i = 0; i < 5; i++) await change(wrong)
  const waiting = await change('新的密碼新的密碼新的')
  expect(waiting).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(JSON.stringify(waiting)).toContain('秒後再試')
  w.close()
})
