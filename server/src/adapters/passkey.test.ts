import { afterEach, expect, test } from 'bun:test'
import { relyingParty } from '../auth/passkeys'
import { createAuthenticator } from '../testing/authenticator'
import { browser } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

const origin = 'http://localhost:3000'

type Options = { challenge: string; rp: { id: string }; user: { id: string } }

test('passkeys work on HTTPS and on http://localhost, and on nothing else', () => {
  expect(relyingParty(['https://aina.example'])).toEqual({
    id: 'aina.example',
    name: 'Aina',
    origins: ['https://aina.example'],
  })
  expect(relyingParty(['http://localhost:3000'])?.id).toBe('localhost')
  expect(relyingParty(['http://192.168.1.20:3000'])).toBeNull()
  expect(relyingParty(['http://aina.lan'])).toBeNull()
  expect(relyingParty(['http://192.168.1.20', 'https://aina.example'])?.id).toBe('aina.example')
})

test('over plain HTTP that is not localhost, passkeys are not offered and every passkey door is shut', async () => {
  const w = createWorld(undefined, { origins: ['http://192.168.1.20:3000'] })
  const ann = w.user('小安')
  const b = browser(w, { origins: ['http://192.168.1.20:3000'] })
  expect(await (await b.open('/auth/methods')).json()).toMatchObject({ password: true, passkey: false })
  const options = await b.postJson('/auth/passkey/options', {}, { origin: 'http://192.168.1.20:3000' })
  expect(options.status).toBe(404)
  expect(await w.ok(ann.session, 'account.security', {})).toMatchObject({ rpId: null })
  expect(await w.invoke(ann.session, 'account.passkey_options', {})).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  w.close()
})

test('a person adds a passkey, logs in with it, and the counter moves forward', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const key = createAuthenticator(origin)

  const options = await w.ok<Options>(ann.session, 'account.passkey_options', {})
  expect(options.rp.id).toBe('localhost')
  const added = await w.ok<{ passkeys: { id: string }[] }>(ann.session, 'account.add_passkey', {
    credential: await key.create(options),
  })
  expect(added.passkeys).toHaveLength(1)

  const b = browser(w)
  const request = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  const res = await b.postJson('/auth/passkey', await key.get(request.options))
  expect(res.status).toBe(200)
  expect(await (await b.action('account.me')).json()).toMatchObject({ ok: true, value: { username: 'ann' } })

  const second = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  expect((await browser(w).postJson('/auth/passkey', await key.get(second.options))).status).toBe(200)
  w.close()
})

test('a challenge works once, and a passkey cannot be added for someone else’s challenge', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const key = createAuthenticator(origin)
  const annOptions = await w.ok<Options>(ann.session, 'account.passkey_options', {})
  const made = await key.create(annOptions)
  expect(await w.invoke(bob.session, 'account.add_passkey', { credential: made })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  // Bob's attempt used up the challenge, so Ann's own try is refused too.
  expect(await w.invoke(ann.session, 'account.add_passkey', { credential: made })).toMatchObject({ ok: false })

  const fresh = await w.ok<Options>(ann.session, 'account.passkey_options', {})
  await w.ok(ann.session, 'account.add_passkey', { credential: await key.create(fresh) })
  const b = browser(w)
  const request = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
  const assertion = await key.get(request.options)
  expect((await b.postJson('/auth/passkey', assertion)).status).toBe(200)
  expect((await browser(w).postJson('/auth/passkey', assertion)).status).toBe(401)
  w.close()
})

test('an unknown passkey gets its own answer so the browser can forget it; a disabled account cannot log in', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const key = createAuthenticator(origin)
  await w.ok(ann.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
  })
  const stranger = createAuthenticator(origin)
  await stranger.create({ challenge: 'x', rp: { id: 'localhost' }, user: { id: 'eA' } })
  const b = browser(w)
  const opts = async () =>
    ((await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }).options
  const unknown = await b.postJson('/auth/passkey', await stranger.get(await opts()))
  expect(unknown.status).toBe(404)
  expect(await unknown.json()).toMatchObject({ error: { code: 'unknown_credential' } })

  w.aina.aina.disableUser(ann.id)
  expect((await b.postJson('/auth/passkey', await key.get(await opts()))).status).toBe(401)
  w.close()
})

test('a passkey gets the name its person gives it, and only from them', async () => {
  const w = createWorld()
  const [ann, bob] = [w.user('小安'), w.user('阿寶')]
  const key = createAuthenticator(origin)
  const added = await w.ok<{ passkeys: { id: string }[] }>(ann.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
  })
  const passkeyId = added.passkeys[0]?.id
  const rename = (who: typeof ann, name: string) => w.invoke(who.session, 'account.rename_passkey', { passkeyId, name })
  expect(await rename(bob, '別人的')).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(await rename(ann, ' 手機 ')).toMatchObject({ ok: true, value: { passkeys: [{ name: '手機' }] } })
  w.close()
})

test('the last way to log in cannot be removed', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const key = createAuthenticator(origin)
  const added = await w.ok<{ passkeys: { id: string }[] }>(ann.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
  })
  const only = added.passkeys[0]?.id
  expect(await w.invoke(ann.session, 'account.remove_passkey', { passkeyId: only })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  await w.ok(ann.session, 'account.set_password', { newPassword: '一二三四五六七八九十' })
  expect(await w.ok(ann.session, 'account.remove_passkey', { passkeyId: only })).toMatchObject({ passkeys: [] })
  expect(await w.invoke(ann.session, 'account.remove_password', {})).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  w.close()
})

test('with password login off site-wide, a password does not count as a way in', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const key = createAuthenticator(origin)
  const added = await w.ok<{ passkeys: { id: string }[] }>(ann.session, 'account.add_passkey', {
    credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
  })
  await w.ok(ann.session, 'account.set_password', { newPassword: '一二三四五六七八九十' })
  await w.ok(root.session, 'account.add_passkey', {
    credential: await createAuthenticator(origin).create(
      await w.ok<Options>(root.session, 'account.passkey_options', {}),
    ),
  })
  await w.ok(root.session, 'admin.update_settings', { passwordLogin: false })
  expect(await w.invoke(ann.session, 'account.remove_passkey', { passkeyId: added.passkeys[0]?.id })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  w.close()
})

test('removing a way to log in ends the logins it opened on other devices, and only those', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const password = '一二三四五六七八九十'
  await w.ok(ann.session, 'account.set_password', { newPassword: password })
  const [keyA, keyB] = [createAuthenticator(origin), createAuthenticator(origin)]
  for (const key of [keyA, keyB]) {
    await w.ok(ann.session, 'account.add_passkey', {
      credential: await key.create(await w.ok<Options>(ann.session, 'account.passkey_options', {})),
    })
  }
  const withPasskey = async (key: typeof keyA) => {
    const b = browser(w)
    const request = (await (await b.postJson('/auth/passkey/options', {})).json()) as { options: Options }
    expect((await b.postJson('/auth/passkey', await key.get(request.options))).status).toBe(200)
    return b
  }
  const phone = browser(w)
  expect((await phone.postJson('/auth/password', { username: 'ann', password })).status).toBe(200)
  const tablet = await withPasskey(keyB)
  const laptop = await withPasskey(keyA)
  const alive = async () =>
    Promise.all([phone, tablet, laptop].map(async (b) => (await b.action('projects.list')).status))

  expect((await laptop.action('account.remove_password')).status).toBe(200)
  expect(await alive()).toEqual([401, 200, 200])

  const security = await w.ok<{ passkeys: { id: string; credentialId: string }[] }>(ann.session, 'account.security', {})
  const b = security.passkeys.find(
    (p) => p.credentialId === Buffer.from(keyB.credentials[0]?.id ?? []).toString('base64url'),
  )
  expect((await laptop.action('account.remove_passkey', { passkeyId: b?.id })).status).toBe(200)
  expect(await alive()).toEqual([401, 401, 200])
  w.close()
})
