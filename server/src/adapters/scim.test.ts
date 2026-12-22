import { afterEach, beforeEach, expect, test } from 'bun:test'
import { issueLink } from '../auth/logins'
import { type Browser, browser, site } from '../testing/browser'
import { type Idp, type Person, startIdp } from '../testing/idp'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

let idp: Idp
let w: World
let root: TestUser
let token: string
beforeEach(async () => {
  idp = await startIdp()
  w = createWorld(undefined, { origins: [site], sso: idp.config() })
  root = w.user('管理員', { admin: true, username: 'root' })
  token = (await w.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})).token
})
afterEach(async () => {
  w.close()
  await idp.stop()
  cleanupTempDirs()
})

const send = (path: string, init: RequestInit = {}) => browser(w).app.request(`${site}${path}`, init)
const scim = async (method: string, path: string, body?: unknown, bearer = token) => {
  const res = await send(`/scim/v2${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/scim+json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  const text = await res.text()
  // biome-ignore lint/suspicious/noExplicitAny: the wire's own shape, asserted field by field.
  return { status: res.status, body: text ? (JSON.parse(text) as any) : null, type: res.headers.get('content-type') }
}
const sync = (allowed?: Parameters<Idp['sync']>[2]) => idp.sync(send, token, allowed ?? null)
/** Logs in through the identity service; false when Aina refused. */
const login = async (b: Browser, person: Person): Promise<boolean> => {
  idp.signIn(person)
  const res = await b.postJson('/auth/sso/start', { purpose: 'login', timezone: 'Asia/Taipei' })
  const to = await fetch(((await res.json()) as { url: string }).url, { redirect: 'manual' })
  return (await b.open((to.headers.get('location') ?? '').slice(site.length))).headers.get('location') === '/'
}
const accountOf = (person: Person) => {
  const id = w.aina.aina.identities.bySubject(idp.issuer, person.id)?.userId
  const user = id ? w.aina.aina.user(id) : null
  if (!user) throw new Error(`${person.username} has no account`)
  return user
}
/** Links the person to an account that is already logged in, as the settings page does. */
const linkTo = async (user: TestUser, person: Person) => {
  const b = browser(w)
  b.cookie = `aina_login=${w.login(user.id)}`
  idp.signIn(person)
  const { url } = (await (await b.postJson('/auth/sso/start', { purpose: 'link' })).json()) as { url: string }
  const to = await fetch(url, { redirect: 'manual' })
  const back = await b.open((to.headers.get('location') ?? '').slice(site.length))
  expect(back.headers.get('location')).toBe('/settings/login')
}
/** An agent of theirs, over the real HTTP API, with its own token. */
const agentOf = (person: Person) => {
  const user = accountOf(person)
  const agentToken = w.agentToken({ id: w.aina.aina.createAgent({ owner: user.id, name: 'Rakazo' }), owner: user.id })
  return async () =>
    (
      await send('/api/actions/projects.list', {
        method: 'POST',
        headers: { authorization: `Bearer ${agentToken}`, 'content-type': 'application/json' },
        body: '{}',
      })
    ).status
}

test('removing someone at the identity service ends their login and their agent on the next request after the sync', async () => {
  const ann = idp.addPerson('ann')
  await sync()
  const b = browser(w)
  expect(await login(b, ann)).toBe(true)
  const agent = agentOf(ann)
  expect([await agent(), (await b.action('account.me')).status]).toEqual([200, 200])

  idp.removePerson(ann)
  expect(await sync()).toContainEqual({ request: 'DELETE /Users/:id', status: 204 })
  expect([await agent(), (await b.action('account.me')).status]).toEqual([401, 401])
  expect(await login(browser(w), ann)).toBe(false)
  expect(await w.ok(root.session, 'admin.list_users', {})).toMatchObject({
    users: [
      { username: 'root', disabled: false },
      { username: 'ann', disabled: true, disabledBy: 'idp' },
    ],
  })
})

test('disabling and enabling at the identity service turns the same account off and on, agents included', async () => {
  const ann = idp.addPerson('ann')
  await sync()
  await login(browser(w), ann)
  const agent = agentOf(ann)
  ann.disabled = true
  await sync()
  expect(await agent()).toBe(401)
  ann.disabled = false
  await sync()
  expect(await agent()).toBe(200)
  const b = browser(w)
  await login(b, ann)
  const log = await (await b.action('account.security_log')).json()
  expect(log).toMatchObject({
    value: {
      events: [
        { kind: 'enabled', by: { kind: 'idp', name: 'Pocket ID' } },
        { kind: 'disabled', by: { kind: 'idp' } },
      ],
    },
  })
})

test('leaving the allowed group removes someone, and coming back gives them the account they had', async () => {
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { groups: [family] })
  await sync([family])
  await login(browser(w), ann)
  const before = accountOf(ann)
  ann.groups = []
  await sync([family])
  expect(accountOf(ann).disabled).toBe(true)
  ann.groups = [family.id]
  await sync([family])
  expect(accountOf(ann)).toMatchObject({ id: before.id, disabled: false })
})

test('someone in the directory may log in for the first time without an invite; the sub is what matches', async () => {
  const ann = idp.addPerson('ann', { displayName: '小安' })
  expect(await login(browser(w), ann)).toBe(false)
  await sync()
  // The directory is not a list of accounts: nobody has one before logging in.
  expect(w.aina.aina.users()).toHaveLength(1)
  // The same name and email under another sub is someone else.
  expect(await login(browser(w), idp.addPerson('ann', { email: ann.email }))).toBe(false)
  expect(await login(browser(w), ann)).toBe(true)
  expect(accountOf(ann).username).toBe('ann')
})

test('an account linked by hand is under the directory too, and unlinking does not take it out', async () => {
  const bob = w.user('小布', { username: 'bob' })
  const person = idp.addPerson('robert')
  await sync()
  await linkTo(bob, person)
  expect(await w.ok(bob.session, 'account.security', {})).toMatchObject({ sso: { link: { managed: true } } })
  await w.ok(bob.session, 'account.set_password', { newPassword: '0123456789ab' })
  await w.ok(bob.session, 'account.unlink_sso', {})

  idp.removePerson(person)
  await sync()
  expect(w.aina.aina.user(bob.id)?.disabled).toBe(true)
})

test("linking someone else's identity instead is no way out either, and only the one who left can bring it back", async () => {
  const bob = w.user('小布', { username: 'bob' })
  const robert = idp.addPerson('robert')
  const friend = idp.addPerson('friend')
  await sync()
  await linkTo(bob, robert)
  await w.ok(bob.session, 'account.set_password', { newPassword: '0123456789ab' })
  await w.ok(bob.session, 'account.unlink_sso', {})
  await linkTo(bob, friend)
  const disabled = () => w.aina.aina.user(bob.id)?.disabled

  idp.removePerson(robert)
  await sync()
  expect(disabled()).toBe(true)
  friend.displayName = '朋友'
  await sync()
  friend.disabled = true
  await sync()
  friend.disabled = false
  await sync()
  expect(disabled()).toBe(true)
  await scim('POST', '/Users', { externalId: robert.id, userName: 'robert' })
  expect(disabled()).toBe(false)
})

test('after a reset, the identity that was linked before can no longer have the account disabled', async () => {
  const bob = w.user('小布', { username: 'bob' })
  const mal = idp.addPerson('mal')
  await sync()
  await linkTo(bob, mal)
  const { path } = await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId: bob.id })
  const b = browser(w)
  await b.submit(path, { password: 'brand new pass 77' })
  idp.removePerson(mal)
  await sync()
  expect((await b.action('account.me')).status).toBe(200)
  expect(w.aina.aina.user(bob.id)?.disabled).toBe(false)
})

test('the last enabled admin is shown as refused when the very first sync wants them off', async () => {
  const boss = idp.addPerson('boss', { displayName: '老闆', disabled: true })
  await linkTo(root, boss)
  expect((await sync()).filter((r) => r.status >= 400)).toEqual([{ request: 'POST /Users', status: 409 }])
  expect(await w.ok(root.session, 'admin.sso', {})).toMatchObject({ sso: { scim: { refused: ['老闆'], people: 1 } } })
  const other = w.user('另一位', { admin: true })
  await sync()
  expect(w.aina.aina.user(root.id)?.disabled).toBe(true)
  expect(await w.ok(other.session, 'admin.sso', {})).toMatchObject({ sso: { scim: { refused: [] } } })
})

test('the last enabled admin stays enabled: the sync is told why, the admin page shows it, and it goes through once there is another', async () => {
  const boss = idp.addPerson('boss', { displayName: '老闆' })
  await sync()
  await login(browser(w), boss)
  const { id } = accountOf(boss)
  await w.ok(root.session, 'admin.set_admin', { userId: id, isAdmin: true })
  w.aina.aina.disableUser(root.id)
  const bossSession = w.humanSession(id)

  boss.disabled = true
  expect((await sync()).filter((r) => r.status >= 400)).toEqual([{ request: 'PUT /Users/:id', status: 409 }])
  idp.removePerson(boss)
  expect(await sync()).toContainEqual({ request: 'DELETE /Users/:id', status: 409 })
  expect(accountOf(boss)).toMatchObject({ disabled: false, isAdmin: true })
  expect(await w.ok(bossSession, 'admin.sso', {})).toMatchObject({ sso: { scim: { refused: ['老闆'] } } })
  const kept = w.aina.aina.directory.personBySubject(idp.issuer, boss.id)
  expect((await scim('DELETE', `/Users/${kept?.id}`)).body.detail).toContain('最後一位')

  await w.ok(bossSession, 'admin.set_disabled', { userId: root.id, disabled: false })
  await sync()
  expect(accountOf(boss).disabled).toBe(true)
})

test('an account an admin disabled is not enabled by the identity service', async () => {
  const ann = idp.addPerson('ann')
  await sync()
  await login(browser(w), ann)
  await w.ok(root.session, 'admin.set_disabled', { userId: accountOf(ann).id, disabled: true })
  ann.displayName = '小安'
  await sync()
  idp.removePerson(ann)
  await sync()
  expect((await scim('POST', '/Users', { externalId: ann.id, userName: 'ann', active: true })).status).toBe(201)
  expect(accountOf(ann)).toMatchObject({ disabled: true, disabledBy: 'admin' })
})

test('a second sync with no change writes nothing: everything reads back as it was sent', async () => {
  const family = idp.addGroup('family', '家人')
  idp.addPerson('ann', { firstName: '安', lastName: '李', displayName: '小安', groups: [family] })
  idp.addPerson('bob', { firstName: '', lastName: '', displayName: '', email: null, groups: [family] })
  idp.addPerson('off', { disabled: true })
  expect((await sync()).map((r) => `${r.status} ${r.request}`)).toEqual([
    '200 GET /Users',
    '200 GET /Groups',
    '201 POST /Users',
    '201 POST /Users',
    '201 POST /Users',
    '201 POST /Groups',
  ])
  expect((await sync()).map((r) => r.request)).toEqual(['GET /Users', 'GET /Groups'])
})

test('accounts the identity service never sent are not in its list, so a sync cannot remove them', async () => {
  w.user('小布', { username: 'local' })
  expect((await scim('GET', '/Users')).body).toMatchObject({ totalResults: 0, Resources: [] })
  await sync()
  expect(w.aina.aina.users().every((u) => !u.disabled)).toBe(true)
})

test('only the SCIM token opens /scim, and it opens nothing else', async () => {
  const agentToken = w.agentToken(w.agent(root, 'Rakazo'))
  const cookie = `aina_login=${w.login(root.id)}`
  for (const path of ['/Users', '/Groups', '/ServiceProviderConfig', '/nope']) {
    expect([path, (await scim('GET', path, undefined, agentToken)).status]).toEqual([path, 401])
    expect((await scim('GET', path, undefined, 'aina_scim_wrong')).status).toBe(401)
    expect((await send(`/scim/v2${path}`, { headers: { cookie } })).status).toBe(401)
  }
  expect((await send('/scim/v2/Users', { method: 'POST', headers: { cookie, origin: site }, body: '{}' })).status).toBe(
    401,
  )

  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  for (const path of [
    '/api/actions/account.me',
    '/api/actions/admin.list_users',
    '/api/actions/projects.list',
    '/mcp',
    '/auth/sso/start',
  ]) {
    const status = (await send(path, { method: 'POST', headers, body: '{"purpose":"link"}' })).status
    expect([path, status]).toEqual([path, 401])
  }
})

test('the token is shown once and stored only as a hash; a new one or revoking ends the old one at once', async () => {
  expect(JSON.stringify(await w.ok(root.session, 'admin.sso', {}))).not.toContain(token)
  expect(JSON.stringify(w.aina.aina.db.all('SELECT * FROM scim_tokens'))).not.toContain(token)
  const next = (await w.ok<{ token: string; endpoint: string }>(root.session, 'admin.issue_scim_token', {})).token
  expect((await scim('GET', '/Users')).status).toBe(401)
  expect((await scim('GET', '/Users', undefined, next)).status).toBe(200)
  await w.ok(root.session, 'admin.revoke_scim_token', {})
  expect((await scim('GET', '/Users', undefined, next)).status).toBe(401)
  expect(await w.ok(root.session, 'admin.sso', {})).toMatchObject({ sso: { scim: { token: null } } })
})

/** An admin with a password who logged in with SSO once and made the current SCIM token. */
const tokenMaker = async (name: string) => {
  const person = idp.addPerson(name)
  await sync()
  const b = browser(w)
  await login(b, person)
  await b.action('account.set_password', { newPassword: '0123456789ab' })
  await w.ok(root.session, 'admin.set_admin', { userId: accountOf(person).id, isAdmin: true })
  token = ((await (await b.action('admin.issue_scim_token')).json()) as { value: { token: string } }).value.token
  return person
}
const byPassword = async (username: string) =>
  (await browser(w).postJson('/auth/password', { username, password: '0123456789ab' })).status

test('an admin who left cannot use the token they kept to come back, or to let anyone in; it still turns people off', async () => {
  const eve = await tokenMaker('eve')
  const ann = idp.addPerson('ann')
  await sync()
  await login(browser(w), ann)
  idp.removePerson(eve)
  await sync()
  expect(accountOf(eve).disabled).toBe(true)

  // Eve, with the token she saw.
  expect((await scim('POST', '/Users', { externalId: eve.id, userName: 'eve', active: true })).status).toBe(403)
  const off = await scim('POST', '/Users', { externalId: eve.id, userName: 'eve', active: false })
  expect(off.status).toBe(201)
  expect(
    (await scim('PUT', `/Users/${off.body.id}`, { externalId: eve.id, userName: 'eve', active: true })).status,
  ).toBe(403)
  const Operations = [{ op: 'replace', path: 'active', value: true }]
  expect((await scim('PATCH', `/Users/${off.body.id}`, { Operations })).status).toBe(403)
  expect(await byPassword('eve')).toBe(401)
  const friend = idp.addPerson('friend')
  expect((await scim('POST', '/Users', { externalId: friend.id, userName: 'friend' })).body.detail).toContain(
    '重新產生',
  )
  expect(await login(browser(w), friend)).toBe(false)

  expect(await w.ok(root.session, 'admin.sso', {})).toMatchObject({
    sso: { scim: { token: { createdBy: 'eve', limited: true } } },
  })
  // The service itself can still report departures with it.
  idp.removePerson(ann)
  await sync()
  expect(accountOf(ann).disabled).toBe(true)

  token = (await w.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})).token
  expect(await w.ok(root.session, 'admin.sso', {})).toMatchObject({ sso: { scim: { token: { limited: false } } } })
  await sync()
  expect(await login(browser(w), friend)).toBe(true)
})

test('a request that was still arriving when the admin was disabled is held to the same limit', async () => {
  const eve = await tokenMaker('eve')
  let finish = () => {}
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      finish = () => {
        c.enqueue(new TextEncoder().encode(JSON.stringify({ externalId: eve.id, userName: 'eve', active: true })))
        c.close()
      }
    },
  })
  const slow = send('/scim/v2/Users', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body })
  idp.removePerson(eve)
  await sync()
  finish()
  expect((await slow).status).toBe(403)
  expect(await byPassword('eve')).toBe(401)
})

test('an admin the identity service disabled comes back without the admin right', async () => {
  const eve = await tokenMaker('eve')
  token = (await w.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})).token
  eve.disabled = true
  await sync()
  eve.disabled = false
  await sync()
  expect(accountOf(eve)).toMatchObject({ disabled: false, isAdmin: false })
  const b = browser(w)
  await login(b, eve)
  expect((await b.action('admin.list_users')).status).toBe(404)
  expect(await (await b.action('account.security_log')).json()).toMatchObject({
    value: {
      events: [{ kind: 'enabled' }, { kind: 'admin_revoked', by: { kind: 'idp' } }, { kind: 'disabled' }, {}, {}],
    },
  })
})

test('an admin can take over a disabling, and then the identity service no longer lifts it', async () => {
  const ann = idp.addPerson('ann')
  await sync()
  await login(browser(w), ann)
  ann.disabled = true
  await sync()
  const { id } = accountOf(ann)
  await w.ok(root.session, 'admin.set_disabled', { userId: id, disabled: true })
  ann.disabled = false
  await sync()
  expect(accountOf(ann)).toMatchObject({ disabled: true, disabledBy: 'admin' })
  await w.ok(root.session, 'admin.set_disabled', { userId: id, disabled: false })
  const b = browser(w)
  expect(await login(b, ann)).toBe(true)
  expect(await (await b.action('account.security_log')).json()).toMatchObject({
    value: {
      events: [
        { kind: 'enabled' },
        { kind: 'disabled', by: { kind: 'admin' } },
        { kind: 'disabled', by: { kind: 'idp' } },
      ],
    },
  })
})

test('being turned off ends the links that open the account, for good', async () => {
  const ann = idp.addPerson('ann')
  await sync()
  await login(browser(w), ann)
  const userId = accountOf(ann).id
  const reset = (await w.ok<{ path: string }>(root.session, 'admin.create_reset_link', { userId })).path
  const once = `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId })}`
  const open = async () => [(await browser(w).open(reset)).status, (await browser(w).open(once)).status]
  expect(await open()).toEqual([200, 200])
  ann.disabled = true
  await sync()
  ann.disabled = false
  await sync()
  expect(accountOf(ann).disabled).toBe(false)
  expect(await open()).toEqual([404, 404])
  expect(await w.ok(root.session, 'admin.list_users', {})).toMatchObject({ resetLinks: [] })
})

test('the token is good only for the identity service it was made for', async () => {
  const { dir } = w
  w.close()
  w = createWorld(dir, { origins: [site], sso: idp.config({ issuer: 'https://new.example' }) })
  expect((await scim('POST', '/Users', { externalId: '1', userName: 'a' })).status).toBe(401)
  expect(await w.ok(w.humanSession(root.id), 'admin.sso', {})).toMatchObject({
    sso: { scim: { token: null, people: 0 } },
  })
})

test('users can be found by userName and externalId, and lists come in pages', async () => {
  for (const n of ['ann', 'bob', 'cat']) await scim('POST', '/Users', { externalId: `sub-${n}`, userName: n })
  const find = async (filter: string) => scim('GET', `/Users?filter=${encodeURIComponent(filter)}`)
  expect((await find('userName eq "BOB"')).body).toMatchObject({
    totalResults: 1,
    Resources: [{ externalId: 'sub-bob' }],
  })
  expect((await find('externalId eq "sub-cat"')).body).toMatchObject({
    totalResults: 1,
    Resources: [{ userName: 'cat' }],
  })
  expect((await find('externalId eq "SUB-CAT"')).body).toMatchObject({ totalResults: 0, Resources: [] })
  for (const bad of [
    'userName co "a"',
    'password eq "x"',
    'userName eq bob',
    'userName eq "a" or userName eq "b"',
    'userName eq "\\x"',
  ]) {
    expect([bad, await find(bad)]).toEqual([bad, expect.objectContaining({ status: 400 })])
  }
  expect((await scim('GET', '/Users?startIndex=2&count=1')).body).toMatchObject({
    totalResults: 3,
    startIndex: 2,
    itemsPerPage: 1,
    Resources: [{ userName: 'bob' }],
  })
  expect((await scim('GET', '/Users?startIndex=9')).body).toMatchObject({ totalResults: 3, Resources: [] })
  expect((await scim('GET', '/Users?count=x')).status).toBe(400)
})

test('PATCH turns people off in each of the ways clients write it, and changes nothing it does not name', async () => {
  const ann = idp.addPerson('ann')
  const made = await scim('POST', '/Users', {
    externalId: ann.id,
    userName: 'ann',
    name: { givenName: '安' },
    displayName: '小安',
  })
  expect(made).toMatchObject({ status: 201, type: 'application/scim+json; charset=utf-8', body: { active: true } })
  await login(browser(w), ann)
  const path = `/Users/${made.body.id}`
  const patch = (...Operations: unknown[]) =>
    scim('PATCH', path, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations })
  for (const off of [
    { op: 'replace', path: 'active', value: false },
    { op: 'Replace', path: 'active', value: 'False' },
    { op: 'replace', value: { active: false } },
    { op: 'replace', path: 'urn:ietf:params:scim:schemas:core:2.0:User:active', value: false },
  ]) {
    expect((await patch(off)).body).toMatchObject({
      active: false,
      userName: 'ann',
      displayName: '小安',
      name: { givenName: '安' },
    })
    expect(accountOf(ann).disabled).toBe(true)
    await patch({ op: 'replace', path: 'active', value: true })
    expect(accountOf(ann).disabled).toBe(false)
  }
  expect(
    (await patch({ op: 'replace', path: 'name.familyName', value: '李' }, { op: 'remove', path: 'displayName' })).body
      .name,
  ).toEqual({
    givenName: '安',
    familyName: '李',
  })
  for (const bad of [
    { op: 'remove', path: 'userName' },
    { op: 'replace', path: 'externalId', value: 'someone-else' },
    { op: 'replace', path: 'active.value', value: false },
    { op: 'move', path: 'active' },
    { op: 'replace', path: 'active', value: 'maybe' },
  ]) {
    expect([bad, (await patch(bad)).status]).toEqual([bad, 400])
  }
  expect((await scim('GET', path)).body).toMatchObject({ active: true, externalId: ann.id })
  expect((await scim('GET', path)).body.displayName).toBeUndefined()
  // A replacement that does not say leaves someone turned off turned off.
  await patch({ op: 'replace', path: 'active', value: false })
  expect((await scim('PUT', path, { externalId: ann.id, userName: 'ann2' })).body).toMatchObject({
    active: false,
    userName: 'ann2',
  })
})

test('a PATCH that also names attributes Aina does not keep still turns the person off', async () => {
  const ann = idp.addPerson('ann')
  const emails = [{ value: 'ann@example.com', type: 'work', primary: true }]
  const made = await scim('POST', '/Users', { externalId: ann.id, userName: 'ann', emails })
  await login(browser(w), ann)
  const path = `/Users/${made.body.id}`
  const off = { op: 'Replace', path: 'active', value: 'False' }
  for (const Operations of [
    [off, { op: 'Replace', path: 'emails[type eq "work"].value', value: 'x@y.z' }],
    [{ op: 'replace', path: 'title', value: '工程師' }, off],
    [{ op: 'add', path: 'name.honorificPrefix', value: 'Dr.' }, off],
    [{ op: 'replace', path: '__proto__', value: { active: true } }, off],
    [off, { op: 'add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'R&D' }],
    [{ op: 'replace', value: { id: made.body.id, active: false, schemas: ['x'], roles: [] } }],
  ]) {
    expect([Operations, await scim('PATCH', path, { Operations })]).toEqual([
      Operations,
      expect.objectContaining({
        status: 200,
        body: expect.objectContaining({ active: false, userName: 'ann', emails }),
      }),
    ])
    expect(accountOf(ann).disabled).toBe(true)
    await scim('PATCH', path, { Operations: [{ op: 'replace', path: 'active', value: true }] })
    expect(accountOf(ann).disabled).toBe(false)
  }
})

test('groups keep their members; a member who leaves the directory leaves them', async () => {
  const id = async (n: string) =>
    (await scim('POST', '/Users', { externalId: `sub-${n}`, userName: n })).body.id as string
  const [ann, bob] = [await id('ann'), await id('bob')]
  const made = await scim('POST', '/Groups', { externalId: 'g1', displayName: '家人', members: [{ value: ann }] })
  expect(made.status).toBe(201)
  const path = `/Groups/${made.body.id}`
  const members = async () => ((await scim('GET', path)).body.members as { value: string }[]).map((m) => m.value).sort()
  const patch = (...Operations: unknown[]) => scim('PATCH', path, { Operations })
  await patch({ op: 'add', path: 'members', value: [{ value: bob }] })
  expect(await members()).toEqual([ann, bob].sort())
  await patch({ op: 'remove', path: `members[value eq "${ann}"]` })
  expect(await members()).toEqual([bob])
  await patch(
    { op: 'replace', value: { displayName: '全家' } },
    { op: 'replace', path: 'members', value: [{ value: ann }, { value: bob }] },
  )
  await scim('DELETE', `/Users/${bob}`)
  expect(await members()).toEqual([ann])
  expect((await scim('GET', `/Groups?filter=${encodeURIComponent('displayName eq "全家"')}`)).body.totalResults).toBe(1)
  expect((await patch({ op: 'add', path: 'members', value: [{ value: 'scu_nobody' }] })).status).toBe(400)
  expect((await patch({ op: 'add', path: 'members' })).status).toBe(400)
  await patch({ op: 'remove', path: 'members' })
  expect(await members()).toEqual([])
  expect((await scim('POST', '/Groups', { externalId: 'g1', displayName: 'x' })).status).toBe(409)
  expect((await scim('DELETE', path)).status).toBe(204)
  expect((await scim('GET', path)).status).toBe(404)
})

test('errors come in the SCIM error format', async () => {
  const error = { schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'] }
  expect(await scim('POST', '/Users', '{not json')).toMatchObject({
    status: 400,
    body: { ...error, status: '400', scimType: 'invalidSyntax' },
  })
  expect(await scim('POST', '/Users', { userName: 'ann' })).toMatchObject({
    status: 400,
    body: { ...error, detail: expect.stringContaining('externalId') },
  })
  await scim('POST', '/Users', { externalId: 'a', userName: 'ann' })
  expect(await scim('POST', '/Users', { externalId: 'a', userName: 'ann' })).toMatchObject({
    status: 409,
    body: { ...error, scimType: 'uniqueness' },
  })
  expect(await scim('DELETE', '/Users/scu_nobody')).toMatchObject({ status: 404, body: error })
  expect(await scim('POST', '/Users/scu_nobody')).toMatchObject({ status: 404, body: error })
  expect(await scim('GET', '/ServiceProviderConfig')).toMatchObject({
    status: 200,
    body: { patch: { supported: true } },
  })
})

test('without SSO set up, no token opens /scim', async () => {
  const dir = w.dir
  w.close()
  w = createWorld(dir, { origins: [site] })
  expect((await scim('GET', '/Users')).status).toBe(401)
})
