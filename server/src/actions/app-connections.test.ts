import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvAnswer, HeaderList } from '../backend/contract'
import type { AppManifest } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
import { mayBeOpened } from '../programs/address'
import { checkout, createNode, openTo, overview, publish, type ServedWorld, serveWorld } from '../testing/apps'
import { type FakeService, fakeService, say } from '../testing/fake-service'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'
import type { ConnectCaller, createAppConnections } from './app-connections'

setDefaultTimeout(30_000)

const annKey = 'ann-Key/7f3a+9c1e&d24b88'
const boKey = 'bo-key-55aa66bb77cc88dd'
const sharedKey = 'shared-key-0011223344556677'

let s: ServedWorld
let immich: FakeService
let other: FakeService
let ann: TestUser
let bo: TestUser
let cy: TestUser
let agent: TestAgent
let project: ProjectId
let app: NodeId
let declared: NonNullable<AppManifest['connect']>
/** Where each name leads, by test. */
let dns: Record<string, readonly string[]>

type Screen = ReturnType<ReturnType<typeof createAppConnections>['list']>
const act = <T = Screen>(who: TestUser, action: string, input: object = {}) =>
  s.world.ok<T>(who.session, action, { projectId: project, nodeId: app, ...input })
const shown = async (who: TestUser, name: string) => {
  const found = (await act(who, 'apps.connections')).connections.find((c) => c.name === name)
  if (!found) throw new Error(`no connection ${name}`)
  return found
}
const agree = async (name: string) =>
  act(ann, 'apps.agree_connection', { name, detail: (await shown(ann, name)).detail })
const paste = async (who: TestUser, name: string, value: string) =>
  act(who, 'apps.set_connection_key', { name, detail: (await shown(who, name)).detail, value })

const callerOf = (person: TestUser | null, more: Partial<ConnectCaller> = {}): ConnectCaller => ({
  projectId: project,
  app,
  person: person?.id ?? null,
  declared,
  mode: 'live',
  ...more,
})
type Call = { connection?: string; method?: string; path?: string; headers?: HeaderList; body?: string }
const call = (
  person: TestUser | null,
  { connection = 'immich', method = 'GET', path = '/api/albums', headers = [], body }: Call = {},
  more: Partial<ConnectCaller> = {},
) =>
  s.world.aina.appConnections.send(
    callerOf(person, more),
    { kind: 'connect', connection, method, path, headers, body: body === undefined ? null : Buffer.from(body) },
    new AbortController().signal,
  )
async function read(answer: Promise<EnvAnswer>) {
  const got = await answer
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  const bytes = new Uint8Array(await new Response(got.body).arrayBuffer())
  return { status: got.status, headers: Object.fromEntries(got.headers), bytes, text: Buffer.from(bytes).toString() }
}
const code = async (answer: Promise<EnvAnswer>) => {
  const got = await answer
  return got.kind === 'failed' ? got.code : got.kind
}

beforeAll(async () => {
  immich = await fakeService()
  other = await fakeService()
  dns = {}
  s = serveWorld({
    // Loopback stands for the network inside: a test has no other. Everything else is judged as it is.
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
  w.grant(bo, project, 'use', ann)
  w.grant(cy, project, 'use', ann)
  agent = w.agent(ann, '助手')
  app = await createNode(w, ann.session, project, 'app', '相簿')
  for (const host of ['immich.test', 'other.test', 'moving.test']) {
    await w.ok(ann.session, 'admin.open_address', {
      host,
      ports: [],
      browser: false,
      terminal: false,
      automation: true,
    })
  }
  const url = `http://immich.test:${immich.port}`
  const repo = await checkout(s, project, w.agentToken(agent))
  const folder = (await overview(w, ann.session, project, app)).folder
  repo.write({
    [`${folder}/aina.json`]: JSON.stringify({
      read: [],
      write: [],
      connect: {
        immich: { url, key: 'each', header: 'x-api-key' },
        library: { url, key: 'project', header: 'Authorization', prefix: 'Bearer ', write: true },
        open: { url: `http://moving.test:${immich.port}`, write: true },
      },
    }),
  })
  const pushed = await repo.push('連接')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const built = await overview(w, ann.session, project, app)
  const version = built.versions[0]
  if (!version) throw new Error(JSON.stringify(built.latest))
  await publish(w, ann, project, app, version.buildId)
  await openTo(w, ann, project, app, 'members')
  declared = {
    immich: { url, key: { of: 'each', header: 'x-api-key', prefix: '' }, write: false },
    library: { url, key: { of: 'project', header: 'authorization', prefix: 'Bearer ' }, write: true },
    open: { url: `http://moving.test:${immich.port}`, key: null, write: true },
  }
})

afterAll(async () => {
  await s.close()
  immich.stop()
  other.stop()
  cleanupTempDirs()
})

beforeEach(async () => {
  dns = {}
  immich.asked.length = 0
  other.asked.length = 0
  immich.answers((_a, socket) => say(socket, 'ok'))
  for (const name of ['immich', 'library', 'open']) await agree(name)
  await paste(ann, 'immich', annKey)
  await paste(bo, 'immich', boKey)
  await paste(ann, 'library', sharedKey)
})

test('each person is sent with their own key, and one without gets not_connected, never another’s', async () => {
  await read(call(ann))
  await read(call(bo))
  expect(immich.asked.map((a) => a.headers['x-api-key'])).toEqual([annKey, boKey])
  expect(await code(call(cy))).toBe('not_connected')
  expect(await code(call(null))).toBe('not_connected')
  // The project's key is for everybody who opens the app, and for the schedules and webhooks that have no person.
  await read(call(cy, { connection: 'library' }))
  await read(call(null, { connection: 'library' }))
  expect(immich.asked.slice(2).map((a) => a.headers.authorization)).toEqual(Array(2).fill(`Bearer ${sharedKey}`))
})

test('the screen says whose key is there, and no answer of any action holds one', async () => {
  expect((await shown(bo, 'immich')).yourKey).toBe('set')
  expect((await shown(cy, 'immich')).yourKey).toBe('none')
  expect((await shown(cy, 'library')).sharedKey).toBe('set')
  const all = [await act(ann, 'apps.connections'), await paste(bo, 'immich', boKey)]
  for (const key of [annKey, boKey, sharedKey]) expect(JSON.stringify(all)).not.toContain(key)
})

test('consent is for the address, the kind of key, the header, its prefix and whether it writes', async () => {
  const url = `http://other.test:${other.port}`
  const changed = [
    { url },
    { key: { of: 'project', header: 'x-api-key', prefix: '' } },
    { key: { of: 'each', header: 'x-other', prefix: '' } },
    { key: { of: 'each', header: 'x-api-key', prefix: 'Token ' } },
    { key: null },
    { write: true },
  ] as const
  const immichAs = declared.immich
  if (!immichAs) throw new Error('declared')
  for (const change of changed) {
    const now = { ...declared, immich: { ...immichAs, ...change } }
    expect([change, await code(call(ann, {}, { declared: now }))]).toEqual([change, 'not_agreed'])
  }
  await act(ann, 'apps.withdraw_connection', { name: 'immich' })
  expect(await code(call(ann))).toBe('not_agreed')
  expect([...immich.asked, ...other.asked]).toEqual([])
})

test('a key stays with the address it was pasted for, even once the owner agrees to another', async () => {
  const immichAs = declared.immich
  if (!immichAs) throw new Error('declared')
  const moved = { ...immichAs, url: `http://other.test:${other.port}` }
  s.world.aina.aina.appConsents.agree({
    nodeId: app,
    projectId: project,
    kind: 'connect',
    target: 'immich',
    detail: JSON.stringify([moved.url, 'each', 'x-api-key', '', false]),
    agreedBy: ann.id,
    at: new Date().toISOString(),
  })
  expect(await code(call(ann, {}, { declared: { immich: moved } }))).toBe('not_connected')
  expect(other.asked).toEqual([])
})

test('only the owner agrees and pastes the shared key, and no agent does any of it', async () => {
  const detail = (await shown(ann, 'immich')).detail
  const project_ = { projectId: project, nodeId: app, name: 'immich', detail }
  expect(await s.world.invoke(bo.session, 'apps.agree_connection', project_)).toMatchObject({ ok: false })
  const library = (await shown(bo, 'library')).detail
  expect(
    await s.world.invoke(bo.session, 'apps.set_connection_key', {
      ...project_,
      name: 'library',
      detail: library,
      value: boKey,
    }),
  ).toMatchObject({ ok: false, error: { code: 'not_found' } })
  const theirs = s.world.agentSession(agent)
  for (const [action, input] of [
    ['apps.connections', { projectId: project, nodeId: app }],
    ['apps.agree_connection', project_],
    ['apps.withdraw_connection', { projectId: project, nodeId: app, name: 'immich' }],
    ['apps.set_connection_key', { ...project_, value: boKey }],
    ['apps.remove_connection_key', { projectId: project, nodeId: app, name: 'immich', whose: 'mine' }],
  ] as const) {
    const answer = await s.world.invoke(theirs, action, { ...input, reason: '測試' })
    expect([action, answer]).toMatchObject([action, { ok: false, error: { code: 'not_found' } }])
  }
})

test('read only, a preview and development send GET and HEAD, with the person’s key all the same', async () => {
  for (const [more, connection] of [
    [{}, 'immich'],
    [{ mode: 'preview' }, 'library'],
    [{ mode: 'dev' }, 'library'],
  ] as const) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'delete']) {
      expect(await code(call(ann, { connection, method, body: 'x' }, more))).toBe('read_only')
    }
    await read(call(ann, { connection, method: 'HEAD' }, more))
  }
  expect(immich.asked.map((a) => a.method)).toEqual(['HEAD', 'HEAD', 'HEAD'])
  expect(await code(call(ann, { method: 'TRACE' }))).toBe('bad_request')
  await read(call(ann, { connection: 'library', method: 'POST', body: '{"a":1}' }))
  expect(immich.asked.at(-1)).toMatchObject({ method: 'POST', body: '{"a":1}' })
})

test('a path cannot lead anywhere but below the declared address', async () => {
  const elsewhere = `other.test:${other.port}`
  for (const path of [
    `//${elsewhere}/x`,
    `\\\\${elsewhere}/x`,
    `/\\${elsewhere}/x`,
    `http://${elsewhere}/x`,
    `@${elsewhere}/x`,
    `:${other.port}/x`,
    '/a/../b',
    '/a/%2e%2E/b',
    '/a/./b',
    `/\t/${elsewhere}/x`,
    '/a#b',
    'x',
    '',
  ]) {
    expect([path, await code(call(ann, { path }))]).toEqual([path, 'bad_request'])
  }
  expect(immich.asked).toEqual([])
  // These stay below it: the address's `@` and dots inside a name mean nothing to a parser there.
  await read(call(ann, { path: `/@${elsewhere}/x?to=//${elsewhere}&v=..` }))
  expect(immich.asked.map((a) => a.headers.host)).toEqual([`immich.test:${immich.port}`])
  expect(other.asked).toEqual([])
})

test('a redirect is followed only to the same address, so the key goes nowhere else', async () => {
  immich.answers((a, socket) =>
    a.path === '/there' ? say(socket, 'there') : say(socket, '', { location: '/there' }, 302),
  )
  expect((await read(call(ann))).text).toBe('there')
  for (const location of [
    `http://other.test:${other.port}/x`,
    `//other.test:${other.port}/x`,
    `http://immich.test:${other.port}/x`,
    `https://immich.test:${immich.port}/x`,
    'http://169.254.169.254/latest',
  ]) {
    immich.answers((_a, socket) => say(socket, '', { location }, 307))
    expect([location, await code(call(ann))]).toEqual([location, 'redirect_refused'])
  }
  expect(other.asked).toEqual([])
})

test('a name is judged by the address it leads to now, and that address is the one connected to', async () => {
  const open = { connection: 'open' }
  await read(call(ann, open))
  dns['moving.test'] = ['169.254.169.254']
  expect(await code(call(ann, open))).toBe('address_never')
  dns['moving.test'] = ['127.0.0.1', '169.254.169.254']
  expect(await code(call(ann, open))).toBe('address_never')
  expect(immich.asked).toHaveLength(1)
  // Inside the network and no longer opened.
  const { addresses } = await s.world.ok<{ addresses: { id: string; host: string }[] }>(
    ann.session,
    'admin.list_open_addresses',
    {},
  )
  const moving = addresses.find((a) => a.host === 'moving.test')
  await s.world.ok(ann.session, 'admin.close_address', { addressId: moving?.id })
  dns['moving.test'] = ['192.168.1.20']
  expect(await code(call(ann, open))).toBe('address_not_opened')
  await s.world.ok(ann.session, 'admin.open_address', {
    host: 'moving.test',
    ports: [],
    browser: false,
    terminal: false,
    automation: true,
  })
})

test('the program’s headers never replace the key or the host, and cannot turn a read into a write', async () => {
  await read(
    call(ann, {
      headers: [
        ['X-API-KEY', 'mine'],
        ['Host', 'other.test'],
        ['x-http-method-override', 'DELETE'],
        ['X-Method-Override', 'DELETE'],
        ['Accept-Encoding', 'gzip'],
        ['Accept-Charset', 'utf-16'],
        ['Content-Length', '999'],
        ['Transfer-Encoding', 'chunked'],
        ['Proxy-Authorization', 'x'],
        ['x-mine', '1'],
      ],
    }),
  )
  const { headers } = immich.asked[0] ?? { headers: {} as Record<string, string> }
  expect(headers).toEqual({
    'user-agent': 'Aina',
    'x-mine': '1',
    'x-api-key': annKey,
    host: `immich.test:${immich.port}`,
    connection: 'close',
    'accept-encoding': 'identity',
  })
  expect(await code(call(ann, { headers: [['x-a', 'line\r\nx-api-key: mine']] }))).toBe('bad_request')
})

/** The ways a service writes back what it was sent. */
const writtenAs = (key: string) => [
  key,
  encodeURIComponent(key),
  JSON.stringify({ key }),
  JSON.stringify({ key }).replaceAll('/', '\\/').replaceAll('&', '\\u0026'),
  Buffer.from(key).toString('base64'),
  Buffer.from(`x-api-key: ${key}\r\n`).toString('base64'),
  Buffer.from(key).toString('base64url'),
  Buffer.from(key).toString('hex').toUpperCase(),
  new URLSearchParams({ key }).toString(),
]
/** Nothing of the key is left to be read out of it. */
function expectNoKey(said: string, key: string) {
  for (const way of writtenAs(key)) {
    const telling = way.startsWith('{') ? way.slice(8, -2) : way.replace(/^key=/, '')
    expect(said).not.toContain(telling)
  }
}

test('an answer that writes the key back comes out with stars, however the network cuts it', async () => {
  const said = `${writtenAs(annKey).join(' | ')} | end`
  for (const size of [1, 7, 13, 64, said.length]) {
    immich.answers(async (_a, socket) => {
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: ${said.length}\r\n\r\n`)
      for (let at = 0; at < said.length; at += size) {
        socket.write(said.slice(at, at + size))
        if (size > 1) await Bun.sleep(1)
      }
      socket.end()
    })
    const got = await read(call(ann))
    expect(got.text).toHaveLength(said.length)
    expect(got.text).toEndWith(' | end')
    expectNoKey(got.text, annKey)
  }
})

test('the headers of an answer are starred too, and nothing that signs anyone in comes through', async () => {
  immich.answers((a, socket) =>
    say(socket, 'ok', {
      etag: a.headers['x-api-key'] ?? '',
      location: `/at?k=${encodeURIComponent(a.headers['x-api-key'] ?? '')}`,
      'x-api-key': a.headers['x-api-key'] ?? '',
      'set-cookie': `session=${a.headers['x-api-key']}`,
      'www-authenticate': 'Bearer',
    }),
  )
  const { headers } = await read(call(ann))
  expect(Object.keys(headers).sort()).toEqual(['content-length', 'content-type', 'etag', 'location'])
  expectNoKey(JSON.stringify(headers), annKey)
})

test('bytes that are not the key arrive as they were', async () => {
  const picture = crypto.getRandomValues(new Uint8Array(60_000))
  immich.answers((_a, socket) => say(socket, picture, { 'content-type': 'image/jpeg' }))
  expect((await read(call(ann))).bytes).toEqual(picture)
})

test('an answer aina could not search is not handed over', async () => {
  immich.answers((_a, socket) => say(socket, Bun.gzipSync('x'), { 'content-encoding': 'gzip' }))
  expect(await code(call(ann))).toBe('bad_answer')
  immich.answers((_a, socket) => say(socket, 'part', { 'content-range': 'bytes 3-6/40' }, 206))
  expect(await code(call(ann, { headers: [['range', 'bytes=3-6']] }))).toBe('bad_answer')
  immich.answers((_a, socket) =>
    say(socket, 'part', { 'content-type': 'video/mp4', 'content-range': 'bytes 3-6/40' }, 206),
  )
  expect((await read(call(ann, { headers: [['range', 'bytes=3-6']] }))).status).toBe(206)
})

test('an answer that breaks off is an error to whoever reads it, not a short answer', async () => {
  for (const head of ['content-length: 100', 'transfer-encoding: chunked']) {
    immich.answers(async (_a, socket) => {
      socket.write(`HTTP/1.1 200 OK\r\n${head}\r\n\r\n${head.startsWith('transfer') ? '5\r\nhello\r\n' : 'hello'}`)
      await Bun.sleep(50)
      socket.end()
    })
    const got = await call(ann)
    if (got.kind !== 'response') throw new Error(JSON.stringify(got))
    await expect(new Response(got.body).text()).rejects.toThrow()
  }
})

test('a service that stops sending does not hold the program forever', async () => {
  immich.answers((_a, socket) => {
    socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 100\r\n\r\nhello')
  })
  const got = await call(ann)
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  await expect(new Response(got.body).text()).rejects.toThrow()
})

test('what is taken back while an answer comes in ends it', async () => {
  immich.answers((_a, socket) => {
    socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ntransfer-encoding: chunked\r\n\r\n')
    const more = setInterval(() => socket.write(`40\r\n${'.'.repeat(64)}\r\n`), 20)
    socket.on('close', () => clearInterval(more))
  })
  const got = await call(bo)
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  const reader = got.body.getReader()
  await reader.read()
  await act(bo, 'apps.remove_connection_key', { name: 'immich', whose: 'mine' })
  const rest = async () => {
    for (;;) if ((await reader.read()).done) return 'finished'
  }
  await expect(rest()).rejects.toThrow()
})

test('the key is in no file of the data folder, in none of its ways of being written, restore points included', async () => {
  immich.answers((a, socket) => say(socket, a.headers['x-api-key'] ?? ''))
  await read(call(ann))
  await s.world.ok(ann.session, 'timemachine.create_restore_point', { projectId: project, name: '貼過金鑰之後' })
  const files = (readdirSync(s.world.dir, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
  expect(files.some((f) => f.endsWith('points.db'))).toBe(true)
  expect(files.some((f) => f.endsWith('log.db'))).toBe(true)
  for (const file of files) {
    const bytes = readFileSync(file)
    for (const key of [annKey, boKey, sharedKey]) {
      for (const way of [key, Buffer.from(key).toString('base64'), Buffer.from(key).toString('hex')]) {
        expect([file, bytes.includes(way)]).toEqual([file, false])
      }
    }
  }
})

test('leaving the project removes a person’s key; being disabled stops it; neither is undone by coming back', async () => {
  s.world.aina.aina.disableUser(bo.id, 'admin')
  expect(await code(call(bo))).toBe('not_connected')
  s.world.aina.aina.enableUser(bo.id)
  await read(call(bo))
  await s.world.ok(ann.session, 'members.remove', { projectId: project, userId: bo.id })
  expect(await code(call(bo))).toBe('not_connected')
  s.world.grant(bo, project, 'use', ann)
  expect(await code(call(bo))).toBe('not_connected')
})

test('an archived project calls nothing, and calls again once it is taken out', async () => {
  await s.world.ok(ann.session, 'projects.retire', { projectId: project })
  expect(await code(call(ann))).toBe('not_connected')
  await s.world.ok(ann.session, 'projects.activate', { projectId: project })
  await read(call(ann))
})

test('a project that changes hands loses its consent and its shared key; each person keeps their own', async () => {
  await s.world.ok(ann.session, 'members.transfer', { projectId: project, userId: cy.id })
  expect(await code(call(ann))).toBe('not_agreed')
  await act(cy, 'apps.agree_connection', { name: 'library', detail: (await shown(cy, 'library')).detail })
  await act(cy, 'apps.agree_connection', { name: 'immich', detail: (await shown(cy, 'immich')).detail })
  expect(await code(call(cy, { connection: 'library' }))).toBe('not_connected')
  expect((await shown(ann, 'immich')).yourKey).toBe('set')
  await s.world.ok(cy.session, 'members.transfer', { projectId: project, userId: ann.id })
})

test('deleting the app deletes its keys, and restoring it asks again', async () => {
  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await s.world.ok(ann.session, 'tree.delete_node', { projectId: project, basis, nodeId: app })
  const keys = s.world.aina.aina.appKeys
  expect([keys.get(app, 'immich', ann.id), keys.get(app, 'library', 'project'), keys.apps(project)]).toEqual([
    null,
    null,
    [],
  ])
  expect(await code(call(ann))).toBe('not_agreed')
})
