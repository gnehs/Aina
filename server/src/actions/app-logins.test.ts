/** What an app signs in with (docs/decisions/65): who may choose it, where it goes and what comes back. */

import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvAnswer, HeaderList, StandIns } from '../backend/contract'
import type { Session } from '../core/actor'
import type { AppManifest } from '../core/apps'
import type { NodeId, ProjectId, SecretId } from '../core/ids'
import { mayBeOpened } from '../programs/address'
import { createVault, loadMasterKey } from '../store/vault'
import { ainaJson } from '../testing/aina-json'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  says,
  serveWorld,
  visitor,
} from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { type Asked, type FakeService, fakeService, say } from '../testing/fake-service'
import { asListed, keyItem, loginItem } from '../testing/secrets'
import { cleanupTempDirs } from '../testing/tmp'
import { everyChange, type TestAgent, type TestUser } from '../testing/world'
import type { ConnectCaller, createAppConnections } from './app-connections'
import type { FieldInput } from './secret-contents'
import type { SecretInput } from './secrets'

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

const bankFields = ['身分證字號', 'username', 'password']
const siteName = () => `site.test:${site.port}`
const url = () => `http://${siteName()}`
const declared = (): NonNullable<AppManifest['connect']> => ({
  tax: { url: url(), key: null, login: 'project', write: true },
  shop: { url: url(), key: null, login: 'each', write: true },
  plain: { url: url(), key: null, write: true },
  bank: { url: url(), key: null, login: 'project', write: true, fields: bankFields },
  pin: { url: url(), key: null, login: 'project', write: true, fields: ['password'] },
  keyed: { url: url(), key: { of: 'project', header: 'x-api-key', prefix: '' }, write: true },
})
const written = (at = url()) => ({
  tax: { url: at, login: 'project', write: true },
  shop: { url: at, login: 'each', write: true },
  plain: { url: at, write: true },
  bank: { url: at, login: 'project', write: true, fields: bankFields },
  pin: { url: at, login: 'project', write: true, fields: ['password'] },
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

type LoginAbout = Partial<Parameters<typeof loginItem>[0]>
const login = (more: LoginAbout = {}) =>
  loginItem({ name: '電子發票', sites: [siteName()], username, password, ...more })
const saveItem = async (item: SecretInput, who: TestUser = ann) =>
  (await s.world.ok<{ id: SecretId }>(who.session, 'secrets.save_mine', item)).id
const saveMine = (who: TestUser, more: LoginAbout = {}) => saveItem(login(more), who)
const saveShared = async (more: LoginAbout = {}, at = project) =>
  (await s.world.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', { projectId: at, ...login(more) })).id

const text = (name: string, value: string): FieldInput => ({ name, kind: 'text', value })
const hidden = (name: string, value: string): FieldInput => ({ name, kind: 'hidden', value })
const item = (fields: FieldInput[], more: Partial<SecretInput> = {}): SecretInput => ({
  ...{ kind: 'identity', name: '身分', sites: [siteName()], agents: true },
  ...more,
  fields,
})
const bankItem = (more: Partial<SecretInput> = {}) =>
  item(
    [
      hidden('身分證字號', 'A123456789'),
      { ...text('使用者代號', 'taxpayer-01'), role: 'username' },
      { ...hidden('網銀密碼', 'bank-pass-01'), role: 'password' },
    ],
    { kind: 'login', name: '網銀', ...more },
  )
const saveProjectItem = async (input: SecretInput) =>
  (await s.world.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', { projectId: project, ...input })).id
type Stored = { secrets: { id: string; fields: FieldInput[] | null; uses: { fields: string[] }[] }[] }
const stored = async (id: SecretId, who: TestUser = ann) => {
  const { secrets } = await s.world.ok<Stored>(who.session, 'secrets.of_project', { projectId: project })
  const found = secrets.find((x) => x.id === id)
  if (!found) throw new Error(`no item ${id}`)
  return found
}
/** As a program does with `field()`: a stand-in for each name, and all of them in a JSON body. */
const sendFields = (
  connection: string,
  names: readonly string[],
  more: Partial<ConnectCaller> = {},
  unused = [] as string[],
) => {
  const made = [...names, ...unused].map((name) => [name, madeUp()] as const)
  const body = JSON.stringify(made.slice(0, names.length).map(([, standIn]) => standIn))
  const standIns = Object.fromEntries(made)
  return call(null, { connection, method: 'POST', path: '/login', headers: asJson, body, standIns }, more)
}
const sentFields = () => JSON.parse(last().body) as string[]

async function declare(connect: object) {
  repo.write({ [`${folder}/aina.json`]: ainaJson({ read: [], write: [], connect }) })
  const said = await repo.push('連接')
  if (said.code !== 0) throw new Error(said.out)
  const built = await overview(s.world, ann.session, project, app)
  const version = built.versions[0]
  if (!version || version.live) throw new Error(JSON.stringify(built.latest))
  await publish(s.world, ann, project, app, version.buildId)
}

const madeUp = () => randomBytes(16).toString('hex')
const newStandIns = () => ({ username: madeUp(), password: madeUp() })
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
    backendRunner: createInProcessRunner().runner,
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
  const key = await w.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', {
    projectId: project,
    ...keyItem({ name: '金鑰', sites: [siteName()], header: 'x-api-key', value: 'a-key-0001' }),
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
  const by = { fields: ['username', 'password'], updatedBy: ann.id, updatedAt: new Date().toISOString() }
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
  expect(seen.login).toEqual({
    ...{
      of: 'project',
      fields: ['username', 'password'],
      state: 'set',
      chosen: null,
      wasFor: null,
      suggested: null,
      choices: [],
    },
  })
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

test('to agents an item they may not use does not exist, and only a key is sent in a header', async () => {
  const w = s.world
  const bot = w.agentSession(agent)
  const missing = 'sec_01JEXAMPLE0000000000000000'
  const send = (secretId: string) =>
    w.invoke(bot, 'secrets.send', { secretId, method: 'POST', url: `${url()}/x`, reason: '試試' })
  const trigger = (who: Session, secretId: string) =>
    w.invoke(who, 'automation.save', {
      ...{ projectId: project, name: '每天', reason: '試試', source: { kind: 'webhook' } },
      action: { kind: 'call', method: 'POST', url: `${url()}/x`, secretId },
    })
  const read = (secretId: string) => w.invoke(bot, 'secrets.list', { secretId })
  const none = [await send(missing), await trigger(bot, missing), await read(missing)]
  expect(none.map((r) => r.ok)).toEqual([false, false, false])
  // A login may be read of by agents, and still is no key.
  for (const id of [mine, shared]) {
    expect([await send(id), await trigger(bot, id)]).toEqual(none.slice(0, 2))
    expect(await read(id)).toMatchObject({ ok: true })
  }
  const key = { name: '不給', sites: [siteName()], value: 'a-key-0001', agents: false }
  const about = { projectId: project, ...keyItem(key) }
  const { id: hidden } = await w.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', about)
  const alone = [await saveMine(ann, { name: '不給', agents: false }), hidden]
  for (const id of alone) expect([await send(id), await trigger(bot, id), await read(id)]).toEqual(none)
  const listed = await w.ok<{ secrets: { id: SecretId }[] }>(bot, 'secrets.list', {})
  for (const id of alone) expect(listed.secrets.map((x) => x.id)).not.toContain(id)

  // People may have an automation send it. To the agent that automation then has a key without a name, and stays as it is.
  const made = await trigger(ann.session, hidden)
  expect(made).toMatchObject({ ok: true, value: { action: { secretId: hidden, secretName: '不給' } } })
  const { triggers } = await w.ok<{ triggers: { id: string; action: object }[] }>(bot, 'automation.list', {
    projectId: project,
  })
  expect(triggers).toMatchObject([{ action: { secretId: null, secretName: null } }])
  const change = {
    ...{ projectId: project, triggerId: triggers[0]?.id, name: '改', reason: '試試', source: { kind: 'webhook' } },
    action: { kind: 'call', method: 'POST', url: `${url()}/elsewhere` },
  }
  expect(await w.invoke(bot, 'automation.save', change)).toMatchObject({ error: { code: 'not_allowed' } })
  await w.ok(ann.session, 'automation.delete', { projectId: project, triggerId: triggers[0]?.id })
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
  const listed = await w.ok<{ secrets: { id: string; fields: FieldInput[] | null }[] }>(
    ann.session,
    'secrets.of_project',
    { projectId: project },
  )
  const kept = asListed(listed.secrets.find((x) => x.id === shared)?.fields ?? null)
  const save = ({ sites = [siteName()], ...values }: { sites?: string[]; username?: string; password?: string }) =>
    w.invoke(ann.session, 'secrets.save_project', {
      ...{ projectId: project, ...login({ sites }), secretId: shared },
      fields: kept.map((f) => ({ ...f, value: f.role === 'username' ? values.username : values.password })),
    })
  // Whoever takes a project over cannot have its logins sent to themselves.
  expect(await save({ sites: [siteName(), 'evil.example.com'] })).toMatchObject({
    error: { code: 'invalid', issues: [{ path: 'fields.1.value' }] },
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
  await s.world.ok(ann.session, 'secrets.save_project', {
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

test('any field the connection declares reaches the site, and a site that needs a password alone gets no username', async () => {
  const names = ['身分證字號', '__proto__', '生日']
  const declaredNow = { ...declared(), bank: { ...declared().bank, fields: names } } as NonNullable<
    AppManifest['connect']
  >
  await declare({ ...written(), bank: { ...written().bank, fields: names } })
  try {
    const id = await saveProjectItem(
      item([hidden('身分證字號', 'A123456789'), hidden('__proto__', 'p"\\rot'), text('生日', '1990-01-02')]),
    )
    await choose(ann, 'bank', id)
    await read(sendFields('bank', names, { declared: declaredNow }))
    expect(sentFields()).toEqual(['A123456789', 'p"\\rot', '1990-01-02'])
  } finally {
    await declare(written())
  }
  const alone = await saveProjectItem(
    item([{ ...hidden('通行碼', 'only-password'), role: 'password' }], { kind: 'login', name: '只有密碼' }),
  )
  await choose(ann, 'pin', alone)
  await read(sendFields('pin', ['password']))
  expect(sentFields()).toEqual(['only-password'])
})

test('a field is found by its name, and a login’s username and password whatever they are called', async () => {
  const id = await saveProjectItem(bankItem())
  await choose(ann, 'bank', id)
  await read(sendFields('bank', bankFields))
  expect(sentFields()).toEqual(['A123456789', 'taxpayer-01', 'bank-pass-01'])
  // What it is called is a name of it too.
  const named = { ...declared(), pin: { ...declared().pin, fields: ['網銀密碼'] } } as NonNullable<
    AppManifest['connect']
  >
  await declare({ ...written(), pin: { ...written().pin, fields: ['網銀密碼'] } })
  try {
    await choose(ann, 'pin', id)
    await read(sendFields('pin', ['網銀密碼'], { declared: named }))
    expect(sentFields()).toEqual(['bank-pass-01'])
  } finally {
    await declare(written())
  }
})

test('nothing is sent when the body has a field the connection does not declare', async () => {
  const id = await saveProjectItem(
    item([...bankItem().fields, hidden('護照號碼', 'P00000000')], { kind: 'login', name: '網銀' }),
  )
  await choose(ann, 'bank', id)
  expect(await code(sendFields('bank', [...bankFields, '護照號碼']))).toBe('field_not_declared')
  expect(await code(sendFields('tax', ['身分證字號']))).toBe('field_not_declared')
  expect(site.asked).toEqual([])
  // Made and never written into the body: there is nothing to refuse.
  await read(sendFields('bank', bankFields, {}, ['護照號碼']))
  expect(sentFields()).toEqual(['A123456789', 'taxpayer-01', 'bank-pass-01'])
})

test('other fields in aina.json ask again, the same ones in another order do not', async () => {
  const change = async (fields: string[]) => {
    await declare({ ...written(), tax: { ...written().tax, fields } })
    const tax = { ...declared().tax, fields }
    return { declared: { ...declared(), tax } as NonNullable<AppManifest['connect']> }
  }
  try {
    // What the default is, named.
    const reordered = await change(['password', 'username'])
    expect((await shown(ann, 'tax')).login?.state).toBe('set')
    await read(signIn(null, 'tax', reordered))
    for (const fields of [['password'], ['username', 'password', '身分證字號']]) {
      const changed = await change(fields)
      // `password` is declared either way, so it is the choice that no longer holds.
      expect([fields, await code(sendFields('tax', ['password'], changed))]).toEqual([fields, 'not_connected'])
      expect((await shown(ann, 'tax')).login).toMatchObject({ state: 'stale', chosen: shared, fields })
    }
  } finally {
    await declare(written())
  }
  await read(signIn(null))
})

test('what an item lacks is said before it is chosen, and taking a field out of a chosen one ends it', async () => {
  const lacking = (await shown(ann, 'bank')).login?.choices.find((c) => c.id === shared)
  expect(lacking?.missing).toEqual(['身分證字號'])
  expect(await tryChoose(ann, 'bank', shared)).toBe('not_allowed')
  expect(await code(sendFields('bank', bankFields))).toBe('not_connected')

  const id = await saveProjectItem(bankItem())
  expect((await shown(ann, 'bank')).login?.choices.find((c) => c.id === id)?.missing).toEqual([])
  await choose(ann, 'bank', id)
  await read(sendFields('bank', bankFields))
  const fields = asListed((await stored(id)).fields).filter((f) => f.name !== '身分證字號')
  await s.world.ok(ann.session, 'secrets.save_project', { projectId: project, ...bankItem(), secretId: id, fields })
  expect(await code(sendFields('bank', bankFields))).toBe('not_connected')
  expect((await shown(ann, 'bank')).login?.state).toBe('stale')
})

test('every hidden field of the item is taken out of the answer, also one the app did not ask for, and text is left', async () => {
  const bank = bankItem()
  const id = await saveProjectItem({ ...bank, fields: [...bank.fields, hidden('提款密碼', 'atm-314159')] })
  await choose(ann, 'bank', id)
  const contents = ['A123456789', 'taxpayer-01', 'bank-pass-01', 'atm-314159']
  site.answers((_a, socket) =>
    say(socket, contents.join('\n'), { location: `/next?a=${contents[0]}`, 'set-cookie': `p=${contents[2]}` }),
  )
  // Also in the answer to a request that had none of them along.
  for (const answer of [sendFields('bank', bankFields), call(null, { connection: 'bank', path: '/profile' })]) {
    const got = await read(answer)
    expect(got.text).toBe(['*'.repeat(10), 'taxpayer-01', '*'.repeat(12), '*'.repeat(10)].join('\n'))
    for (const gone of [contents[0], contents[2], contents[3]]) expect(JSON.stringify(got)).not.toContain(gone)
  }
})

test('an item without a list of sites goes wherever it is chosen for', async () => {
  const anywhere = await saveProjectItem(bankItem({ sites: null }))
  const own = await saveMine(ann, { name: '自己的', sites: null })
  await choose(ann, 'bank', anywhere)
  await choose(ann, 'shop', own)
  for (const name of ['tax', 'pin']) {
    for (const id of [anywhere, own]) expect([name, await tryChoose(ann, name, id)]).toEqual([name, 'ok'])
  }
  await read(sendFields('bank', bankFields))
  await read(signIn(ann, 'shop'))
  expect(JSON.parse(last().body)).toMatchObject({ username, password })
})

test('a project’s item without a list of sites is chosen only by whoever filled in what is hidden in it', async () => {
  const w = s.world
  const id = await saveProjectItem(bankItem({ sites: null }))
  await choose(ann, 'bank', id)
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: cy.id })
  try {
    expect((await shown(cy, 'bank')).login?.choices.map((c) => c.id)).not.toContain(id)
    expect(await tryChoose(cy, 'bank', id)).toBe('not_found')
    expect(await code(sendFields('bank', bankFields))).toBe('not_connected')
    // Renaming it keeps what is hidden, and so whose it is.
    const fields = asListed((await stored(id, cy)).fields)
    const about = { projectId: project, ...bankItem({ sites: null, name: '改名' }), secretId: id }
    await w.ok(cy.session, 'secrets.save_project', {
      ...about,
      fields: fields.map((f) => ({ ...f, value: undefined })),
    })
    expect(await tryChoose(cy, 'bank', id)).toBe('not_found')
    // Nor does a choice written down in their name count.
    const by = { fields: bankFields, updatedBy: cy.id, updatedAt: new Date().toISOString() }
    const choice = { nodeId: app, projectId: project, connection: 'bank', holder: 'project' as const }
    w.aina.aina.appLogins.save({ ...choice, url: url(), secretId: id, ...by })
    expect(await code(sendFields('bank', bankFields))).toBe('not_connected')
    expect(site.asked).toEqual([])
  } finally {
    await w.ok(cy.session, 'members.transfer', { projectId: project, userId: ann.id })
  }
})

test('a short content and one that is not English are taken, and one with a line’s end is not', async () => {
  const short = await saveProjectItem(item([hidden('password', '1234'), text('姓名', '王小明')], { name: '很短' }))
  const names = ['password', '姓名']
  const two = { ...declared(), pin: { ...declared().pin, fields: names } } as NonNullable<AppManifest['connect']>
  await declare({ ...written(), pin: { ...written().pin, fields: names } })
  try {
    await choose(ann, 'pin', short)
    await read(sendFields('pin', names, { declared: two }))
    expect(sentFields()).toEqual(['1234', '王小明'])
  } finally {
    await declare(written())
  }
  for (const [kind, value] of [
    [hidden, 'pass\nword'],
    [hidden, 'pass\r\n--boundary'],
    [text, '王\n小明'],
  ] as const) {
    const input = { projectId: project, ...item([kind('欄位', value)], { name: '換行' }) }
    const said = await s.world.invoke(ann.session, 'secrets.save_project', input)
    expect([value, said]).toMatchObject([value, { error: { code: 'invalid', issues: [{ path: 'fields.0.value' }] } }])
  }
})

test('a login as it was sealed before items had fields still goes out', async () => {
  const { aina, paths } = s.world.aina
  const row = aina.secrets.get(shared)
  if (!row) throw new Error('no item')
  const vault = createVault(loadMasterKey(paths.masterKey, {}))
  aina.secrets.save({ ...row, sealed: vault.seal(`login:${shared}`, JSON.stringify([username, password])) })
  await read(signIn(null))
  expect(JSON.parse(last().body)).toMatchObject({ username, password })
})

test('the last uses say which fields went, by the item’s names and without what is in them', async () => {
  const id = await saveProjectItem(bankItem())
  await choose(ann, 'bank', id)
  await read(sendFields('bank', bankFields))
  const { uses } = await stored(id)
  expect(uses).toMatchObject([{ fields: ['身分證字號', '使用者代號', '網銀密碼'] }])
  for (const content of ['A123456789', 'taxpayer-01', 'bank-pass-01']) {
    expect(JSON.stringify(uses)).not.toContain(content)
  }
})

test('a program signs in with `field()`, built and run as an app’s server is, and never holds what it sends', async () => {
  repo.write({
    [`${folder}/server/index.ts`]: `export default {
      async fetch(request, env) {
        const { bank } = env
        const mine = [bank.field('身分證字號'), bank.username, bank.password]
        const headers = { 'content-type': 'application/json' }
        const res = await bank.fetch('/login', { method: 'POST', headers, body: JSON.stringify(mine) })
        return Response.json({ mine, said: await res.text() })
      },
    }`,
  })
  await declare(written())
  await choose(ann, 'bank', await saveProjectItem(bankItem()))
  site.answers((a, socket) => say(socket, a.body))
  const live = (await overview(s.world, ann.session, project, app)).live?.url ?? ''
  const page = await visitor(s, s.world.login(ann.id)).open(live)
  const answer = await s.fetch(new URL(`${page.base}api/sign-in`, s.site).href, {
    method: 'POST',
    headers: { ...says.asking, authorization: `Bearer ${page.meta?.token}` },
  })
  const got = (await answer.json()) as { mine: string[]; said: string }
  expect(sentFields()).toEqual(['A123456789', 'taxpayer-01', 'bank-pass-01'])
  for (const standIn of got.mine) expect(standIn).toMatch(/^[0-9a-f]{32}$/)
  expect(JSON.parse(got.said)).toEqual(['*'.repeat(10), 'taxpayer-01', '*'.repeat(12)])
})

type Answer = { bound: boolean; ready: boolean; lacks: { site: string | null; fields: string[] } | null }
const suggest = (by: TestAgent, name: string, secretId: SecretId, note = '這是平常登入用的') => {
  const input = { projectId: project, nodeId: app, name, secretId, note, reason: '推薦' }
  return s.world.invoke(s.world.agentSession(by), 'apps.suggest_login', input)
}
const suggested = async (by: TestAgent, name: string, secretId: SecretId) => {
  const r = await suggest(by, name, secretId)
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value as Answer
}
/** Members' own agents reach the project only when its owner lets them. */
const memberAgents = (allowed: boolean) =>
  s.world.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed })
const shownSuggestion = async (who: TestUser, name: string) => (await shown(who, name)).login?.suggested ?? null
const forget = async () => {
  await act(ann, 'apps.remove_connection_login', { name: 'tax', whose: 'shared' })
}

test('a suggestion is shown to who decides alone, gives nothing, and choosing clears it', async () => {
  await forget()
  expect(await suggested(agent, 'tax', shared)).toMatchObject({ bound: false, ready: true, lacks: null })
  expect(await shownSuggestion(ann, 'tax')).toMatchObject({
    item: { id: shared, name: '電子發票', username, in: 'project' },
    by: { id: agent.id, name: '助手' },
    note: '這是平常登入用的',
    lacks: null,
  })
  // It is nobody else's to see, and no agent reads this screen at all.
  expect(await shownSuggestion(bo, 'tax')).toBeNull()
  const input = { projectId: project, nodeId: app }
  expect(await s.world.invoke(s.world.agentSession(agent), 'apps.connections', input)).toMatchObject({ ok: false })
  // It is no choice: nothing is sent.
  expect((await shown(ann, 'tax')).login?.state).toBe('none')
  expect(await code(signIn(null))).toBe('not_connected')
  expect(site.asked).toEqual([])
  // A new one takes the place of the old one.
  await suggested(agent, 'tax', mine)
  expect((await shownSuggestion(ann, 'tax'))?.item).toMatchObject({ id: mine, in: 'mine' })
  await choose(ann, 'tax', shared)
  expect(await shownSuggestion(ann, 'tax')).toBeNull()
  expect(s.world.aina.aina.appLogins.suggestion(app, 'tax', 'project')).toBeNull()
  expect(await suggested(agent, 'tax', mine)).toMatchObject({ bound: true, ready: true })
  expect(s.world.aina.aina.appLogins.suggestion(app, 'tax', 'project')).toBeNull()
})

test('for a connection of each person it goes to the agent’s own person', async () => {
  const w = s.world
  w.grant(bo, project, 'develop', ann)
  try {
    await memberAgents(true)
    const bots = w.agent(bo, '博博的助手')
    w.letAgents(bo, project, 'write')
    await suggested(bots, 'shop', his)
    await act(bo, 'apps.remove_connection_login', { name: 'shop', whose: 'mine' })
    await suggested(bots, 'shop', his)
    expect((await shownSuggestion(bo, 'shop'))?.item.id).toBe(his)
    expect(await shownSuggestion(ann, 'shop')).toBeNull()
  } finally {
    w.grant(bo, project, 'use', ann)
    await memberAgents(false)
  }
})

test('an item the agent may not use, or nobody could choose there, does not exist for it', async () => {
  const w = s.world
  await forget()
  // Where ann only uses, so her agent cannot use what is there; and where it could, but it is another project's.
  const theirs = await w.createProject(bo, '博博的專案')
  w.grant(ann, theirs, 'use', bo)
  const inTheirs = { projectId: theirs, ...login({}) }
  const undeveloped = (await w.ok<{ id: SecretId }>(bo.session, 'secrets.save_project', inTheirs)).id
  const elsewhere = await saveShared({ name: '別處' }, await w.createProject(ann, '安安的另一個'))
  const off = await saveMine(ann, { name: '不給', agents: false })
  const key = await saveProjectItem(keyItem({ name: '金鑰', sites: [siteName()], value: 'a-key-0001' }))
  const missing = 'sec_01JEXAMPLE0000000000000000' as SecretId
  const none = await suggest(agent, 'tax', missing)
  expect(none).toMatchObject({ ok: false, error: { code: 'not_found' } })
  for (const id of [his, undeveloped, elsewhere, off, key])
    expect([id, await suggest(agent, 'tax', id)]).toEqual([id, none])
  // What everybody shares is no item of one's own.
  expect(await suggest(agent, 'shop', shared)).toEqual(none)
  // A connection that signs in with nothing is said to be one, whatever item is named.
  expect(await suggest(agent, 'plain', mine)).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(w.aina.aina.appLogins.suggestion(app, 'tax', 'project')).toBeNull()
  // People do not suggest: they choose.
  const input = { projectId: project, nodeId: app, name: 'tax', secretId: shared, note: 'x' }
  expect(await w.invoke(ann.session, 'apps.suggest_login', input)).toMatchObject({ error: { code: 'not_found' } })
})

test('an item that lacks the site or a field is kept and says so, until it is filled in', async () => {
  await forget()
  const away = await saveMine(ann, { name: '別的網站', sites: ['www.example.com'] })
  const lacks = { site: siteName(), fields: [] }
  expect(await suggested(agent, 'tax', away)).toMatchObject({ ready: false, lacks })
  expect((await shownSuggestion(ann, 'tax'))?.lacks).toEqual(lacks)
  expect(await tryChoose(ann, 'tax', away)).toBe('not_found')

  expect(await suggested(agent, 'bank', shared)).toMatchObject({
    ready: false,
    lacks: { site: null, fields: ['身分證字號'] },
  })
  expect((await shownSuggestion(ann, 'bank'))?.lacks).toEqual({ site: null, fields: ['身分證字號'] })
  // Widening where it goes takes what is hidden in it again, as always.
  await s.world.ok(ann.session, 'secrets.save_mine', {
    ...login({ name: '別的網站', sites: ['www.example.com', siteName()] }),
    secretId: away,
  })
  expect((await shownSuggestion(ann, 'tax'))?.lacks).toBeNull()
})

test('a suggestion counts only for what it was made for', async () => {
  await forget()
  await suggested(agent, 'tax', shared)
  try {
    await declare({ ...written(), tax: { ...written().tax, fields: ['password'] } })
    expect(await shownSuggestion(ann, 'tax')).toBeNull()
    const moved = `http://other.test:${site.port}`
    await declare(written(moved))
    expect(await shownSuggestion(ann, 'tax')).toBeNull()
  } finally {
    await declare(written())
  }
  expect(await shownSuggestion(ann, 'tax')).not.toBeNull()

  await s.world.ok(ann.session, 'secrets.delete_project', { projectId: project, secretId: shared })
  expect(s.world.aina.aina.appLogins.suggestion(app, 'tax', 'project')).toBeNull()
})

test('a suggestion goes where choices go: handed over, left, or from a revoked agent', async () => {
  const w = s.world
  const { appLogins } = w.aina.aina
  await forget()
  await suggested(agent, 'tax', shared)
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: cy.id })
  try {
    expect(await shownSuggestion(cy, 'tax')).toBeNull()
    expect(appLogins.suggestion(app, 'tax', 'project')).toBeNull()
  } finally {
    await w.ok(cy.session, 'members.transfer', { projectId: project, userId: ann.id })
  }
  w.grant(bo, project, 'develop', ann)
  await memberAgents(true)
  const bots = w.agent(bo, '要離開的助手')
  await act(bo, 'apps.remove_connection_login', { name: 'shop', whose: 'mine' })
  await suggested(bots, 'shop', his)
  await w.ok(bo.session, 'members.leave', { projectId: project })
  expect(appLogins.suggestion(app, 'shop', bo.id)).toBeNull()
  w.grant(bo, project, 'use', ann)
  await memberAgents(false)

  const gone = w.agent(ann, '要撤銷的助手')
  await suggested(gone, 'tax', mine)
  expect(await shownSuggestion(ann, 'tax')).not.toBeNull()
  w.aina.aina.revokeAgent(gone.id)
  expect(await shownSuggestion(ann, 'tax')).toBeNull()
})

test('deleting the app deletes what it signs in with, and restoring it asks again', async () => {
  const w = s.world
  await suggested(agent, 'bank', shared)
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await w.ok(ann.session, 'tree.delete_node', { projectId: project, basis, nodeId: app })
  const { appLogins } = w.aina.aina
  expect([appLogins.get(app, 'tax', 'project'), appLogins.apps(project)]).toEqual([null, []])
  expect(appLogins.suggestion(app, 'bank', 'project')).toBeNull()
  expect(await code(signIn(null))).toBe('not_agreed')
  // The login itself is the project's, and stays.
  expect(w.aina.aina.secrets.get(shared)).not.toBeNull()
})
