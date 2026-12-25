/** What an app signs in with (docs/decisions/65): who may choose it, where it goes and what comes back. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvAnswer, HeaderList, StandIns } from '../backend/contract'
import type { AppManifest } from '../core/apps'
import type { NodeId, ProjectId, SecretId } from '../core/ids'
import { mayBeOpened } from '../programs/address'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
} from '../testing/apps'
import { type Asked, type FakeService, fakeService, say } from '../testing/fake-service'
import { cleanupTempDirs } from '../testing/tmp'
import { everyChange, type TestAgent, type TestUser } from '../testing/world'
import type { ConnectCaller, createAppConnections } from './app-connections'

setDefaultTimeout(30_000)

/** Every letter that some kind of body writes differently. */
const password = `p"a\\ss+w %26&=o/rd'<>`
const username = '王小明+tax@example.com'

let s: ServedWorld
let site: FakeService
let ann: TestUser
let bo: TestUser
let cy: TestUser
let agent: TestAgent
let project: ProjectId
let app: NodeId
let repo: Checkout
let folder: string
let dns: Record<string, readonly string[]>
/** ann's own, the project's and bo's own, in the order they were saved. */
let mine: SecretId
let shared: SecretId
let his: SecretId

const siteName = () => `site.test:${site.port}`
const url = () => `http://${siteName()}`
const declared = (): NonNullable<AppManifest['connect']> => ({
  tax: { url: url(), key: null, login: 'project', write: true },
  shop: { url: url(), key: null, login: 'each', write: true },
  plain: { url: url(), key: null, write: true },
  keyed: { url: url(), key: { of: 'project', header: 'x-api-key', prefix: '' }, write: true },
})
const written = (at = url()) => ({
  tax: { url: at, login: 'project', write: true },
  shop: { url: at, login: 'each', write: true },
  plain: { url: at, write: true },
  keyed: { url: at, key: 'project', header: 'x-api-key', write: true },
})

type Screen = ReturnType<ReturnType<typeof createAppConnections>['list']>
const act = <T = Screen>(who: TestUser, action: string, input: object = {}) =>
  s.world.ok<T>(who.session, action, { projectId: project, nodeId: app, ...input })
const shown = async (who: TestUser, name: string) => {
  const found = (await act(who, 'apps.connections')).connections.find((c) => c.name === name)
  if (!found) throw new Error(`no connection ${name}`)
  return found
}
const choose = async (who: TestUser, name: string, secretId: SecretId) =>
  act(who, 'apps.set_connection_login', { name, detail: (await shown(who, name)).detail, secretId })
const tryChoose = async (who: TestUser, name: string, secretId: SecretId) => {
  const { detail } = await shown(who, name)
  const input = { projectId: project, nodeId: app, name, detail, secretId }
  const r = await s.world.invoke(who.session, 'apps.set_connection_login', input)
  return r.ok ? 'ok' : r.error.code
}

const login = (more: object = {}) => ({ name: '電子發票', sites: [siteName()], username, password, ...more })
const saveMine = async (who: TestUser, more: object = {}) =>
  (await s.world.ok<{ id: SecretId }>(who.session, 'secrets.save_my_login', login(more))).id
const saveShared = async (more: object = {}, at = project) =>
  (await s.world.ok<{ id: SecretId }>(ann.session, 'secrets.save_project_login', { projectId: at, ...login(more) })).id

async function declare(connect: object) {
  repo.write({ [`${folder}/aina.json`]: JSON.stringify({ read: [], write: [], connect }) })
  const said = await repo.push('連接')
  if (said.code !== 0) throw new Error(said.out)
  const built = await overview(s.world, ann.session, project, app)
  const version = built.versions[0]
  if (!version || version.live) throw new Error(JSON.stringify(built.latest))
  await publish(s.world, ann, project, app, version.buildId)
}

const newStandIns = (): StandIns => ({
  username: randomBytes(16).toString('hex'),
  password: randomBytes(16).toString('hex'),
})
type Call = {
  connection?: string
  method?: string
  path?: string
  headers?: HeaderList
  body?: string | null
  standIns?: StandIns | null
}
const call = (person: TestUser | null, c: Call = {}, more: Partial<ConnectCaller> = {}) =>
  s.world.aina.appConnections.send(
    {
      ...{ projectId: project, app, title: '發票', person: person?.id ?? null, declared: declared(), mode: 'live' },
      ...more,
    },
    {
      ...{ kind: 'connect', connection: c.connection ?? 'tax', method: c.method ?? 'GET', path: c.path ?? '/' },
      ...{ headers: c.headers ?? [], body: c.body == null ? null : Buffer.from(c.body), standIns: c.standIns ?? null },
    },
    new AbortController().signal,
  )
const asJson: HeaderList = [['content-type', 'application/json; charset=utf-8']]
/** As a program signs in: it writes the stand-ins, and has nothing else to write. */
const signIn = (person: TestUser | null, connection = 'tax', more: Partial<ConnectCaller> = {}) => {
  const standIns = newStandIns()
  const body = JSON.stringify({ ...standIns, captcha: '1234' })
  return call(person, { connection, method: 'POST', path: '/login', headers: asJson, body, standIns }, more)
}
async function read(answer: Promise<EnvAnswer>) {
  const got = await answer
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  return { status: got.status, headers: got.headers, text: await new Response(got.body).text() }
}
const code = async (answer: Promise<EnvAnswer>) => {
  const got = await answer
  return got.kind === 'failed' ? got.code : got.kind
}
const last = (): Asked => {
  const found = site.asked.at(-1)
  if (!found) throw new Error('nothing was sent')
  return found
}

beforeAll(async () => {
  site = await fakeService()
  dns = {}
  s = serveWorld({
    outbound: {
      resolve: async (host) => dns[host] ?? ['127.0.0.1'],
      mayOpen: (address) => address === '127.0.0.1' || mayBeOpened(address),
      idleMs: 500,
    },
  })
  const w = s.world
  ann = w.user('安安', { admin: true })
  bo = w.user('博博')
  cy = w.user('西西')
  project = await w.createProject(ann)
  for (const who of [bo, cy]) w.grant(who, project, 'use', ann)
  agent = w.agent(ann, '助手')
  app = await createNode(w, ann.session, project, 'app', '發票')
  for (const host of ['site.test', 'other.test']) {
    const only = { browser: false, terminal: false, automation: true }
    await w.ok(ann.session, 'admin.open_address', { host, ports: [], ...only })
  }
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await overview(w, ann.session, project, app)).folder
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  await declare(written())
  await openTo(w, ann, project, app, 'members')
})
afterAll(async () => {
  await s.close()
  site.stop()
  cleanupTempDirs()
})
beforeEach(async () => {
  dns = {}
  site.asked.length = 0
  site.answers((_a, socket) => say(socket, 'ok'))
  const { aina } = s.world.aina
  for (const owner of [{ user: ann.id }, { user: bo.id }, { user: cy.id }, { project }]) {
    for (const { id } of aina.secrets.of(owner)) aina.secrets.remove(id)
  }
  mine = await saveMine(ann)
  shared = await saveShared()
  his = await saveMine(bo)
  await choose(ann, 'tax', shared)
  await choose(bo, 'shop', his)
})

test('the username and the password reach the site as they are, whatever kind of body they are written in', async () => {
  const standIns = newStandIns()
  const post = (type: string, body: string) =>
    read(call(null, { method: 'POST', path: '/login', headers: [['content-type', type]], body, standIns }))

  await post('application/json; charset=utf-8', JSON.stringify({ user: standIns.username, pass: standIns.password }))
  expect(JSON.parse(last().body)).toEqual({ user: username, pass: password })

  const form = new URLSearchParams({ user: standIns.username, pass: standIns.password, again: standIns.password })
  await post('application/x-www-form-urlencoded', form.toString())
  expect(Object.fromEntries(new URLSearchParams(last().body))).toEqual({
    ...{ user: username, pass: password, again: password },
  })

  const parts = new FormData()
  parts.set('user', standIns.username)
  parts.set('pass', standIns.password)
  parts.set('captcha', '1234')
  const request = new Request('http://app.invalid/', { method: 'POST', body: parts })
  const type = request.headers.get('content-type') ?? ''
  await post(type, await request.text())
  const got = await new Response(last().body, { headers: { 'content-type': type } }).formData()
  expect(Object.fromEntries(got)).toEqual({ user: username, pass: password, captcha: '1234' })
})

test('nothing is sent when what stands for the login is in the address, a header or another kind of body', async () => {
  const standIns = newStandIns()
  const { username: user, password: pass } = standIns
  const post = { method: 'POST', standIns, headers: asJson }
  const wrong: Call[] = [
    { ...post, path: `/login?p=${pass}` },
    { ...post, path: `/${user}` },
    { standIns, headers: [['authorization', `Bearer ${pass}`]] },
    { standIns, headers: [[`x-${user}`, '1']] },
    { ...post, headers: [['content-type', 'text/plain']], body: pass },
    { ...post, headers: [['content-type', 'application/ld+json']], body: JSON.stringify({ pass }) },
    { ...post, headers: [...asJson, ['content-type', 'text/plain']], body: JSON.stringify({ pass }) },
    { ...post, headers: [], body: JSON.stringify({ pass }) },
    // Connections that sign in with nothing have nothing to put there.
    { ...post, connection: 'plain', body: JSON.stringify({ pass }) },
  ]
  for (const c of wrong) expect([c, await code(call(ann, c))]).toEqual([c, 'bad_request'])
  // The program makes them up, so what it says they are is not believed.
  for (const made of [
    { username: 'captcha', password: 'e' },
    { username: user, password: user },
    { username: user, password: `${pass}0` },
  ]) {
    const c = { ...post, body: '{"captcha":"e"}', standIns: made }
    expect([made, await code(call(ann, c))]).toEqual([made, 'bad_request'])
  }
  expect(site.asked).toEqual([])
})

test('a body of nothing but stand-ins cannot make a request larger than one may be', async () => {
  const long = await saveShared({ name: '很長', password: 'x'.repeat(1_000) })
  await choose(ann, 'tax', long)
  const standIns = newStandIns()
  const body = JSON.stringify(standIns.password.repeat(20_000))
  expect(await code(call(null, { method: 'POST', headers: asJson, body, standIns }))).toBe('bad_request')
  expect(site.asked).toEqual([])
})

test('the password is taken out of all that comes back, however the site writes it; the username is not', async () => {
  site.answers((a, socket) => {
    const { password: got } = a.body ? (JSON.parse(a.body) as { password: string }) : { password }
    const forms = [got, JSON.stringify(got), encodeURIComponent(got), Buffer.from(got).toString('base64')]
    say(socket, [...forms, username, 'the rest'].join('\n'), {
      location: `/next?p=${encodeURIComponent(got)}`,
      'set-cookie': `last=${encodeURIComponent(got)}; Path=/`,
    })
  })
  // Also in the answer to a request that did not have it along.
  for (const answer of [signIn(null), call(null, { path: '/profile' })]) {
    const got = await read(answer)
    expect(got.text).toContain(username)
    expect(got.text).toContain('the rest')
    const all = JSON.stringify(got)
    for (const form of [password, JSON.stringify(password).slice(1, -1), encodeURIComponent(password)]) {
      expect(all).not.toContain(form)
      expect(all).not.toContain(JSON.stringify(form).slice(1, -1))
    }
    expect(Buffer.from(got.text.split('\n')[3] ?? '', 'base64').toString()).not.toContain('ss+w')
  }
})

test('a connection with a login gets every cookie by itself and the redirect as it is; no other gets either', async () => {
  const { port } = site
  site.answers((a, socket) => {
    if (a.path === '/home') return say(socket, 'followed')
    const head = [
      ...['HTTP/1.1 302 Found', `Location: http://site.test:${port}/home`, 'Content-Length: 0'],
      ...['Set-Cookie: sid=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; HttpOnly', 'Set-Cookie: csrf=2; Path=/'],
    ]
    socket.end(`${head.join('\r\n')}\r\n\r\n`)
  })
  const got = await read(signIn(null))
  expect(got.status).toBe(302)
  expect(got.headers.filter(([name]) => name === 'set-cookie').map(([, v]) => v)).toEqual([
    'sid=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; HttpOnly',
    'csrf=2; Path=/',
  ])
  expect(site.asked.map((a) => a.path)).toEqual(['/login'])
  // The program brings the session along by itself.
  await read(call(null, { path: '/home', headers: [['cookie', 'sid=1; csrf=2']] }))
  expect(last().headers.cookie).toBe('sid=1; csrf=2')

  const other = await read(call(null, { connection: 'plain' }))
  expect(other).toMatchObject({ status: 200, text: 'followed' })
  site.answers((_a, socket) => say(socket, 'ok', { 'set-cookie': 'sid=1' }))
  expect((await read(call(null, { connection: 'plain' }))).headers.map(([name]) => name)).not.toContain('set-cookie')
})

test('over plain HTTP nothing of a login goes to a public address, the session after it neither', async () => {
  dns['site.test'] = ['93.184.215.14']
  expect(await code(signIn(null))).toBe('needs_https')
  expect(await code(call(null, { headers: [['cookie', 'sid=1']] }))).toBe('needs_https')
})

test('each person signs in with their own, and what nobody stands behind with the project’s alone', async () => {
  const own = await saveMine(ann, { name: '另一組', username: 'ann-shop' })
  await choose(ann, 'shop', own)
  await read(signIn(ann, 'shop'))
  expect(JSON.parse(last().body).username).toBe('ann-shop')
  await read(signIn(bo, 'shop'))
  expect(JSON.parse(last().body).username).toBe(username)
  expect(await code(signIn(cy, 'shop'))).toBe('not_connected')
  // A schedule, a webhook or a visitor.
  expect(await code(signIn(null, 'shop'))).toBe('not_connected')
  await read(signIn(null))
  await read(signIn(cy))
  // Read only wherever people have not put it live.
  for (const mode of ['preview', 'dev'] as const) expect(await code(signIn(ann, 'tax', { mode }))).toBe('read_only')
})

test('only a login that is one’s own to give, for that very site, can be chosen', async () => {
  const w = s.world
  const elsewhere = await w.createProject(ann, '別的專案')
  const other = await saveShared({}, elsewhere)
  const wrongSite = await saveMine(ann, { name: '別的網站', sites: ['other.test:81', '*.site.test'] })
  const about = { sites: [siteName()], header: 'x-api-key', prefix: '', value: 'a-key-0001' }
  const key = await w.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', {
    ...{ projectId: project, name: '金鑰', ...about },
  })
  for (const id of [his, other, wrongSite, key.id, 'sec_01JEXAMPLE0000000000000000' as SecretId]) {
    expect([id, await tryChoose(ann, 'tax', id)]).toEqual([id, 'not_found'])
  }
  // What is only for oneself comes from what is one's own, never from the project's.
  for (const id of [shared, his]) expect(await tryChoose(ann, 'shop', id)).toBe('not_found')
  for (const id of [mine, shared]) expect(await tryChoose(bo, 'shop', id)).toBe('not_found')
  // Nobody but the owner says what everybody signs in with, and it is nothing an agent does.
  expect(await tryChoose(bo, 'tax', his)).toBe('not_found')
  const input = { projectId: project, nodeId: app, name: 'tax', detail: (await shown(ann, 'tax')).detail }
  const bot = w.agentSession(agent)
  expect(await w.invoke(bot, 'apps.set_connection_login', { ...input, secretId: shared })).toMatchObject({ ok: false })
  const { choices } = (await shown(ann, 'tax')).login ?? { choices: [] }
  expect(choices).toHaveLength(2)
  expect(choices.find((c) => c.id === mine)?.in).toBe('mine')
  expect(choices.find((c) => c.id === shared)?.in).toBe('project')
  expect((await shown(ann, 'shop')).login?.choices.map((c) => c.id)).toEqual([mine])
  // A choice is for the declaration that was on the screen.
  expect(
    await w.invoke(ann.session, 'apps.set_connection_login', { ...input, detail: '[]', secretId: shared }),
  ).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
})

test('whose a login is counts again as it is sent, whatever was written down when it was chosen', async () => {
  const { appLogins } = s.world.aina.aina
  const elsewhere = await saveShared({}, await s.world.createProject(ann, '另一個專案'))
  const by = { updatedBy: ann.id, updatedAt: new Date().toISOString() }
  const put = (connection: string, holder: TestUser['id'] | 'project', secretId: SecretId) =>
    appLogins.save({ nodeId: app, projectId: project, connection, holder, url: url(), secretId, ...by })
  for (const id of [his, elsewhere]) {
    put('tax', 'project', id)
    expect(await code(signIn(null))).toBe('not_connected')
  }
  for (const id of [mine, shared]) {
    put('shop', bo.id, id)
    expect(await code(signIn(bo, 'shop'))).toBe('not_connected')
  }
  expect(site.asked).toEqual([])
})

test('only who may change a login sees its username, and nobody the password', async () => {
  const w = s.world
  const seen = await shown(bo, 'tax')
  expect(seen.login).toEqual({ of: 'project', state: 'set', chosen: null, wasFor: null, choices: [] })
  const names = await w.ok<{ names: object[] }>(bo.session, 'secrets.of_project', { projectId: project })
  expect(names.names).toEqual([{ kind: 'login', id: shared, name: '電子發票' }])
  await w.ok(bo.session, 'secrets.delete_mine', { secretId: his })
  expect(JSON.stringify([await act(bo, 'apps.connections'), names])).not.toContain(username)

  const owner = [
    await act(ann, 'apps.connections'),
    await w.ok(ann.session, 'secrets.of_project', { projectId: project }),
    await w.ok(ann.session, 'secrets.mine', {}),
    await everyChange(w, ann.session, project),
  ]
  expect(JSON.stringify(owner[1])).toContain(username)
  for (const form of [password, JSON.stringify(password).slice(1, -1)]) {
    expect(JSON.stringify(owner)).not.toContain(form)
    expect(JSON.stringify(owner)).not.toContain(JSON.stringify(form).slice(1, -1))
  }
})

test('agents and automations are told of no login, and one named by its id does not exist', async () => {
  const w = s.world
  const bot = w.agentSession(agent)
  expect(await w.ok(bot, 'secrets.list', {})).toEqual({ secrets: [] })
  const missing = 'sec_01JEXAMPLE0000000000000000'
  const send = (secretId: string) =>
    w.invoke(bot, 'secrets.send', { secretId, method: 'POST', url: `${url()}/x`, reason: '試試' })
  const trigger = (secretId: string) =>
    w.invoke(bot, 'automation.save', {
      ...{ projectId: project, name: '每天', reason: '試試', source: { kind: 'webhook' } },
      action: { kind: 'call', method: 'POST', url: `${url()}/x`, secretId },
    })
  const none = [await send(missing), await trigger(missing)]
  expect(none.map((r) => r.ok)).toEqual([false, false])
  for (const id of [mine, shared]) expect([await send(id), await trigger(id)]).toEqual(none)
  const list = await w.ok<{ usable: object[] }>(ann.session, 'secrets.of_project', { projectId: project })
  expect(list.usable).toEqual([])
  expect(site.asked).toEqual([])
})

test('a project’s connection may use the owner’s own login, until they are disabled or hand the project over', async () => {
  const { aina } = s.world.aina
  await choose(ann, 'tax', mine)
  await read(signIn(null))
  aina.disableUser(ann.id, 'admin')
  expect(await code(signIn(null))).toBe('not_agreed')
  aina.enableUser(ann.id)
  await read(signIn(null))

  await s.world.ok(ann.session, 'members.transfer', { projectId: project, userId: cy.id })
  expect(await code(signIn(null))).toBe('not_connected')
  expect((await shown(cy, 'tax')).login?.state).toBe('none')
  await s.world.ok(cy.session, 'members.transfer', { projectId: project, userId: ann.id })
  // It does not come back with the project.
  expect(await code(signIn(null))).toBe('not_connected')
})

test('a person who is disabled signs in nowhere, and one who left has to choose again', async () => {
  const w = s.world
  w.aina.aina.disableUser(bo.id, 'admin')
  expect(await code(signIn(bo, 'shop'))).toBe('not_connected')
  w.aina.aina.enableUser(bo.id)
  await read(signIn(bo, 'shop'))
  const leave = [
    () => w.ok(ann.session, 'members.remove', { projectId: project, userId: bo.id }),
    () => w.ok(bo.session, 'members.leave', { projectId: project }),
  ]
  for (const go of leave) {
    await go()
    expect(await code(signIn(bo, 'shop'))).toBe('not_connected')
    w.grant(bo, project, 'use', ann)
    expect(await code(signIn(bo, 'shop'))).toBe('not_connected')
    await choose(bo, 'shop', his)
  }
})

test('a login that is deleted or no longer for that site is not used, and new sites need the password again', async () => {
  const w = s.world
  const about = { secretId: shared, name: '電子發票', username }
  const save = (more: object) =>
    w.invoke(ann.session, 'secrets.save_project_login', { projectId: project, ...about, ...more })
  // Whoever takes a project over cannot have its logins sent to themselves.
  expect(await save({ sites: [siteName(), 'evil.example.com'] })).toMatchObject({
    error: { code: 'invalid', issues: [{ path: 'password' }] },
  })
  // As it is but for the username, the password stays.
  expect(await save({ sites: [siteName()], username: 'new' })).toMatchObject({ ok: true })
  await read(signIn(null))
  expect(JSON.parse(last().body)).toMatchObject({ username: 'new', password })

  expect(await save({ sites: ['www.example.com'], password })).toMatchObject({ ok: true })
  expect(await code(signIn(null))).toBe('not_connected')
  expect((await shown(ann, 'tax')).login?.state).toBe('stale')
  expect(await save({ sites: [siteName()], password })).toMatchObject({ ok: true })
  await read(signIn(null))
  await w.ok(ann.session, 'secrets.delete_project', { projectId: project, secretId: shared })
  expect(await code(signIn(null))).toBe('not_connected')
  expect((await shown(ann, 'tax')).login?.state).toBe('none')
})

test('what is taken back while the request was out counts before anything of the answer is handed over', async () => {
  site.answers(async (_a, socket) => {
    await s.world.ok(ann.session, 'secrets.delete_project', { projectId: project, secretId: shared })
    say(socket, 'signed in', { 'set-cookie': 'sid=1' })
  })
  expect(await code(signIn(null))).toBe('not_connected')
})

test('what is taken back while an answer comes in ends it', async () => {
  site.answers((_a, socket) => {
    socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ntransfer-encoding: chunked\r\n\r\n')
    const more = setInterval(() => socket.write(`40\r\n${'.'.repeat(64)}\r\n`), 20)
    socket.on('close', () => clearInterval(more))
  })
  const got = await signIn(null)
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  const reader = got.body.getReader()
  await reader.read()
  await act(ann, 'apps.remove_connection_login', { name: 'tax', whose: 'shared' })
  const rest = async () => {
    for (;;) if ((await reader.read()).done) return 'finished'
  }
  await expect(rest()).rejects.toThrow()
})

test('another address in aina.json asks again, and the login chosen for the old one can be taken back', async () => {
  const moved = `http://other.test:${site.port}`
  const now = declared()
  await declare(written(moved))
  await act(ann, 'apps.set_reach', { address: moved, open: true })
  const there = { ...now, tax: { ...now.tax, url: moved } } as NonNullable<AppManifest['connect']>
  // Even a login that may go to both was chosen for the one on the screen.
  await s.world.ok(ann.session, 'secrets.save_project_login', {
    ...{ projectId: project, secretId: shared },
    ...login({ sites: [siteName(), `other.test:${site.port}`] }),
  })
  expect(await code(signIn(null, 'tax', { declared: there }))).toBe('not_connected')
  expect((await shown(ann, 'tax')).login).toMatchObject({ state: 'stale', chosen: shared, wasFor: url() })

  // Declared with a key or not at all, what was chosen is still listed to whoever chose it.
  await declare({ tax: { url: url(), key: 'project', header: 'x-api-key', write: true } })
  const kept = async (who: TestUser) => (await act(who, 'apps.connections')).kept
  const tax = { kept: 'shared' as const, what: 'login' as const, name: 'tax', url: url(), liveUses: false }
  expect(await kept(ann)).toEqual([tax])
  expect(await kept(bo)).toEqual([{ ...tax, kept: 'mine', name: 'shop' }])
  await act(bo, 'apps.remove_connection_login', { name: 'shop', whose: 'mine' })
  await declare(written())
  expect((await shown(bo, 'shop')).login?.state).toBe('none')
})

test('the last uses say which app sent it where, and only of requests it went along with', async () => {
  await read(signIn(null))
  await read(call(null, { path: '/invoices' }))
  dns['site.test'] = ['93.184.215.14']
  await code(signIn(null))
  type Listed = { secrets: { id: string; uses: object[] }[] }
  const uses = async () => {
    const { secrets } = await s.world.ok<Listed>(ann.session, 'secrets.of_project', { projectId: project })
    return secrets.find((x) => x.id === shared)?.uses ?? []
  }
  const by = { kind: 'app', name: '發票' }
  const [failed, sent] = [
    { by, host: 'site.test', method: 'POST', result: 'needs_https' },
    { by, host: 'site.test', method: 'POST', result: '200' },
  ]
  expect(await uses()).toMatchObject([failed, sent])
  for (let i = 0; i < 100; i++) await code(signIn(null))
  expect(await uses()).toMatchObject(Array(100).fill(failed))
})

test('a password that could not be found in an answer is not taken, nor a username that could begin a new line', async () => {
  const w = s.world
  for (const [more, path] of [
    [{ password: 'short' }, 'password'],
    [{ password: '密碼密碼密碼' }, 'password'],
    [{ password: 'line\r\nend' }, 'password'],
    [{ username: 'a\r\nb' }, 'username'],
    [{ username: ' ' }, 'username'],
    [{ sites: [] }, 'sites'],
  ] as const) {
    const r = await w.invoke(ann.session, 'secrets.save_my_login', login({ name: '新的', ...more }))
    expect([more, r]).toMatchObject([more, { error: { code: 'invalid', issues: [{ path }] } }])
  }
  // Neither kind turns into the other.
  const asKey = { secretId: mine, name: '新的', sites: [siteName()], header: 'x-key', prefix: '', value: 'a-key-0001' }
  expect(await w.invoke(ann.session, 'secrets.save_mine', asKey)).toMatchObject({ error: { code: 'not_found' } })
})

test('neither the username nor the password is in a file of the data folder, restore points included', async () => {
  site.answers((a, socket) => say(socket, a.body))
  await read(signIn(null))
  await s.world.ok(ann.session, 'timemachine.create_restore_point', { projectId: project, name: '登入過之後' })
  const files = readdirSync(s.world.dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
  for (const end of ['points.db', 'log.db', 'aina.db']) expect(files.some((f) => f.endsWith(end))).toBe(true)
  for (const file of files) {
    const bytes = readFileSync(file)
    for (const secret of [password, username]) {
      for (const way of [secret, JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString('base64')]) {
        expect([file, bytes.includes(way)]).toEqual([file, false])
      }
    }
  }
})

test('deleting the app deletes what it signs in with, and restoring it asks again', async () => {
  const w = s.world
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await w.ok(ann.session, 'tree.delete_node', { projectId: project, basis, nodeId: app })
  const { appLogins } = w.aina.aina
  expect([appLogins.get(app, 'tax', 'project'), appLogins.apps(project)]).toEqual([null, []])
  expect(await code(signIn(null))).toBe('not_agreed')
  // The login itself is the project's, and stays.
  expect(w.aina.aina.secrets.get(shared)).not.toBeNull()
})
