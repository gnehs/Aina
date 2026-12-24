import { afterEach, expect, test } from 'bun:test'
import { connect } from 'node:net'
import { join } from 'node:path'
import { bytesOf } from '../testing/files'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { isUpload } from './body'

afterEach(cleanupTempDirs)

const MiB = 1024 * 1024
const site = 'http://localhost:3000'

test('an upload is known by its address, so main.ts gives it longer: from Aina, by a link and from an app', () => {
  const is = (path: string, method = 'PUT') => isUpload(new Request(`${site}${path}`, { method }))
  for (const path of [
    '/api/files/uploads/pj_1/up_1?offset=0',
    '/api/files/put/pj_1/up_1/secret',
    '/app/photos/_aina/uploads/up_1?offset=0',
    '/app/photos/preview/3/_aina/uploads/up_1',
  ]) {
    expect([path, is(path)]).toEqual([path, true])
    expect([path, is(path, 'POST')]).toEqual([path, false])
  }
  for (const path of ['/app/photos/uploads/up_1', '/app/photos/_aina/api/files.upload', '/app/_aina/uploads/up_1']) {
    expect([path, is(path)]).toEqual([path, false])
  }
})

function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const cookie = `aina_login=${w.login(ann.id)}`
  const token = w.agentToken(w.agent(ann, 'Rakazo'))
  const app = w.aina.http()
  /** Sends `total` bytes without saying how many, and counts what the server took. */
  async function send(path: string, headers: Record<string, string>, total: number, piece: Uint8Array) {
    let taken = 0
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (taken >= total) return c.close()
          c.enqueue(piece.slice())
          taken += piece.length
        },
      },
      { highWaterMark: 0 },
    )
    const res = await app.request(`${site}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    })
    return { status: res.status, taken }
  }
  return { w, app, cookie, token, send }
}

test('a request refused for its Host, Origin or login has none of its body read', async () => {
  const { w, send } = setup()
  const piece = new Uint8Array(MiB)
  for (const [path, headers, status] of [
    ['/api/actions/account.me', { origin: site, host: 'evil.example' }, 403],
    ['/api/actions/account.me', { origin: 'https://evil.example' }, 403],
    ['/auth/password', { origin: 'https://evil.example' }, 403],
    ['/api/actions/account.me', { origin: site }, 401],
    ['/mcp', { origin: site }, 401],
    ['/scim/v2/Users', { authorization: 'Bearer wrong' }, 401],
    ['/nowhere', { origin: site }, 404],
  ] as const) {
    expect({ path, ...(await send(path, headers, 200 * MiB, piece)) }).toEqual({ path, status, taken: 0 })
  }
  w.close()
})

test('routes anyone can reach take 1 MiB, and stop reading there', async () => {
  const { w, app, send } = setup()
  const piece = new Uint8Array(64 * 1024)
  for (const path of [
    '/auth/password',
    '/auth/passkey',
    '/auth/sso/start',
    '/auth/invite/x',
    '/auth/reset/x/passkey',
  ]) {
    const { status, taken } = await send(path, { origin: site }, 200 * MiB, piece)
    expect({ path, status, over: taken - MiB }).toEqual({ path, status: 413, over: piece.length })
  }
  expect((await send('/auth/password', { origin: site }, MiB, piece)).status).toBe(401)
  const declared = (length: number) =>
    app.request(`${site}/auth/password`, {
      method: 'POST',
      headers: { origin: site, 'content-length': String(length) },
      body: '{}',
    })
  expect((await declared(MiB + 1)).status).toBe(413)
  expect((await declared(MiB)).status).toBe(401)
  w.close()
})

test('a logged-in request takes 128 MiB; MCP takes the 4 MiB its SDK takes', async () => {
  const { w, app, cookie, token, send } = setup()
  const piece = new Uint8Array(MiB)
  const web = { origin: site, cookie }
  expect(await send('/api/actions/account.me', web, 500 * MiB, piece)).toEqual({ status: 413, taken: 129 * MiB })
  const agent = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }
  expect(await send('/mcp', agent, 500 * MiB, piece)).toEqual({ status: 413, taken: 5 * MiB })
  const declared = await app.request(`${site}/api/actions/account.me`, {
    method: 'POST',
    headers: { ...web, 'content-length': String(128 * MiB + 1) },
    body: '{}',
  })
  expect(declared.status).toBe(413)
  w.close()
})

test('a body arriving one byte at a time is put together again', async () => {
  const { w, app, cookie } = setup()
  const letters = bytesOf(JSON.stringify({ displayName: '小安安' }))
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const b of letters) c.enqueue(new Uint8Array([b]))
      c.close()
    },
  })
  const res = await app.request(`${site}/api/actions/account.update_profile`, {
    method: 'POST',
    headers: { origin: site, cookie },
    body,
  })
  expect(await res.json()).toMatchObject({ ok: true, value: { displayName: '小安安' } })
  w.close()
})

test('the running server answers a request it refuses without waiting for its body', async () => {
  await using server = Bun.spawn(['bun', join(import.meta.dir, '..', 'main.ts')], {
    env: { ...process.env, AINA_LANGUAGE: 'zh-TW', AINA_DATA: tempDir('aina-main'), PORT: '0', AINA_ORIGIN: site },
    stdout: 'pipe',
  })
  let port = 0
  let printed = ''
  const reader = server.stdout.getReader()
  while (port === 0) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`main.ts stopped: ${printed}`)
    printed += new TextDecoder().decode(value)
    port = Number(printed.match(/listening on http:\/\/localhost:(\d+)/)?.[1] ?? 0)
  }
  const answerTo = (headers: string) =>
    new Promise<string>((resolve) => {
      const socket = connect(port, '127.0.0.1')
      const settle = (answer: string) => {
        clearTimeout(waited)
        socket.destroy()
        resolve(answer)
      }
      const waited = setTimeout(() => settle('no answer'), 1000)
      socket.on('data', (d) => settle(d.toString().split(' ')[1] ?? ''))
      const head = `POST /api/actions/account.me HTTP/1.1\r\n${headers}\r\ntransfer-encoding: chunked`
      socket.write(`${head}\r\n\r\n1\r\nx\r\n`)
    })
  const answers = [
    await answerTo('host: evil.example'),
    await answerTo('host: localhost:3000\r\norigin: https://evil.example'),
    await answerTo(`host: localhost:3000\r\norigin: ${site}`),
  ]
  expect(answers).toEqual(['403', '403', '401'])
})
