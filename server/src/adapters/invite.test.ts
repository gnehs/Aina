import { afterEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { invitePolicy, issueInvite, issueResetLink } from '../auth/invites'
import { issueLink, loginPolicy } from '../auth/logins'
import { createAuthenticator } from '../testing/authenticator'
import { browser } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const origin = 'http://localhost:3000'
type Options = { challenge: string; rp: { id: string }; user: { id: string } }

function admin(w: World) {
  return w.user('管理員', { admin: true, username: 'root' })
}

async function invite(
  w: World,
  by: ReturnType<typeof admin>,
  input = { username: null as string | null, isAdmin: false },
) {
  return (await w.ok<{ path: string; expiresAt: string }>(by.session, 'admin.create_invite', input)).path
}

const accept = (b: ReturnType<typeof browser>, path: string, fields: Record<string, string>) =>
  b.submit(path, {
    username: 'bob',
    displayName: '阿寶',
    timezone: 'Asia/Taipei',
    password: '一二三四五六七八九十',
    ...fields,
  })

test('an invite opens a form, makes an account with its notes, and works once', async () => {
  const w = createWorld()
  const root = admin(w)
  const path = await invite(w, root)
  const b = browser(w)
  const page = await b.open(path)
  expect(page.status).toBe(200)
  const html = await page.text()
  expect(html).toContain('autocomplete="new-password"')
  expect(html).toContain('id="passkey-button"')

  const created = await accept(b, path, {})
  expect(created.status).toBe(303)
  expect(await (await b.action('account.me')).json()).toEqual({
    ok: true,
    value: {
      id: expect.any(String),
      username: 'bob',
      displayName: '阿寶',
      isAdmin: false,
      timezone: 'Asia/Taipei',
      notice: null,
    },
  })
  const projects = (await (await b.action('projects.list')).json()) as { value: { projects: { flavor: string }[] } }
  expect(projects.value.projects.map((p) => p.flavor)).toEqual(['notes'])
  expect(
    (await browser(w).postJson('/auth/password', { username: 'bob', password: '一二三四五六七八九十' })).status,
  ).toBe(200)

  const again = await accept(browser(w), path, { username: 'carol' })
  expect(again.status).toBe(404)
  expect(w.aina.aina.userByUsername('carol')).toBeNull()
  w.close()
})

test('an invite can name the account and make an admin; the name typed on the form is ignored', async () => {
  const w = createWorld()
  const root = admin(w)
  const path = await invite(w, root, { username: 'Dora', isAdmin: true })
  const b = browser(w)
  const html = await (await b.open(path)).text()
  expect(html).toContain('value="dora" readonly')
  expect((await accept(b, path, { username: 'someone-else' })).status).toBe(303)
  expect(await (await b.action('account.me')).json()).toMatchObject({
    value: { id: expect.any(String), username: 'dora', isAdmin: true },
  })
  w.close()
})

test('a short password or a taken name sends the form back with the reason', async () => {
  const w = createWorld()
  const root = admin(w)
  const path = await invite(w, root)
  const short = await accept(browser(w), path, { password: '太短' })
  expect(short.status).toBe(422)
  expect(await short.text()).toContain('密碼至少要 10 個字元')
  const taken = await accept(browser(w), path, { username: 'root' })
  expect(taken.status).toBe(422)
  expect(await taken.text()).toContain('已經有人用了')
  expect((await accept(browser(w), path, {})).status).toBe(303)
  w.close()
})

test('used, expired, revoked and unknown invites answer with the same bytes', async () => {
  const w = createWorld()
  const root = admin(w)
  const used = await invite(w, root)
  await accept(browser(w), used, {})
  const revoked = await invite(w, root)
  const listed = await w.ok<{ invites: { id: string }[] }>(root.session, 'admin.list_users', {})
  await w.ok(root.session, 'admin.revoke_invite', { inviteId: listed.invites[0]?.id })
  const old = issueInvite(
    w.aina.aina,
    root.id,
    { username: null, isAdmin: false },
    new Date(Date.now() - invitePolicy.lifetimeMs - 1000),
  )
  const answers = await Promise.all(
    [used, revoked, `/auth/invite/${old.token}`, '/auth/invite/nope'].map(async (p) => {
      const res = await browser(w).open(p)
      return { status: res.status, body: await res.text() }
    }),
  )
  expect(answers[0]?.status).toBe(404)
  for (const a of answers) expect(a).toEqual(answers[0] ?? a)
  w.close()
})

test('an invite can be accepted with a passkey instead of a password', async () => {
  const w = createWorld()
  const root = admin(w)
  const path = await invite(w, root)
  const b = browser(w)
  const key = createAuthenticator(origin)
  const opts = await b.postJson(`${path}/passkey/options`, {
    username: 'bob',
    displayName: '阿寶',
    timezone: 'Asia/Taipei',
  })
  expect(opts.status).toBe(200)
  const { options } = (await opts.json()) as { options: Options }
  expect((await b.postJson(`${path}/passkey`, await key.create(options))).status).toBe(200)
  expect(await (await b.action('account.security')).json()).toMatchObject({
    ok: true,
    value: { hasPassword: false, passkeys: [{ name: expect.any(String) }] },
  })
  const login = browser(w)
  const req = (await (await login.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  expect((await login.postJson('/auth/passkey', await key.get(req.options))).status).toBe(200)
  expect(await (await login.action('account.me')).json()).toMatchObject({
    value: { id: expect.any(String), username: 'bob' },
  })
  w.close()
})

test('a reset link sets a new password, ends every existing login, and works once', async () => {
  const w = createWorld()
  const root = admin(w)
  const path = await invite(w, root)
  const phone = browser(w)
  await accept(phone, path, {})
  const bob = w.aina.aina.userByUsername('bob')
  if (!bob) throw new Error('bob was not created')

  const reset = (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: bob.id })).path
  const b = browser(w)
  expect(await (await b.open(reset)).text()).toContain('阿寶')
  expect((await b.submit(reset, { password: '全新的密碼全新的密碼' })).status).toBe(303)
  expect((await b.action('projects.list')).status).toBe(200)
  expect((await phone.action('projects.list')).status).toBe(401)
  expect(
    (await browser(w).postJson('/auth/password', { username: 'bob', password: '一二三四五六七八九十' })).status,
  ).toBe(401)
  expect(
    (await browser(w).postJson('/auth/password', { username: 'bob', password: '全新的密碼全新的密碼' })).status,
  ).toBe(200)
  expect((await browser(w).open(reset)).status).toBe(404)
  w.close()
})

test('a reset link can add a passkey instead, and lasts a day', async () => {
  const w = createWorld()
  const root = admin(w)
  const ann = w.user('小安', { username: 'ann' })
  const stale = issueResetLink(w.aina.aina, ann.id, null, new Date(Date.now() - loginPolicy.resetLinkMs - 1000))
  expect((await browser(w).open(`/auth/reset/${stale.token}`)).status).toBe(404)

  const before = browser(w)
  await before.redeem(`/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`)
  expect((await before.action('projects.list')).status).toBe(200)
  const reset = (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: ann.id })).path
  const b = browser(w)
  const key = createAuthenticator(origin)
  const { options } = (await (await b.postJson(`${reset}/passkey/options`, {})).json()) as { options: Options }
  expect((await b.postJson(`${reset}/passkey`, await key.create(options))).status).toBe(200)
  expect((await before.action('projects.list')).status).toBe(401)
  expect(await (await b.action('account.security')).json()).toMatchObject({ value: { passkeys: [{}] } })
  w.close()
})

test('a one-time login link shows a confirm page on GET and is spent only by the POST', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const path = `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`
  for (let i = 0; i < 3; i++) {
    const preview = await browser(w).open(path)
    expect(preview.status).toBe(200)
    expect(preview.headers.get('set-cookie')).toBeNull()
  }
  expect((await browser(w).redeem(path)).status).toBe(303)
  expect((await browser(w).open(path)).status).toBe(404)
  w.close()
})

test('aina.db never holds an invite, a reset link or a passkey challenge in the clear', async () => {
  const w = createWorld()
  const root = admin(w)
  const ann = w.user('小安', { username: 'ann' })
  const invitePath = await invite(w, root)
  const resetPath = (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: ann.id })).path
  const b = browser(w)
  const login = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  const register = await w.ok<Options>(ann.session, 'account.passkey_options', {})
  const secrets = [
    invitePath.split('/').pop() ?? '',
    resetPath.split('/').pop() ?? '',
    login.options.challenge,
    register.challenge,
  ]
  for (const s of secrets) expect(s.length).toBeGreaterThan(20)

  const rows = w.aina.aina.db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((t) => JSON.stringify(w.aina.aina.db.all(`SELECT * FROM "${t.name}"`)))
    .join('\n')
  w.close()
  const files = readdirSync(w.dir)
    .filter((f) => f.startsWith('aina.db'))
    .map((f) => readFileSync(join(w.dir, f)).toString('latin1'))
  for (const s of secrets) {
    expect(rows.includes(s)).toBe(false)
    for (const f of files) expect(f.includes(s)).toBe(false)
  }
})

test('an invite answers whether a name is taken only when it is redeemed, and only a few times', async () => {
  const w = createWorld()
  const root = admin(w)
  w.user('小安', { username: 'ann' })
  const path = await invite(w, root)
  const options = async (username: string) => {
    const res = await browser(w).postJson(`${path}/passkey/options`, { username, displayName: '某人', timezone: 'UTC' })
    const body = (await res.json()) as { options?: { user?: { name?: string } } }
    return { status: res.status, ok: body.options?.user?.name === username }
  }
  expect(await options('ann')).toEqual(await options('nobody-yet'))

  for (let i = 0; i < invitePolicy.takenAnswers; i++) {
    expect((await accept(browser(w), path, { username: 'ann' })).status).toBe(422)
  }
  expect((await accept(browser(w), path, { username: 'free-name' })).status).toBe(404)
  expect((await browser(w).open(path)).status).toBe(404)
  expect(w.aina.aina.userByUsername('free-name')).toBeNull()
  w.close()
})
