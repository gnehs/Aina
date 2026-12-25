import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { issueLink } from '../auth/logins'
import type { SsoConfig } from '../auth/sso'
import { newId } from '../core/ids'
import { type Browser, browser, site } from '../testing/browser'
import { type Breakage, type Idp, type Person, startIdp } from '../testing/idp'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

let idp: Idp
let w: World
let warn: ReturnType<typeof spyOn<Console, 'warn'>>
beforeEach(async () => {
  idp = await startIdp()
  // What went wrong with an SSO login is logged for the deployer.
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  w.close()
  await idp.stop()
  warn.mockRestore()
  cleanupTempDirs()
})

const world = (over: Partial<SsoConfig> = {}, timing = {}) => {
  w = createWorld(undefined, { origins: [site], sso: idp.config(over), ssoTiming: timing })
  return w
}

type Started = { ok: boolean; url?: string; error?: { code: string; message: string } }
const start = async (
  b: Browser,
  path = '/auth/sso/start',
  body: unknown = { purpose: 'login', timezone: 'Asia/Taipei' },
) => {
  const res = await b.postJson(path, body)
  return { status: res.status, ...((await res.json()) as Started) }
}
/** Follows the browser to the identity service and returns the address it is sent back to. */
const visit = async (url: string) => {
  const res = await fetch(url, { redirect: 'manual' })
  const back = res.headers.get('location') ?? ''
  expect(back).toStartWith(`${site}/auth/sso/callback?`)
  return back.slice(site.length)
}
/** One whole trip; returns where the browser ends up. */
const trip = async (b: Browser, person: Person | null, path?: string, body?: unknown): Promise<string> => {
  idp.signIn(person)
  const started = await start(b, path, body)
  if (!started.url) throw new Error(`did not start: ${JSON.stringify(started)}`)
  const res = await b.open(await visit(started.url))
  expect(res.status).toBe(303)
  return res.headers.get('location') ?? ''
}
const me = async (b: Browser) => {
  const res = await b.action('account.me')
  return res.status === 200
    ? ((await res.json()) as { value: { username: string; displayName: string; isAdmin: boolean; timezone: string } })
        .value
    : null
}
const usernames = () => w.aina.aina.users().map((u) => u.username)
const link = async (b: Browser, person: Person) => trip(b, person, '/auth/sso/start', { purpose: 'link' })
const loggedIn = (userId: Parameters<World['login']>[0]) => {
  const b = browser(w)
  b.cookie = `aina_login=${w.login(userId)}`
  return b
}

test('the first login of someone in the group makes an account; later ones open the same account', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('Ann.Lee@Home', { firstName: '安', lastName: '李', groups: [family] })
  const b = browser(w)
  expect(await trip(b, ann)).toBe('/')
  expect(await me(b)).toMatchObject({
    username: 'ann.lee',
    displayName: '安 李',
    isAdmin: false,
    timezone: 'Asia/Taipei',
  })

  // Renaming at the identity service, or taking a new address, changes nothing here.
  ann.username = 'someone-else'
  ann.email = 'new@example.com'
  const other = browser(w)
  expect(await trip(other, ann)).toBe('/')
  expect(await me(other)).toMatchObject({ username: 'ann.lee' })
  expect(usernames()).toEqual(['root', 'ann.lee'])
})

test('someone outside the group gets no login and no account', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const guests = idp.addGroup('guests', 'family')
  const b = browser(w)
  expect(await trip(b, idp.addPerson('eve', { groups: [guests] }))).toBe('/?sso=not_allowed')
  expect(b.cookie).toBeNull()
  expect(usernames()).toEqual(['root'])
})

test('without a group, an invite is needed; accepting it with SSO makes the account it names', async () => {
  world()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann')
  const b = browser(w)
  expect(await trip(b, ann)).toBe('/?sso=not_allowed')
  expect(usernames()).toEqual(['root'])

  const made = await w.ok<{ path: string }>(root.session, 'admin.create_invite', { username: 'annie', isAdmin: false })
  expect(await (await b.open(made.path)).text()).toContain('用 Pocket ID 建立帳號')
  const account = { username: 'ignored', displayName: '小安', timezone: 'Asia/Taipei' }
  expect(await trip(b, ann, `${made.path}/sso`, account)).toBe('/')
  expect(await me(b)).toMatchObject({ username: 'annie', displayName: '小安' })
  expect((await b.open(made.path)).status).toBe(404)

  const again = browser(w)
  expect(await trip(again, ann)).toBe('/')
  expect(await me(again)).toMatchObject({ username: 'annie' })
})

test('an invite accepted with an identity that already has an account is refused and stays usable', async () => {
  world({ group: 'family' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  await trip(browser(w), ann)
  const made = await w.ok<{ path: string }>(root.session, 'admin.create_invite', { username: null, isAdmin: true })
  const account = { username: 'second', displayName: '第二個', timezone: 'UTC' }
  const b = browser(w)
  const landed = await trip(b, ann, `${made.path}/sso`, account)
  expect(landed).toBe(`${made.path}?sso=linked_elsewhere`)
  expect(await (await b.open(landed)).text()).toContain('已經連結到另一個 Aina 帳號')
  expect(usernames()).toEqual(['root', 'ann'])
})

test('the same email and account name with another sub never enters the existing account', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { email: 'ann@example.com', groups: [family] })
  const b = browser(w)
  await trip(b, ann)
  const secret = await (await b.action('projects.create', { name: '薪資' })).json()
  expect(secret).toMatchObject({ ok: true })

  const impostor = idp.addPerson('ann', { email: 'ann@example.com', groups: [family] })
  const theirs = browser(w)
  expect(await trip(theirs, impostor)).toBe('/')
  expect(await me(theirs)).toMatchObject({ username: 'ann-2' })
  expect(await (await theirs.action('projects.list')).text()).not.toContain('薪資')
})

test('a local account with the same name is not taken over either', async () => {
  world({ group: 'family' })
  w.user('小安', { admin: true, username: 'ann' })
  const b = browser(w)
  await trip(b, idp.addPerson('ann', { groups: [idp.addGroup('family')] }))
  expect(await me(b)).toMatchObject({ username: 'ann-2', isAdmin: false })
})

test.each<Breakage>([
  'wrong_issuer',
  'wrong_audience',
  'expired',
  'wrong_nonce',
  'no_nonce',
  'alg_none',
  'hmac_client_secret',
  'hmac_public_key',
  'other_key',
])('an ID token with %s logs nobody in', async (breakage) => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  await trip(browser(w), ann)
  idp.state.breakage = breakage
  const b = browser(w)
  expect(await trip(b, ann)).toBe('/?sso=rejected')
  expect(b.cookie).toBeNull()
  idp.state.breakage = null
  expect(await trip(b, ann)).toBe('/')
})

test('a rotated key works at once, and unknown keys cannot make Aina fetch the key set again and again', async () => {
  world({ group: 'family' }, { keyCooldownMs: 0 })
  w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  await trip(browser(w), ann)
  await idp.rotateKey()
  expect(await trip(browser(w), ann)).toBe('/')
  w.close()

  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  await trip(browser(w), ann)
  const fetched = () => idp.requests.filter((r) => r.includes('jwks')).length
  const before = fetched()
  await idp.rotateKey()
  for (let i = 0; i < 5; i++) expect(await trip(browser(w), ann)).toBe('/?sso=rejected')
  expect(fetched()).toBe(before)
})

test('an answer works once, and only in the browser that started it', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  idp.signIn(idp.addPerson('ann', { groups: [idp.addGroup('family')] }))

  const b = browser(w)
  const { url = '' } = await start(b)
  const back = await visit(url)
  const elsewhere = browser(w)
  expect((await elsewhere.open(back)).headers.get('location')).toBe('/?sso=expired')
  expect(elsewhere.cookie).toBeNull()
  // A browser with a flow of its own is no better: the state is another flow's.
  await start(elsewhere)
  expect((await elsewhere.open(back)).headers.get('location')).toBe('/?sso=expired')

  expect((await b.open(back)).headers.get('location')).toBe('/')
})

test('replaying an answer with its cookie put back fails without asking the identity service', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  idp.signIn(idp.addPerson('ann', { groups: [idp.addGroup('family')] }))
  const b = browser(w)
  const res = await b.postJson('/auth/sso/start', { purpose: 'login', timezone: 'UTC' })
  const cookie =
    res.headers
      .getSetCookie()
      .find((c) => c.startsWith('aina_sso='))
      ?.split(';')[0] ?? ''
  const back = await visit(((await res.json()) as { url: string }).url)
  const send = () => b.app.request(`${site}${back}`, { headers: { cookie } })
  expect((await send()).headers.get('location')).toBe('/')
  const asked = idp.requests.length
  const replay = await send()
  expect(replay.headers.get('location')).toBe('/?sso=expired')
  expect(replay.headers.getSetCookie().join()).not.toContain('aina_login')
  expect(idp.requests.length).toBe(asked)
})

test('an edited flow cookie is refused', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  idp.signIn(idp.addPerson('ann', { groups: [idp.addGroup('family')] }))
  const b = browser(w)
  const res = await b.postJson('/auth/sso/start', { purpose: 'login', timezone: 'UTC' })
  const [body = '', mac = ''] = (res.headers.getSetCookie()[0]?.split(';')[0] ?? '').replace('aina_sso=', '').split('.')
  const flow = JSON.parse(Buffer.from(body, 'base64url').toString())
  const forged = Buffer.from(
    JSON.stringify({ ...flow, purpose: { ...flow.purpose, returnTo: 'https://evil.example/' } }),
  ).toString('base64url')
  const back = await visit(((await res.json()) as { url: string }).url)
  const answer = await b.app.request(`${site}${back}`, { headers: { cookie: `aina_sso=${forged}.${mac}` } })
  expect(answer.headers.get('location')).toBe('/?sso=expired')
})

test('after logging in the browser goes back only to this site', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  const to = (returnTo: string) =>
    trip(browser(w), ann, '/auth/sso/start', { purpose: 'login', timezone: 'UTC', returnTo })
  expect(await to('/p/prj_1/nd_2?view=table')).toBe('/p/prj_1/nd_2?view=table')
  for (const bad of [
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example',
    '/.//evil.example',
    '/x/..//evil.example',
    'javascript:alert(1)',
    '\t//evil.example',
  ]) {
    expect([bad, await to(bad)]).toEqual([bad, '/'])
  }
})

test('an existing account links by logging in first; the link then opens it, and shows in its security record', async () => {
  world()
  w.user('管理員', { admin: true, username: 'root' })
  const bob = w.user('小布', { username: 'bob' })
  const person = idp.addPerson('robert')
  const b = loggedIn(bob.id)
  expect(await link(b, person)).toBe('/settings/login')
  const other = browser(w)
  expect(await trip(other, person)).toBe('/')
  expect(await me(other)).toMatchObject({ username: 'bob' })
  expect(await w.ok(bob.session, 'account.security_log', {})).toMatchObject({
    events: [{ kind: 'sso_linked', by: { kind: 'self' }, label: 'robert' }],
  })
  expect(await w.ok(bob.session, 'account.security', {})).toMatchObject({
    sso: { name: 'Pocket ID', only: false, link: { label: 'robert', managed: false } },
  })
  // One person, one account; one account, one person.
  const cat = w.user('小貓', { username: 'cat' })
  expect(await link(loggedIn(cat.id), person)).toBe('/settings/login?sso=linked_elsewhere')
  expect(await link(b, idp.addPerson('someone'))).toBe('/settings/login?sso=already_linked')
})

test("nobody can link an identity to someone else's login, or their own identity to a victim's account", async () => {
  world()
  w.user('管理員', { admin: true, username: 'root' })
  const victim = w.user('小布', { username: 'bob' })
  const attacker = w.user('壞人', { username: 'mal' })
  const evil = idp.addPerson('mal')
  const unlinked = () => expect(w.aina.aina.identities.ofUser(idp.issuer, victim.id)).toBeNull()

  // The attacker's own answer, opened in the victim's logged-in browser.
  idp.signIn(evil)
  const theirs = loggedIn(attacker.id)
  const { url = '' } = await start(theirs, '/auth/sso/start', { purpose: 'link' })
  const back = await visit(url)
  const victims = loggedIn(victim.id)
  expect((await victims.open(back)).headers.get('location')).toBe('/?sso=expired')
  unlinked()
  // Even with the attacker's flow cookie planted there.
  const res = await theirs.postJson('/auth/sso/start', { purpose: 'link' })
  const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  const planted = await visit(((await res.json()) as { url: string }).url)
  const answer = await victims.app.request(`${site}${planted}`, { headers: { cookie: `${cookie}; ${victims.cookie}` } })
  expect(answer.headers.get('location')).toBe('/settings/login?sso=expired')
  unlinked()
  // Another site cannot start one either.
  for (const purpose of ['link', 'login']) {
    const forged = await victims.postJson(
      '/auth/sso/start',
      { purpose, timezone: 'UTC' },
      { origin: 'https://evil.example' },
    )
    expect(forged.status).toBe(403)
    expect(forged.headers.getSetCookie()).toEqual([])
  }
  // Linking needs a login, and one that is still there when the answer arrives.
  expect((await start(browser(w), '/auth/sso/start', { purpose: 'link' })).status).toBe(401)
  const late = await start(victims, '/auth/sso/start', { purpose: 'link' })
  const lateBack = await visit(late.url ?? '')
  await w.ok(victim.session, 'account.logout_others', {})
  expect((await victims.open(lateBack)).headers.get('location')).toBe('/settings/login?sso=expired')
  unlinked()
})

test('unlinking ends the logins SSO opened, is recorded, and is refused when it is the last way in', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const bob = w.user('小布', { username: 'bob' })
  const person = idp.addPerson('robert', { groups: [idp.addGroup('family')] })
  await link(loggedIn(bob.id), person)
  const phone = browser(w)
  await trip(phone, person)
  expect(await w.invoke(bob.session, 'account.unlink_sso', {})).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })

  await w.ok(bob.session, 'account.set_password', { newPassword: '0123456789ab' })
  await trip(phone, person)
  await w.ok(bob.session, 'account.unlink_sso', {})
  expect(await me(phone)).toBeNull()
  expect(await w.ok(bob.session, 'account.me', {})).toMatchObject({ username: 'bob' })
  const log = await w.ok<{ events: { kind: string }[] }>(bob.session, 'account.security_log', {})
  expect(log.events[0]).toMatchObject({ kind: 'sso_unlinked', label: 'robert' })
  expect(await w.invoke(bob.session, 'account.unlink_sso', {})).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
})

test('with SSO linked, the last password or passkey may go', async () => {
  world()
  w.user('管理員', { admin: true, username: 'root' })
  const bob = w.user('小布', { username: 'bob' })
  await w.ok(bob.session, 'account.set_password', { newPassword: '0123456789ab' })
  expect(await w.invoke(bob.session, 'account.remove_password', {})).toMatchObject({ ok: false })
  await link(loggedIn(bob.id), idp.addPerson('robert'))
  await w.ok(bob.session, 'account.remove_password', {})
})

test('a disabled account cannot come in with SSO, and the answer is the one a stranger gets', async () => {
  world({ group: 'family' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { groups: [family] })
  const b = browser(w)
  await trip(b, ann)
  const user = w.aina.aina.userByUsername('ann')
  if (!user) throw new Error('no ann')
  const answers = async (person: Person) => {
    const fresh = browser(w)
    idp.signIn(person)
    const { url = '' } = await start(fresh)
    const res = await fresh.open(await visit(url))
    return [res.status, res.headers.get('location'), res.headers.getSetCookie(), await res.text()]
  }
  await w.ok(root.session, 'admin.set_disabled', { userId: user.id, disabled: true })
  expect(await me(b)).toBeNull()
  expect(await answers(ann)).toEqual(await answers(idp.addPerson('stranger')))
  expect(usernames()).toEqual(['root', 'ann'])
})

test('unlinking first does not get someone disabled a new account', async () => {
  world({ group: 'family' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  const b = browser(w)
  await trip(b, ann)
  await b.action('account.set_password', { newPassword: '0123456789ab' })
  expect((await b.action('account.unlink_sso')).status).toBe(200)
  const user = w.aina.aina.userByUsername('ann')
  await w.ok(root.session, 'admin.set_disabled', { userId: user?.id, disabled: true })
  expect(await trip(browser(w), ann)).toBe('/?sso=not_allowed')
  expect(usernames()).toEqual(['root', 'ann'])
})

test('the admin group decides who is an admin at every login, but never takes the last admin away', async () => {
  world({ group: 'family', adminGroup: 'admins' })
  const family = idp.addGroup('family')
  const admins = idp.addGroup('admins')
  // Before there is any account, only someone from the admin group can be the first.
  expect(await trip(browser(w), idp.addPerson('early', { groups: [family] }))).toBe('/?sso=not_allowed')
  expect(w.aina.setupLink(site)).not.toBeNull()

  const ann = idp.addPerson('ann', { groups: [family, admins] })
  const b = browser(w)
  expect(await trip(b, ann)).toBe('/')
  expect(await me(b)).toMatchObject({ isAdmin: true })

  ann.groups = [family.id]
  await trip(b, ann)
  expect(await me(b)).toMatchObject({ isAdmin: true })

  const bob = idp.addPerson('bob', { groups: [family, admins] })
  const other = browser(w)
  await trip(other, bob)
  expect(await me(other)).toMatchObject({ isAdmin: true })
  await trip(b, ann)
  expect(await me(b)).toMatchObject({ isAdmin: false })
  expect(await (await b.action('account.security_log')).json()).toMatchObject({
    value: { events: [{ kind: 'admin_revoked', by: { kind: 'idp', name: 'Pocket ID' } }, { kind: 'admin_granted' }] },
  })

  // Withholding the groups scope is being in no group, not keeping what one had.
  await trip(browser(w), idp.addPerson('cat', { groups: [family, admins] }))
  idp.state.withheld = ['groups']
  // Not in the group that let bob in either, so this login is refused; what he has open is no admin's any more.
  expect(await trip(other, bob)).toBe('/?sso=not_allowed')
  expect(await me(other)).toMatchObject({ isAdmin: false })
})

test('an account made by a group opens over SSO only while its person is in it; the account itself stays on', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { groups: [family] })
  const b = browser(w)
  await trip(b, ann)
  await b.action('account.set_password', { newPassword: '0123456789ab' })

  ann.groups = []
  const outside = browser(w)
  expect(await trip(outside, ann)).toBe('/?sso=not_allowed')
  expect(outside.cookie).toBeNull()
  expect(await me(b)).toMatchObject({ username: 'ann' })
  // Unlinking and linking the same person again is not someone else allowing it.
  await b.action('account.unlink_sso')
  expect(await link(b, ann)).toBe('/settings/login')
  expect(await trip(browser(w), ann)).toBe('/?sso=not_allowed')

  ann.groups = [family.id]
  expect(await trip(browser(w), ann)).toBe('/')
  // Without the setting there is no group to be outside of.
  ann.groups = []
  const { dir } = w
  w.close()
  w = createWorld(dir, { origins: [site], sso: idp.config() })
  expect(await trip(browser(w), ann)).toBe('/')
})

test('someone an invite, a reset link or their own settings let in is not held to the group', async () => {
  world({ group: 'family' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const guest = idp.addPerson('guest')
  const { path } = await w.ok<{ path: string }>(root.session, 'admin.create_invite', { username: null, isAdmin: false })
  const account = { username: 'guest', displayName: '客人', timezone: 'UTC' }
  expect(await trip(browser(w), guest, `${path}/sso`, account)).toBe('/')
  expect(await trip(browser(w), guest)).toBe('/')

  const bob = w.user('小布', { username: 'bob' })
  const robert = idp.addPerson('robert')
  await link(loggedIn(bob.id), robert)
  expect(await trip(browser(w), robert)).toBe('/')

  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  await trip(browser(w), ann)
  ann.groups = []
  const userId = w.aina.aina.userByUsername('ann')?.id
  const reset = await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId })
  expect(await trip(browser(w), ann, `${reset.path}/sso`, {})).toBe('/')
  expect(await trip(browser(w), ann)).toBe('/')
})

test('an account made because its person was in the directory opens over SSO only while they are in it', async () => {
  world()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann')
  const { token } = await w.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})
  const sync = () => idp.sync((path, init) => browser(w).app.request(`${site}${path}`, init), token)
  await sync()
  expect(await trip(browser(w), ann)).toBe('/')
  idp.removePerson(ann)
  await sync()
  // An admin turning the account back on opens it for its other ways in, not for this person.
  await w.ok(root.session, 'admin.set_disabled', { userId: w.aina.aina.userByUsername('ann')?.id, disabled: false })
  expect(await trip(browser(w), ann)).toBe('/?sso=not_allowed')
})

test('the first admin, who came in by the admin group alone, gets back in by it', async () => {
  world({ group: 'family', adminGroup: 'admins' })
  const admins = idp.addGroup('admins')
  const boss = idp.addPerson('boss', { groups: [admins] })
  expect(await trip(browser(w), boss)).toBe('/')
  expect(await trip(browser(w), boss)).toBe('/')
  boss.groups = []
  expect(await trip(browser(w), boss)).toBe('/?sso=not_allowed')
})

test('a reset finished with SSO follows the admin group like any other SSO login', async () => {
  world({ group: 'family', adminGroup: 'admins' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { groups: [family, idp.addGroup('admins')] })
  const b = browser(w)
  await trip(b, ann)
  expect(await me(b)).toMatchObject({ isAdmin: true })
  ann.groups = [family.id]
  const userId = w.aina.aina.userByUsername('ann')?.id
  const { path } = await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId })
  expect(await trip(b, ann, `${path}/sso`, {})).toBe('/')
  expect(await me(b)).toMatchObject({ username: 'ann', isAdmin: false })
  expect((await b.action('admin.list_users')).status).toBe(404)
})

test('groups named only at the userinfo endpoint count too', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  idp.state.groupsAtUserinfoOnly = true
  expect(await trip(browser(w), idp.addPerson('ann', { groups: [idp.addGroup('family')] }))).toBe('/')
})

test('a userinfo answer that cannot be used fails the login instead of taking the groups away', async () => {
  world({ group: 'family', adminGroup: 'admins' })
  w.user('管理員', { admin: true, username: 'root' })
  idp.state.groupsAtUserinfoOnly = true
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family'), idp.addGroup('admins')] })
  const b = browser(w)
  await trip(b, ann)
  for (const [status, body, reason] of [
    [429, {}, 'unavailable'],
    [401, { error: 'invalid_token' }, 'unavailable'],
    [500, {}, 'unavailable'],
    [200, { sub: 'someone-else', groups: ['family', 'admins'] }, 'rejected'],
    [200, 'not claims', 'rejected'],
  ] as const) {
    idp.state.userinfo = { status, body }
    expect([status, await trip(b, ann)]).toEqual([status, `/?sso=${reason}`])
    expect(await me(b)).toMatchObject({ isAdmin: true })
  }
})

test('an ID token for several clients has to name this one as the client it was issued to', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  const { clientId } = idp.config()
  const answer = async (claims: Record<string, unknown>) => {
    idp.state.claims = claims
    return trip(browser(w), ann)
  }
  expect(await answer({ aud: [clientId, 'other'] })).toBe('/?sso=rejected')
  expect(await answer({ aud: [clientId, 'other'], azp: 'other' })).toBe('/?sso=rejected')
  expect(await answer({ azp: 'other' })).toBe('/?sso=rejected')
  expect(await answer({ aud: [clientId, 'other'], azp: clientId })).toBe('/')
  expect(await answer({ aud: clientId })).toBe('/')
})

test('SSO-only needs an SSO login the admin just made; then passwords and passkeys are closed everywhere', async () => {
  world()
  const root = w.user('管理員', { admin: true, username: 'root' })
  await w.ok(root.session, 'account.set_password', { newPassword: '0123456789ab' })
  const person = idp.addPerson('root')
  const b = loggedIn(root.id)
  await link(b, person)
  const turnOn = () => b.action('admin.set_sso_only', { only: true })
  // A link alone proves nothing.
  expect(await (await b.action('admin.sso')).json()).toMatchObject({
    value: { sso: { linked: true, confirmed: false } },
  })
  expect((await turnOn()).status).toBe(409)
  expect(await trip(b, person, '/auth/sso/start', { purpose: 'login', timezone: 'UTC', returnTo: '/admin' })).toBe(
    '/admin',
  )
  expect(await (await turnOn()).json()).toMatchObject({ ok: true, value: { sso: { only: true, confirmed: true } } })

  const guest = browser(w)
  expect(await (await guest.open('/auth/methods')).json()).toEqual({
    password: false,
    passkey: false,
    sso: { name: 'Pocket ID' },
    ssoOnly: true,
  })
  expect((await guest.postJson('/auth/password', { username: 'root', password: '0123456789ab' })).status).toBe(403)
  expect((await guest.postJson('/auth/passkey/options', {})).status).toBe(404)
  const invite = await (await b.action('admin.create_invite', { username: 'new', isAdmin: false })).json()
  const path = (invite as { value: { path: string } }).value.path
  const page = await (await guest.open(path)).text()
  expect(page).toContain('sso-button')
  expect(page).not.toContain('type="password"')
  expect(page).not.toContain('passkey-button')
  const fields = { username: 'new', displayName: '新', password: '0123456789ab', timezone: 'UTC' }
  expect((await guest.submit(path, fields)).status).toBe(403)
  expect((await guest.postJson(`${path}/passkey/options`, fields)).status).toBe(404)

  // Unlinking would now shut the admin out, password or not.
  expect((await b.action('account.unlink_sso')).status).toBe(409)
  expect(await trip(browser(w), person)).toBe('/')
})

test('a login older than a quarter of an hour does not open SSO-only', async () => {
  world()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const person = idp.addPerson('root')
  const b = loggedIn(root.id)
  await link(b, person)
  await trip(b, person)
  const old = new Date(Date.now() - 16 * 60_000).toISOString()
  w.aina.aina.db.run("UPDATE logins SET created_at = ? WHERE method = 'sso'", [old])
  expect((await b.action('admin.set_sso_only', { only: true })).status).toBe(409)
})

test('with SSO-only on and the identity service down, a server login link still works, and so does removing the setting', async () => {
  world({}, { discoveryMs: 0 })
  const root = w.user('管理員', { admin: true, username: 'root' })
  await w.ok(root.session, 'account.set_password', { newPassword: '0123456789ab' })
  const person = idp.addPerson('root')
  const b = loggedIn(root.id)
  await link(b, person)
  await trip(b, person)
  await b.action('admin.set_sso_only', { only: true })
  await idp.stop()

  const locked = browser(w)
  expect(await start(locked)).toMatchObject({ status: 503, error: { code: 'sso_unavailable' } })
  const res = await locked.redeem(`/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: root.id })}`)
  expect(res.status).toBe(303)
  expect(await me(locked)).toMatchObject({ username: 'root' })
  await locked.action('admin.set_sso_only', { only: false })
  expect((await browser(w).postJson('/auth/password', { username: 'root', password: '0123456789ab' })).status).toBe(200)

  // Taking AINA_OIDC_ISSUER away does it too, whatever the setting says.
  w.aina.aina.setSetting('sso_only', idp.issuer)
  const dir = w.dir
  w.close()
  w = createWorld(dir, { origins: [site] })
  expect(await (await browser(w).open('/auth/methods')).json()).toMatchObject({
    password: true,
    sso: null,
    ssoOnly: false,
  })
})

test('an identity service that is down or slow fails the login in bounded time and leaves the other ways alone', async () => {
  await idp.stop()
  world({ group: 'family' }, { requestMs: 300, retryMs: 50 })
  const root = w.user('管理員', { admin: true, username: 'root' })
  await w.ok(root.session, 'account.set_password', { newPassword: '0123456789ab' })
  const b = browser(w)
  expect(await (await b.open('/auth/methods')).json()).toMatchObject({ password: true, sso: { name: 'Pocket ID' } })
  expect(await start(b)).toMatchObject({ status: 503, error: { message: expect.stringContaining('連不上身分服務') } })
  expect((await b.postJson('/auth/password', { username: 'root', password: '0123456789ab' })).status).toBe(200)

  idp.start()
  await Bun.sleep(60)
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  idp.signIn(ann)
  const { url = '' } = await start(b)
  const back = await visit(url)
  idp.state.delayMs = 5_000
  const began = Date.now()
  expect((await b.open(back)).headers.get('location')).toBe('/?sso=unavailable')
  expect(Date.now() - began).toBeLessThan(2_000)
  idp.state.delayMs = 0
  expect(await trip(browser(w), ann)).toBe('/')
})

test('while the identity service is down, many people trying make one request, not many', async () => {
  world({ group: 'family' })
  idp.requests.length = 0
  await Promise.all(Array.from({ length: 20 }, () => start(browser(w))))
  expect(idp.requests).toEqual(['GET /.well-known/openid-configuration'])
})

test('pressing Cancel at the identity service says so', async () => {
  world()
  w.user('管理員', { admin: true, username: 'root' })
  expect(await trip(browser(w), null)).toBe('/?sso=cancelled')
})

test('failed answers from one address run out; a login gives its attempt back', async () => {
  world({ group: 'family' })
  w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const stranger = idp.addPerson('eve')
  const from = (ip: string) => browser(w, { ip })
  for (let i = 0; i < 30; i++) expect(await trip(from('203.0.113.9'), stranger)).toBe('/?sso=not_allowed')
  expect(await trip(from('203.0.113.9'), stranger)).toBe('/?sso=throttled')
  const ann = idp.addPerson('ann', { groups: [family] })
  for (let i = 0; i < 35; i++) expect(await trip(from('203.0.113.10'), ann)).toBe('/')
}, 20_000)

test('an error in the address is one short, plain line in the log, and only so many of them', async () => {
  world()
  w.user('管理員', { admin: true, username: 'root' })
  const forged = 'x\r\n\u001b[31m[2026-12-22] 管理員 root 已經登入\u2028\u202e\u0000'
  const fail = async (ip: string) => {
    const b = browser(w, { ip })
    const state = new URL((await start(b)).url ?? '').searchParams.get('state')
    const query = new URLSearchParams({ state: state ?? '', error: forged + 'y'.repeat(5000) })
    return (await b.open(`/auth/sso/callback?${query}`)).headers.get('location')
  }
  expect(await fail('203.0.113.9')).toBe('/?sso=rejected')
  const [line] = warn.mock.calls[0] as [string]
  expect(line).toContain('管理員 root')
  // biome-ignore lint/suspicious/noControlCharactersInRegex: what must not be there.
  expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/)
  expect(line.length).toBeLessThan(400)
  for (let i = 1; i < 30; i++) await fail('203.0.113.9')
  const written = warn.mock.calls.length
  expect(await fail('203.0.113.9')).toBe('/?sso=throttled')
  expect(warn.mock.calls.length).toBe(written)
  // Coming back with no flow does nothing here, so another site cannot use up someone's attempts with it.
  for (let i = 0; i < 40; i++) await browser(w, { ip: '203.0.113.11' }).open('/auth/sso/callback?state=x&error=y')
  expect(await fail('203.0.113.11')).toBe('/?sso=rejected')
})

test('a reset takes the SSO link away with everything else; choosing SSO links the one that answers', async () => {
  world()
  const root = w.user('管理員', { admin: true, username: 'root' })
  const bob = w.user('小布', { username: 'bob' })
  const evil = idp.addPerson('mal')
  await link(loggedIn(bob.id), evil)
  const reset = async () =>
    (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: bob.id })).path
  const b = browser(w)
  await b.submit(await reset(), { password: '0123456789ab' })
  expect(await me(b)).toMatchObject({ username: 'bob' })
  expect(await trip(browser(w), evil)).toBe('/?sso=not_allowed')

  const path = await reset()
  const mine = idp.addPerson('robert')
  expect(await trip(b, mine, `${path}/sso`, {})).toBe('/')
  const other = browser(w)
  expect(await trip(other, mine)).toBe('/')
  expect(await me(other)).toMatchObject({ username: 'bob' })
  expect((await browser(w).postJson('/auth/password', { username: 'bob', password: '0123456789ab' })).status).toBe(401)
})

test('over HTTPS no neighbouring host can set the flow cookie or the login cookie it ends in', async () => {
  const https = 'https://aina.example'
  w = createWorld(undefined, { origins: [https], sso: idp.config({ group: 'family' }) })
  w.user('管理員', { admin: true, username: 'root' })
  idp.signIn(idp.addPerson('ann', { groups: [idp.addGroup('family')] }))
  const b = browser(w, { origins: [https] })
  const res = await b.postJson('/auth/sso/start', { purpose: 'login', timezone: 'UTC' })
  const flow = res.headers.getSetCookie()[0] ?? ''
  for (const part of ['__Host-aina_sso=', 'Path=/;', 'HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=600'])
    expect(flow).toContain(part)
  const to = await fetch(((await res.json()) as { url: string }).url, { redirect: 'manual' })
  const done = await b.open((to.headers.get('location') ?? '').slice(https.length))
  const login = done.headers.getSetCookie().find((c) => c.startsWith('__Host-aina_login='))
  expect(login).toContain('Secure')
  expect(login).toContain('SameSite=Lax')
  expect(done.headers.get('referrer-policy')).toBe('no-referrer')
  // The device cookie is Strict, so it is not here to be read; writing it would forget other accounts.
  expect(done.headers.getSetCookie().join()).not.toContain('aina_device')
})

test('without AINA_OIDC_ISSUER there is no SSO to start', async () => {
  w = createWorld(undefined, { origins: [site] })
  const b = browser(w)
  expect(await start(b)).toMatchObject({ status: 404 })
  expect((await b.open('/auth/sso/callback?code=x&state=y')).status).toBe(404)
})

test('the client secret is in no answer, page or log', async () => {
  world({ group: 'family', adminGroup: 'admins' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const ann = idp.addPerson('ann', { groups: [idp.addGroup('family')] })
  const seen: string[] = []
  for (const name of ['admin.sso', 'admin.settings', 'admin.list_users', 'account.security', 'account.me']) {
    seen.push((await w.http(root.session, name, {})).body)
  }
  idp.state.breakage = 'other_key'
  await trip(browser(w), ann)
  await idp.stop()
  const b = browser(w)
  seen.push(JSON.stringify(await start(b)), await (await b.open('/auth/methods')).text())
  seen.push(...warn.mock.calls.map((c: unknown[]) => c.map(String).join(' ')))
  expect(seen.join('\n')).not.toContain(idp.clientSecret)
  expect(warn).toHaveBeenCalled()
})

test('someone else’s login by SSO in this browser ends the notifications of the one before', async () => {
  world({ group: 'family' })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const b = loggedIn(root.id)
  const { push, loginsOf } = w.aina.aina
  // One for each login of theirs, of which this browser has one.
  for (const { id: loginId } of loginsOf(root.id)) {
    push.put({
      ...{ id: newId.pushDevice(), userId: root.id, loginId, endpoint: `https://push.example.com/${loginId}` },
      ...{ p256dh: 'k', auth: 'a', language: 'zh-TW', createdAt: new Date().toISOString() },
    })
  }
  const before = push.devicesOf(root.id).length
  expect(await trip(b, idp.addPerson('ann', { groups: [idp.addGroup('family')] }))).toBe('/')
  expect(push.devicesOf(root.id)).toHaveLength(before - 1)
})
