import { afterEach, expect, test } from 'bun:test'
import { createAuthenticator } from '../testing/authenticator'
import { type Browser, browser } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const origin = 'http://localhost:3000'
const oldPassword = '一二三四五六七八九十'
const newPassword = '全新的密碼全新的密碼'
type Options = { challenge: string; rp: { id: string }; user: { id: string } }
type Key = ReturnType<typeof createAuthenticator>

const login = (b: Browser, username: string, password: string) => b.postJson('/auth/password', { username, password })

async function passkeyLogin(w: World, key: Key) {
  const b = browser(w)
  const request = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  return b.postJson('/auth/passkey', await key.get(request.options))
}

/** Bob with a password and a passkey, and an admin who can reset him. */
async function setup() {
  const w = createWorld()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const bob = w.user('阿寶', { username: 'bob' })
  await w.ok(bob.session, 'account.set_password', { newPassword: oldPassword })
  const key = createAuthenticator(origin)
  await w.ok(bob.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(bob.session, 'account.passkey_options', {})),
  })
  return { w, root, bob, key }
}

const resetPath = async (w: World, by: TestUser, userId: string) =>
  (await w.ok<{ path: string }>(by.session, 'admin.create_reset_link', { userId })).path

test('a reset with a password removes every old password and passkey', async () => {
  const { w, root, bob, key } = await setup()
  const path = await resetPath(w, root, bob.id)
  expect((await browser(w).submit(path, { password: newPassword })).status).toBe(303)
  expect((await login(browser(w), 'bob', oldPassword)).status).toBe(401)
  expect((await passkeyLogin(w, key)).status).toBe(404)
  expect((await login(browser(w), 'bob', newPassword)).status).toBe(200)
  w.close()
})

test('a reset with a passkey removes the old password and passkeys; only the new passkey works', async () => {
  const { w, root, bob, key } = await setup()
  const path = await resetPath(w, root, bob.id)
  const fresh = createAuthenticator(origin)
  const b = browser(w)
  const { options } = (await (await b.postJson(`${path}/passkey/options`, {})).json()) as { options: Options }
  expect((await b.postJson(`${path}/passkey`, await fresh.create(options))).status).toBe(200)
  expect((await login(browser(w), 'bob', oldPassword)).status).toBe(401)
  expect((await passkeyLogin(w, key)).status).toBe(404)
  expect((await passkeyLogin(w, fresh)).status).toBe(200)
  w.close()
})

test('invites and reset links stop working once whoever made them is no longer an enabled admin', async () => {
  for (const demote of ['set_admin', 'set_disabled'] as const) {
    const { w, root, bob } = await setup()
    const other = w.user('副管理員', { admin: true, username: 'deputy' })
    const invite = (
      await w.ok<{ path: string }>(other.session, 'admin.create_invite', { username: null, isAdmin: true })
    ).path
    const reset = await resetPath(w, other, bob.id)
    if (demote === 'set_admin') await w.ok(root.session, 'admin.set_admin', { userId: other.id, isAdmin: false })
    else await w.ok(root.session, 'admin.set_disabled', { userId: other.id, disabled: true })
    for (const path of [invite, reset])
      expect([demote, path, (await browser(w).open(path)).status]).toEqual([demote, path, 404])
    expect((await browser(w).submit(reset, { password: newPassword })).status).toBe(404)

    // Made an admin again, the old links stay dead.
    if (demote === 'set_admin') await w.ok(root.session, 'admin.set_admin', { userId: other.id, isAdmin: true })
    else await w.ok(root.session, 'admin.set_disabled', { userId: other.id, disabled: false })
    for (const path of [invite, reset]) expect((await browser(w).open(path)).status).toBe(404)
    expect((await login(browser(w), 'bob', oldPassword)).status).toBe(200)
    w.close()
  }
})

test('the account keeps a record of resets and login changes that it can read and no admin can change', async () => {
  const { w, root, bob } = await setup()
  const path = await resetPath(w, root, bob.id)
  const b = browser(w, { ip: '192.0.2.44' })
  expect((await b.submit(path, { password: newPassword })).status).toBe(303)

  const me = (await (await b.action('account.me')).json()) as { value: { notice: unknown } }
  expect(me.value.notice).toMatchObject({ kind: 'reset_completed', by: { kind: 'admin', name: '管理員' } })
  const log = (await (await b.action('account.security_log')).json()) as { value: { events: unknown[] } }
  expect(log.value.events.slice(0, 2)).toMatchObject([
    { kind: 'reset_completed', ip: '192.0.2.44' },
    { kind: 'reset_link_created', by: { kind: 'admin', name: '管理員' } },
  ])
  expect(log.value.events.map((e) => (e as { kind: string }).kind)).toEqual([
    'reset_completed',
    'reset_link_created',
    'passkey_added',
    'password_set',
  ])

  expect((await b.action('account.dismiss_notice')).status).toBe(200)
  expect(await (await b.action('account.me')).json()).toMatchObject({ value: { notice: null } })

  // An admin reads only their own record; nothing an admin can call reaches bob's.
  const theirs = await w.ok<{ events: unknown[] }>(root.session, 'account.security_log', {})
  expect(theirs.events).toEqual([])
  expect(
    w.aina.registry.actions.filter((a) => a.name.startsWith('admin.') && /security|event|log/.test(a.name)),
  ).toEqual([])
  w.close()
})

test('open reset links are listed for admins and can be revoked, which the account sees', async () => {
  const { w, root, bob } = await setup()
  const path = await resetPath(w, root, bob.id)
  const listed = await w.ok<{ resetLinks: { id: string; username: string; createdBy: string }[] }>(
    root.session,
    'admin.list_users',
    {},
  )
  expect(listed.resetLinks).toMatchObject([{ username: 'bob', createdBy: '管理員' }])
  await w.ok(root.session, 'admin.revoke_reset_link', { linkId: listed.resetLinks[0]?.id })
  expect((await browser(w).open(path)).status).toBe(404)
  expect(await w.ok(root.session, 'admin.list_users', {})).toMatchObject({ resetLinks: [] })
  const log = await w.ok<{ events: { kind: string }[] }>(bob.session, 'account.security_log', {})
  expect(log.events[0]).toMatchObject({ kind: 'reset_link_revoked', by: { kind: 'admin', name: '管理員' } })
  w.close()
})

test('being disabled and enabled, and losing a passkey, are on the record', async () => {
  const { w, root, bob } = await setup()
  await w.ok(root.session, 'admin.set_disabled', { userId: bob.id, disabled: true })
  await w.ok(root.session, 'admin.set_disabled', { userId: bob.id, disabled: false })
  const again = w.humanSession(bob.id)
  const { passkeys } = await w.ok<{ passkeys: { id: string }[] }>(again, 'account.security', {})
  await w.ok(again, 'account.remove_passkey', { passkeyId: passkeys[0]?.id })
  await w.ok(again, 'account.remove_password', {}).catch(() => undefined)
  const log = await w.ok<{ events: { kind: string }[] }>(again, 'account.security_log', {})
  expect(log.events.map((e) => e.kind).slice(0, 3)).toEqual(['passkey_removed', 'enabled', 'disabled'])
  w.close()
})
