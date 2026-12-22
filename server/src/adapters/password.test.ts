import { afterEach, expect, test } from 'bun:test'
import { issueLink } from '../auth/logins'
import { hashPassword } from '../auth/passwords'
import type { Session } from '../core/actor'
import type { UserId } from '../core/ids'
import { createAuthenticator } from '../testing/authenticator'
import { browser, site } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const password = '一二三四五六七八九十'

type Options = { challenge: string; rp: { id: string }; user: { id: string } }

/** Gives the account a passkey, made in the test authenticator. */
async function withPasskey(w: World, session: Session) {
  const key = createAuthenticator('http://localhost:3000')
  await w.ok(session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(session, 'account.passkey_options', {})),
  })
}

async function withPassword(w: World, userId: UserId, pw = password) {
  w.aina.aina.setPasswordHash(userId, await hashPassword(pw))
}

/** Everything a caller can observe about an answer except the Date header. */
async function observed(res: Response) {
  const headers = [...res.headers].filter(([k]) => k !== 'date')
  return { status: res.status, headers, body: await res.text() }
}

const login = (b: ReturnType<typeof browser>, username: string, pw: string) =>
  b.postJson('/auth/password', { username, password: pw })

test('the right password logs in; the cookie then calls actions', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const b = browser(w)
  const res = await login(b, 'Ann', password)
  expect(res.status).toBe(200)
  expect(res.headers.get('set-cookie')).toContain('HttpOnly')
  expect(await (await b.action('account.me')).json()).toMatchObject({ ok: true, value: { username: 'ann' } })
  w.close()
})

test('an unknown account, a wrong password, no password and a disabled account answer with the same bytes', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const off = w.user('停用', { username: 'off' })
  w.user('沒密碼', { username: 'nopass' })
  await withPassword(w, ann.id)
  await withPassword(w, off.id)
  w.aina.aina.disableUser(off.id)

  const answers = await Promise.all(
    [
      ['ghost', password],
      ['ann', '錯的密碼錯的密碼錯的'],
      ['nopass', password],
      ['off', password],
      ['NOT A NAME', password],
    ].map(async ([u, p]) => observed(await login(browser(w, { ip: `10.0.0.${u?.length}` }), u ?? '', p ?? ''))),
  )
  expect(answers[0]?.status).toBe(401)
  for (const a of answers) expect(a).toEqual(answers[0] ?? a)
  w.close()
})

test('a login attempt on an account that does not exist still costs one argon2id verification', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const b = browser(w)
  await login(b, 'warmup', password)
  const median = async (username: string) => {
    const times: number[] = []
    for (let i = 0; i < 3; i++) {
      const t = performance.now()
      await login(browser(w, { ip: `10.1.${username.length}.${i}` }), username, '不是這個密碼不是這個')
      times.push(performance.now() - t)
    }
    return times.sort((a, b) => a - b)[1] ?? 0
  }
  const known = await median('ann')
  const unknown = await median('nobody-here')
  // argon2id takes tens of milliseconds; a skipped verification would answer in well under one.
  expect(known).toBeGreaterThan(5)
  expect(unknown).toBeGreaterThan(known * 0.5)
  expect(unknown).toBeLessThan(known * 2)
  w.close()
})

test('a password needs ten characters, counted as people count them', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const short = await w.invoke(ann.session, 'account.set_password', { newPassword: '九個字九個字九個字' })
  expect(short).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'newPassword' }] } })
  expect(await w.invoke(ann.session, 'account.set_password', { newPassword: '十個中文字十個中文字' })).toMatchObject({
    ok: true,
  })
  w.close()
})

test('changing a password needs the current one and logs out every other device', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const [laptop, phone] = [browser(w), browser(w)]
  await w.ok(ann.session, 'account.set_password', { newPassword: password })
  await login(laptop, 'ann', password)
  await login(phone, 'ann', password)

  const missing = await (await laptop.action('account.set_password', { newPassword: '新的密碼新的密碼新的' })).json()
  expect(missing).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  const wrong = await laptop.action('account.set_password', {
    currentPassword: '猜的猜的猜的猜的猜的',
    newPassword: '新的密碼新的密碼新的',
  })
  expect(await wrong.json()).toMatchObject({ ok: false, error: { code: 'not_allowed' } })

  const changed = await laptop.action('account.set_password', {
    currentPassword: password,
    newPassword: '新的密碼新的密碼新的',
  })
  expect(await changed.json()).toMatchObject({ ok: true, value: { ended: 2 } })
  expect((await laptop.action('projects.list')).status).toBe(200)
  expect((await phone.action('projects.list')).status).toBe(401)
  expect((await login(browser(w), 'ann', password)).status).toBe(401)
  expect((await login(browser(w), 'ann', '新的密碼新的密碼新的')).status).toBe(200)
  w.close()
})

test('when an admin turns password login off, passwords stop working and one-time links still do', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  await withPasskey(w, root.session)
  await withPasskey(w, ann.session)
  await w.ok(root.session, 'admin.update_settings', { passwordLogin: false })
  expect(await (await browser(w).open('/auth/methods')).json()).toMatchObject({ password: false, passkey: true })
  const refused = await login(browser(w), 'ann', password)
  expect(refused.status).toBe(403)
  expect(await refused.json()).toMatchObject({ error: { code: 'password_login_disabled' } })
  expect(await w.ok(ann.session, 'account.security', {})).toMatchObject({ hasPassword: true, passwordLogin: false })

  const b = browser(w)
  expect((await b.redeem(`/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`)).status).toBe(
    303,
  )
  await w.ok(root.session, 'admin.update_settings', { passwordLogin: true })
  expect((await login(browser(w), 'ann', password)).status).toBe(200)
  w.close()
})

test('a password login from another site is refused before any check', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  await withPassword(w, ann.id)
  const evil = await browser(w).postJson(
    '/auth/password',
    { username: 'ann', password },
    { origin: 'http://evil.test' },
  )
  expect(evil.status).toBe(403)
  expect((await browser(w).postJson('/auth/password', { username: 'ann', password }, { origin: site })).status).toBe(
    200,
  )
  w.close()
})

test('a password works however the keyboard encoded it: composed, decomposed, full-width or half-width', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const set = 'Café密碼ＡＢＣ１２３'
  await w.ok(ann.session, 'account.set_password', { newPassword: set })
  for (const typed of [set, set.normalize('NFD'), 'Café密碼ABC123'.normalize('NFD'), 'Café密碼ABC123']) {
    expect((await login(browser(w), 'ann', typed)).status).toBe(200)
  }
  expect((await login(browser(w), 'ann', 'Cafe密碼ABC123')).status).toBe(401)
  w.close()
})

test('password login cannot be turned off where it would lock someone out', async () => {
  const lan = createWorld(undefined, { origins: ['http://192.168.1.20:3000'] })
  const lanRoot = lan.user('管理員', { admin: true })
  expect(await lan.invoke(lanRoot.session, 'admin.update_settings', { passwordLogin: false })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed', message: expect.stringContaining('HTTPS') },
  })
  lan.close()

  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const off = w.user('停用的人')
  w.aina.aina.disableUser(off.id)
  await withPasskey(w, root.session)
  const refused = await w.invoke(root.session, 'admin.update_settings', { passwordLogin: false })
  expect(refused).toMatchObject({ ok: false, error: { code: 'not_allowed', message: expect.stringContaining('小安') } })
  expect(JSON.stringify(refused)).not.toContain('停用的人')
  expect(w.aina.aina.setting('password_login')).toBe('on')
  await withPasskey(w, ann.session)
  expect(await w.invoke(root.session, 'admin.update_settings', { passwordLogin: false })).toMatchObject({ ok: true })
  w.close()
})

test('with password login off, invites and reset links offer only a passkey and refuse a password', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = w.user('小安', { username: 'ann' })
  await withPasskey(w, root.session)
  await withPasskey(w, ann.session)
  await w.ok(root.session, 'admin.update_settings', { passwordLogin: false })
  const invite = (await w.ok<{ path: string }>(root.session, 'admin.create_invite', { username: null, isAdmin: false }))
    .path
  const reset = (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: ann.id })).path
  for (const path of [invite, reset]) {
    const html = await (await browser(w).open(path)).text()
    expect(html).not.toContain('name="password"')
    expect(html).toContain('id="passkey-button"')
  }
  const b = browser(w)
  const viaInvite = await b.submit(invite, { username: 'bob', displayName: '阿寶', timezone: 'UTC', password })
  expect(viaInvite.status).toBe(403)
  expect(w.aina.aina.userByUsername('bob')).toBeNull()
  const viaReset = await b.submit(reset, { password })
  expect(viaReset.status).toBe(403)
  expect(b.cookie).toBeNull()
  expect(w.aina.aina.passwordHash(ann.id)).toBeNull()
  // Both links are still unused.
  expect((await browser(w).open(invite)).status).toBe(200)
  expect((await browser(w).open(reset)).status).toBe(200)
  w.close()
})
