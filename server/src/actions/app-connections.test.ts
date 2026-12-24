import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvAnswer, HeaderList } from '../backend/contract'
import type { Session } from '../core/actor'
import type { AppManifest } from '../core/apps'
import type { ChangeDetail } from '../core/change'
import type { NodeId, ProjectId } from '../core/ids'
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
let repo: Checkout
let folder: string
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

/** The agent pushes an aina.json that connects to these, and the owner puts it live. */
async function declare(connect: object) {
  await publish(s.world, ann, project, app, await pushed(connect))
}
/** The same, not put live: what its build is called. */
async function pushed(connect: object): Promise<string> {
  repo.write({ [`${folder}/aina.json`]: JSON.stringify({ read: [], write: [], connect }) })
  const said = await repo.push('連接')
  if (said.code !== 0) throw new Error(said.out)
  const built = await overview(s.world, ann.session, project, app)
  const version = built.versions[0]
  if (!version || version.live) throw new Error(JSON.stringify(built.latest))
  return version.buildId
}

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

const asDeclared = () => {
  const url = `http://immich.test:${immich.port}`
  return {
    immich: { url, key: 'each', header: 'x-api-key' },
    library: { url, key: 'project', header: 'Authorization', prefix: 'Bearer ', write: true },
    open: { url: `http://moving.test:${immich.port}`, write: true },
  }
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
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await overview(w, ann.session, project, app)).folder
  await declare(asDeclared())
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

test('a key pasted when the screen said it only reads is not used to change anything', async () => {
  const immichAs = declared.immich
  if (!immichAs) throw new Error('declared')
  s.world.aina.aina.appConsents.agree({
    nodeId: app,
    projectId: project,
    kind: 'connect',
    target: 'immich',
    detail: JSON.stringify([immichAs.url, 'each', 'x-api-key', '', true]),
    agreedBy: ann.id,
    at: new Date().toISOString(),
  })
  const writes = { declared: { immich: { ...immichAs, write: true } } }
  expect(await code(call(ann, { method: 'POST', body: 'x' }, writes))).toBe('not_connected')
  await read(call(ann, {}, writes))
  expect(immich.asked.map((a) => a.method)).toEqual(['GET'])
})

test('someone outside the project is not sent with the key that is for everybody in it', async () => {
  const outside = s.world.user('東東')
  expect(await code(call(outside, { connection: 'library' }))).toBe('not_connected')
  expect(immich.asked).toEqual([])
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
        ['Accept', 'application/json; charset=utf-16, text/plain;q=0.5; Charset = "utf-16"'],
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
    accept: 'application/json, text/plain;q=0.5',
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
  const refused: [string, Record<string, string>, number?][] = [
    ['packed', { 'content-encoding': 'gzip' }],
    ['a part of text', { 'content-range': 'bytes 3-6/40' }, 206],
    ['a part of a download', { 'content-type': 'application/octet-stream', 'content-range': 'bytes 3-6/40' }, 206],
    ['a part of a picture written as text', { 'content-type': 'image/svg+xml', 'content-range': 'bytes 3-6/40' }, 206],
    ['a part that does not say so', { 'content-range': 'bytes 3-6/40' }],
    ...['utf-16', 'UTF-16LE', '"utf-32"', 'utf-7', 'ibm037', 'iso-2022-jp', 'x-unheard-of'].map(
      (charset): [string, Record<string, string>] => [charset, { 'content-type': `text/plain; Charset = ${charset}` }],
    ),
  ]
  for (const [what, headers, status] of refused) {
    immich.answers((_a, socket) => say(socket, 'part', headers, status))
    expect([what, await code(call(ann))]).toEqual([what, 'bad_answer'])
  }
  for (const type of ['video/mp4', 'audio/mpeg', 'image/jpeg']) {
    immich.answers((_a, socket) => say(socket, 'part', { 'content-type': type, 'content-range': 'bytes 3-6/40' }, 206))
    expect((await read(call(ann, { headers: [['range', 'bytes=3-6']] }))).status).toBe(206)
  }
  for (const charset of ['utf-8', '"UTF-8"', 'iso-8859-1', 'big5', 'Shift_JIS', 'windows-1252']) {
    immich.answers((_a, socket) => say(socket, 'whole', { 'content-type': `text/plain; charset=${charset}` }))
    expect((await read(call(ann))).text).toBe('whole')
  }
})

test('an answer packed for the way, and not said to be packed itself, is not handed over', async () => {
  const packed = Bun.gzipSync(annKey)
  const inPieces = Buffer.concat([
    Buffer.from(`${packed.length.toString(16)}\r\n`),
    packed,
    Buffer.from('\r\n0\r\n\r\n'),
  ])
  for (const way of ['transfer-encoding: gzip, chunked', 'transfer-encoding: gzip\r\ntransfer-encoding: chunked']) {
    immich.answers((_a, socket) => {
      socket.end(
        Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n${way}\r\n\r\n`), inPieces]),
      )
    })
    expect([way, await code(call(ann))]).toEqual([way, 'bad_answer'])
  }
})

test('text in UTF-16 that does not say so has the key starred all the same', async () => {
  for (const mark of ['', '\ufeff']) {
    immich.answers((a, socket) =>
      say(socket, Buffer.from(`${mark}you sent ${a.headers['x-api-key']}.`, 'utf16le'), {
        'content-type': 'text/plain',
      }),
    )
    const { bytes } = await read(call(ann))
    expect(Buffer.from(bytes).toString('utf16le')).toBe(`${mark}you sent ${'*'.repeat(annKey.length)}.`)
  }
})

test('each message of an answer that goes on arrives when it is sent, not with the next one', async () => {
  let sendNext = () => undefined as undefined
  immich.answers((_a, socket) => {
    socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n')
    let n = 0
    sendNext = () => void socket.write(`data: ${n++}\n\n`) as undefined
  })
  const got = await call(ann)
  if (got.kind !== 'response') throw new Error(JSON.stringify(got))
  const reader = got.body.getReader()
  for (const n of [0, 1, 2]) {
    sendNext()
    expect(Buffer.from((await reader.read()).value ?? []).toString()).toBe(`data: ${n}\n\n`)
  }
  await reader.cancel()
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

test('what is taken back while the request was out counts before anything of the answer is handed over', async () => {
  immich.answers(async (_a, socket) => {
    await act(bo, 'apps.remove_connection_key', { name: 'immich', whose: 'mine' })
    say(socket, 'photos')
  })
  expect(await code(call(bo))).toBe('not_connected')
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

test('whoever leaves the project by themselves takes their key along', async () => {
  await s.world.ok(bo.session, 'members.leave', { projectId: project })
  s.world.grant(bo, project, 'use', ann)
  expect((await shown(bo, 'immich')).yourKey).toBe('none')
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

const moved = () => ({
  ...asDeclared(),
  immich: { url: `http://other.test:${other.port}`, key: 'each', header: 'x-api-key' },
  library: { ...asDeclared().library, url: `http://other.test:${other.port}` },
})

test('an address the agent changed is shown beside the one it was, and no key goes there until it is pasted again', async () => {
  const [from, to] = [`http://immich.test:${immich.port}`, `http://other.test:${other.port}`]
  await declare(moved())
  const now = {
    declared: { immich: { url: to, key: { of: 'each', header: 'x-api-key', prefix: '' }, write: false } },
  } as const
  // Before the owner agrees: what was agreed to last, to the owner and to everybody else.
  for (const who of [ann, bo]) {
    expect(await shown(who, 'immich')).toMatchObject({
      url: to,
      agreed: false,
      agreedBefore: { url: from, write: false },
      yourKey: 'stale',
      keyWasFor: from,
    })
  }
  expect(await shown(cy, 'immich')).toMatchObject({ yourKey: 'none', keyWasFor: null })
  expect(await code(call(ann, {}, now))).toBe('not_agreed')
  // And after: agreeing does not send a key there that was pasted for another address.
  await agree('immich')
  await agree('library')
  for (const who of [ann, bo]) {
    expect(await shown(who, 'immich')).toMatchObject({
      agreed: true,
      agreedBefore: null,
      yourKey: 'stale',
      keyWasFor: from,
    })
    expect(await code(call(who, {}, now))).toBe('not_connected')
  }
  expect(await shown(ann, 'library')).toMatchObject({ sharedKey: 'stale', keyWasFor: from })
  expect(other.asked).toEqual([])
  await paste(bo, 'immich', boKey)
  expect(await shown(bo, 'immich')).toMatchObject({ yourKey: 'set', keyWasFor: null })
  await read(call(bo, {}, now))
  expect(other.asked.map((a) => a.headers['x-api-key'])).toEqual([boKey])
  await declare(asDeclared())
})

test('a key pasted for one address is refused when the declaration changed since the screen was read', async () => {
  const { detail } = await shown(bo, 'immich')
  await declare(moved())
  const input = { projectId: project, nodeId: app, name: 'immich', detail, value: boKey }
  expect(await s.world.invoke(bo.session, 'apps.set_connection_key', input)).toMatchObject({ ok: false })
  await declare(asDeclared())
})

test('each version says what it connects to, and the owner can agree to an earlier one before it goes back live', async () => {
  const [before] = (await overview(s.world, ann.session, project, app)).versions
  await declare(moved())
  await agree('immich')
  const versions = async () => (await overview(s.world, ann.session, project, app)).versions
  const immichOf = async (n: number) => (await versions())[n]?.connects.find((c) => c.name === 'immich')
  expect(await immichOf(0)).toMatchObject({ agreed: true, agreedBefore: null })
  const old = await immichOf(1)
  expect(old).toMatchObject({
    url: declared.immich?.url,
    agreed: false,
    agreedBefore: { url: (await immichOf(0))?.url },
  })
  await act(ann, 'apps.agree_connection', { name: 'immich', detail: old?.detail })
  expect((await immichOf(1))?.agreed).toBe(true)
  await publish(s.world, ann, project, app, before?.buildId ?? '')
  await read(call(ann))
  // No version ever said this one.
  const never = { projectId: project, nodeId: app, name: 'immich', detail: old?.detail.replace('false', 'true') }
  expect(await s.world.invoke(ann.session, 'apps.agree_connection', never)).toMatchObject({ ok: false })
  await declare(asDeclared())
})

test('keys and consent for what is no longer declared are listed to whoever gave them, and can be taken back', async () => {
  type Kept = { kept: string; name: string; url: string; liveUses: boolean }[]
  const kept = async (who: TestUser) => (await act<{ kept: Kept }>(who, 'apps.connections')).kept
  const connects = async (who: TestUser) => (await overview(s.world, who.session, project, app)).connects
  const url = `http://immich.test:${immich.port}`
  expect(await kept(ann)).toEqual([])
  // Declared as something else, a key of the other kind is left over, too.
  await declare({ library: { url, key: 'each', header: 'x-api-key' } })
  const mine = { kept: 'mine', name: 'immich', url, liveUses: false }
  expect(await kept(ann)).toEqual([
    mine,
    { kept: 'shared', name: 'library', url, liveUses: false },
    { kept: 'consent', name: 'immich', url, liveUses: false },
    { kept: 'consent', name: 'open', url: `http://moving.test:${immich.port}`, liveUses: false },
  ])
  expect(await kept(bo)).toEqual([mine])
  expect(await kept(cy)).toEqual([])
  // Nobody but the owner and those who develop it may open the app, and it connects to nothing: a member still can.
  await declare({})
  await openTo(s.world, ann, project, app, 'private')
  expect([await connects(bo), await connects(cy)]).toEqual([true, false])
  await act(bo, 'apps.remove_connection_key', { name: 'immich', whose: 'mine' })
  expect([await kept(bo), await connects(bo)]).toEqual([[], false])
  await act(ann, 'apps.remove_connection_key', { name: 'immich', whose: 'mine' })
  await act(ann, 'apps.remove_connection_key', { name: 'library', whose: 'shared' })
  for (const name of ['immich', 'library', 'open']) await act(ann, 'apps.withdraw_connection', { name })
  expect([await kept(ann), await connects(ann)]).toEqual([[], false])
  // Declared again, it has to be agreed to and pasted again.
  await declare(asDeclared())
  await openTo(s.world, ann, project, app, 'members')
  expect(await shown(bo, 'immich')).toMatchObject({ agreed: false, yourKey: 'none' })
})

test('a key the live version still uses is not listed as one that nothing uses', async () => {
  const url = `http://immich.test:${immich.port}`
  // Each declared the other way round, and not put live yet.
  const build = await pushed({
    immich: { url, key: 'project', header: 'x-api-key' },
    library: { url, key: 'each', header: 'Authorization', prefix: 'Bearer ', write: true },
  })
  const mine = { kept: 'mine' as const, name: 'immich', url, liveUses: true }
  const shared = { kept: 'shared' as const, name: 'library', url, liveUses: true }
  expect((await act(ann, 'apps.connections')).kept).toEqual([mine, shared])
  // A member is shown the live version, where his key is in its place.
  expect((await act(bo, 'apps.connections')).kept).toEqual([])
  await read(call(bo, { connection: 'library' }))
  // Once the owner agrees to the new one, the live version cannot connect with the key any more.
  await agree('library')
  expect((await act(ann, 'apps.connections')).kept).toEqual([mine, { ...shared, liveUses: false }])
  expect(await code(call(bo, { connection: 'library' }))).toBe('not_agreed')
  await publish(s.world, ann, project, app, build)
  expect((await act(bo, 'apps.connections')).kept).toEqual([{ ...mine, liveUses: false }])
  await declare(asDeclared())
})

test('deleting the project ends what is on its way out for it', async () => {
  const w = s.world
  const name = '要刪掉的'
  const gone = await w.createProject(ann, name)
  const node = await createNode(w, ann.session, gone, 'app', '相簿')
  const url = `http://moving.test:${immich.port}`
  w.aina.aina.appConsents.agree({
    ...{ nodeId: node, projectId: gone, kind: 'connect', target: 'open', agreedBy: ann.id },
    detail: JSON.stringify([url, null, null, null, false]),
    at: new Date().toISOString(),
  })
  const arrived = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  // It never answers.
  immich.answers((_a, socket) => {
    socket.on('close', () => closed.resolve())
    arrived.resolve()
  })
  const open = { connection: 'open' }
  const sent = code(
    call(ann, open, { projectId: gone, app: node, declared: { open: { url, key: null, write: false } } }),
  )
  await arrived.promise
  await w.ok(ann.session, 'projects.retire', { projectId: gone })
  await w.ok(ann.session, 'projects.delete', { projectId: gone, name })
  const late = Bun.sleep(5_000).then(() => 'still waiting')
  expect(await Promise.race([sent, late])).toBe('broken')
  await closed.promise
})

type Recorded = {
  changes: { id: string; kind: string; at: string; actor: { name: string }; detail: ChangeDetail | null }[]
}
const history = (session: Session) =>
  s.world.ok<Recorded>(session, 'history.list_changes', { projectId: project, limit: 200 })
const consents = async () =>
  (await history(ann.session)).changes.filter((c) => c.detail?.change === 'app_connections').map((c) => c.detail)

test('the history says which service the owner agreed to and took back, to people only, and nothing of a key', async () => {
  const before = (await consents()).length
  await agree('immich')
  expect(await consents()).toHaveLength(before)
  await act(ann, 'apps.withdraw_connection', { name: 'immich' })
  await act(ann, 'apps.withdraw_connection', { name: 'immich' })
  await agree('immich')
  await paste(bo, 'immich', boKey)
  await act(bo, 'apps.remove_connection_key', { name: 'immich', whose: 'mine' })
  const it = { name: 'immich', host: `immich.test:${immich.port}` }
  const about = { change: 'app_connections', node: app, title: '相簿', how: 'chosen' } as const
  // The newest first.
  expect((await consents()).slice(0, -before)).toEqual([
    { ...about, agreed: [it], withdrawn: [] },
    { ...about, agreed: [], withdrawn: [it] },
  ])
  const mine = await history(ann.session)
  expect(mine.changes[0]).toMatchObject({ actor: { name: '安安' }, detail: { change: 'app_connections' } })
  for (const word of [annKey, boKey, sharedKey, 'x-api-key', 'connection_key']) {
    expect(JSON.stringify(mine)).not.toContain(word)
  }
  // As for the sites an app's pages reach (docs/decisions/46).
  const theirs = JSON.stringify(await history(s.world.agentSession(agent)))
  for (const word of ['app_connections', 'agree_connection', 'immich.test']) expect(theirs).not.toContain(word)
})

test('what people read as the history has the edits, whom an app is open to and what it may reach, and no other event', async () => {
  const input = { projectId: project, limit: 200 }
  const { changes } = await s.world.ok<Recorded>(ann.session, 'history.recent', input)
  const kinds = new Set(changes.filter((c) => c.kind === 'event').map((c) => c.detail?.change))
  expect([...kinds].sort()).toEqual(['app_access', 'app_connections'])
  expect(changes.some((c) => c.kind === 'content')).toBe(true)
  expect((await history(ann.session)).changes.map((c) => c.detail?.change)).toContain('created')
  // Newest first, as one list.
  expect(changes.map((c) => c.at)).toEqual(
    changes
      .map((c) => c.at)
      .sort()
      .reverse(),
  )
  expect(await s.world.invoke(s.world.agentSession(agent), 'history.recent', input)).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  // Asked for as an undo, there is nothing to take back.
  const consent = changes.find((c) => c.detail?.change === 'app_connections')
  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  const undone = await s.world.invoke(ann.session, 'history.undo', { projectId: project, basis, changeId: consent?.id })
  expect(undone.ok).toBe(false)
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
  const at = (host: string) => `${host}:${immich.port}`
  expect((await consents())[0]).toMatchObject({
    ...{ title: '相簿', how: 'deleted', agreed: [] },
    withdrawn: [
      { name: 'immich', host: at('immich.test') },
      { name: 'library', host: at('immich.test') },
      { name: 'open', host: at('moving.test') },
    ],
  })
})
