import { afterEach, expect, test } from 'bun:test'
import { type AddressInfo, createServer } from 'node:net'
import type { OpenedAddress } from '../core/reach'
import { createReceiver, type Receiver } from '../testing/receiver'
import { createMask } from './mask'
import { createOutbound, type OutRequest } from './outbound'

const running: Receiver[] = []
afterEach(() => {
  for (const r of running.splice(0)) r.stop()
})
function receiver() {
  const r = createReceiver()
  running.push(r)
  return r
}
const get = (url: string, more: Partial<OutRequest> = {}): OutRequest => ({
  ...{ method: 'GET', url, headers: {}, body: null, secret: null, mask: null, follow: true },
  stop: new AbortController().signal,
  mayGo: () => true,
  ...more,
})
/** Names lead where the test says. Nothing here leaves this machine: what is public must be refused first. */
const outbound = (dns: Record<string, string>, more: Partial<Parameters<typeof createOutbound>[0]> = {}) =>
  createOutbound({
    own: [{ host: 'aina.example.com', port: 443 }],
    allowPrivate: [],
    opened: () => [],
    resolve: async (h) => (dns[h] ? [dns[h]] : [h]),
    ...more,
  })

test('not knowing every address of Aina’s, nothing goes out, and it says why', async () => {
  const { send, learn } = outbound({}, { own: [] })
  expect(await send(get('https://example.com/'))).toMatchObject({ problem: 'aina_unknown', reached: false })
  learn([{ host: 'aina.example.com', port: 443 }])
  expect(await send(get('https://aina.example.com/'))).toMatchObject({ problem: 'address_never' })
  learn([])
  expect(await send(get('https://example.com/'))).toMatchObject({ problem: 'aina_unknown', reached: false })
})

test('this machine, the network inside, cloud metadata and aina itself are out of reach, by address and by name', async () => {
  const { send } = outbound({
    'local.example.com': '127.0.0.1',
    'inside.example.com': '192.168.1.20',
    'meta.example.com': '169.254.169.254',
    'six.example.com': '::ffff:127.0.0.1',
  })
  for (const [url, problem] of [
    ['http://127.0.0.1:3000/', 'address_never'],
    ['http://2130706433/', 'address_never'],
    ['http://[::1]/', 'address_never'],
    ['http://169.254.169.254/latest/meta-data/', 'address_never'],
    ['http://local.example.com/', 'address_never'],
    ['http://six.example.com/', 'address_never'],
    ['http://meta.example.com/', 'address_never'],
    ['https://aina.example.com/', 'address_never'],
    ['http://192.168.1.20/', 'address_not_opened'],
    ['https://inside.example.com/', 'address_not_opened'],
    ['ftp://example.com/', 'bad_url'],
    ['https://user:pass@example.com/', 'bad_url'],
  ] as const) {
    expect([url, await send(get(url))]).toMatchObject([url, { ok: false, problem, reached: false }])
  }
})

test('the name that stands for aina inside a work folder is closed here, wherever it leads and whatever is opened', async () => {
  const r = receiver()
  const asked: string[] = []
  const { send, neverTo } = outbound(
    {},
    {
      resolve: async (h) => {
        asked.push(h)
        return ['127.0.0.1']
      },
      opened: () => ['aina.internal', 'nas.example.com'].map((host) => ({ host, ports: [] })),
      mayOpen: () => true,
    },
  )
  const door = r.url('/app.git/info/refs', 'aina.internal')
  for (const url of ['http://aina.internal/', 'https://AINA.internal./npm/x', door]) {
    expect([url, await send(get(url))]).toMatchObject([url, { ok: false, problem: 'address_never', reached: false }])
  }
  expect(neverTo({ host: 'aina.internal', port: 80 })).toBe(true)
  r.answers(() => new Response('', { status: 302, headers: { location: door } }))
  expect(await send(get(r.url('/a', 'nas.example.com')))).toMatchObject({ ok: false, problem: 'address_never' })
  expect(asked).toContain('nas.example.com')
  expect(asked).not.toContain('aina.internal')
  expect(r.received.map((v) => v.path)).toEqual(['/a'])
})

test('an address an admin opened is reached, and a redirect is checked like the first address', async () => {
  const r = receiver()
  const opened: OpenedAddress[] = [{ host: '127.0.0.1', ports: [r.port] }]
  // Tests have only loopback, so here it stands for a machine inside the network.
  const { send } = outbound(
    { 'nas.example.com': '127.0.0.1' },
    { opened: () => opened, mayOpen: (a) => a === '127.0.0.1' },
  )
  expect(await send(get(r.url('/a')))).toMatchObject({ ok: true, status: 200, text: 'ok' })
  for (const [to, problem] of [
    ['http://169.254.169.254/', 'address_never'],
    ['http://127.0.0.1:1/', 'address_not_opened'],
    ['file:///etc/passwd', 'redirect_refused'],
  ] as const) {
    r.answers(() => new Response('', { status: 302, headers: { location: to } }))
    expect([to, await send(get(r.url('/a')))]).toMatchObject([to, { ok: false, problem }])
  }
  r.answers(() => new Response('', { status: 302, headers: { location: '/a' } }))
  expect(await send(get(r.url('/a')))).toMatchObject({ problem: 'too_many_redirects' })
  opened.length = 0
  expect(await send(get(r.url('/a')))).toMatchObject({ problem: 'address_not_opened' })
})

test('a header the caller wrote follows a redirect within one origin, but never to another', async () => {
  const r = receiver()
  // Both names are one loopback server, so the two origins differ only by host — enough for URL.origin.
  const { send } = outbound(
    { 'one.example.com': '127.0.0.1', 'two.example.com': '127.0.0.1' },
    { opened: () => [{ host: '127.0.0.1', ports: [r.port] }], mayOpen: (a) => a === '127.0.0.1' },
  )
  const headers = { 'x-api-key': 'what-the-caller-set' }
  const leadTo = (url: string) => (got: { path: string }) =>
    got.path === '/start' ? new Response('', { status: 302, headers: { location: url } }) : new Response('ok')

  // Same origin: the header is carried on.
  r.answers(leadTo(r.url('/same', 'one.example.com')))
  await send(get(r.url('/start', 'one.example.com'), { headers }))
  expect(r.received.find((v) => v.path === '/start')?.headers['x-api-key']).toBe('what-the-caller-set')
  expect(r.received.find((v) => v.path === '/same')?.headers['x-api-key']).toBe('what-the-caller-set')

  // Another origin: the header is left behind, so a secret in it cannot follow a redirect off the host.
  r.received.length = 0
  r.answers(leadTo(r.url('/other', 'two.example.com')))
  await send(get(r.url('/start', 'one.example.com'), { headers }))
  const other = r.received.find((v) => v.path === '/other')
  expect(other).toBeDefined()
  expect(other?.headers['x-api-key']).toBeUndefined()
})

test('neither a secret nor a login goes over plain HTTP to the internet, whether the answer is read here or passed on', async () => {
  const { send, stream } = outbound({ 'api.example.com': '93.184.215.14' })
  const secret = { header: 'x-key', value: 'v', covers: () => true }
  const request = get('http://api.example.com/', { secret })
  for (const answer of [
    send(request),
    stream({ ...request, mayGo: () => true, signsIn: false }),
    stream({ ...get('http://api.example.com/'), mayGo: () => true, signsIn: true }),
  ]) {
    expect(await answer).toMatchObject({ problem: 'needs_https', reached: false })
  }
})

test('stopped or overdue while TLS is being agreed on, the connection is closed too', async () => {
  let [begun, left] = [0, 0]
  const silent = createServer((s) => {
    begun++
    s.on('error', () => undefined)
    s.once('close', () => left++)
    s.resume()
  })
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  const { port } = silent.address() as AddressInfo
  const url = `https://127.0.0.1:${port}/`
  const stop = new AbortController()
  const slow = outbound({}, { allowPrivate: [`127.0.0.1:${port}`] }).send(get(url, { stop: stop.signal }))
  while (!begun) await Bun.sleep(5)
  stop.abort()
  expect(await slow).toMatchObject({ ok: false, problem: 'broken', reached: false })
  const { send } = outbound({}, { allowPrivate: [`127.0.0.1:${port}`], timeoutMs: 100 })
  expect(await send(get(url))).toMatchObject({ ok: false, problem: 'timeout', reached: false })
  const until = Date.now() + 5_000
  while (left < 2 && Date.now() < until) await Bun.sleep(5)
  expect([begun, left]).toEqual([2, 2])
  silent.close()
})

test('a request on its way ends when its address is closed or becomes one of Aina’s own, and one that was trusted at the start goes on', async () => {
  const r = receiver()
  const port = r.port
  let arrived = 0
  let finish = () => {}
  const answered = new Promise<void>((resolve) => {
    finish = resolve
  })
  r.answers(async () => {
    arrived++
    await answered
    return new Response('ok')
  })
  const names = { 'nas.example.com': '127.0.0.1', 'moved.example.com': '127.0.0.1', 'start.example.com': '127.0.0.1' }
  let opened: OpenedAddress[] = ['nas.example.com', 'moved.example.com'].map((host) => ({ host, ports: [port] }))
  const { send, recheck, learn } = outbound(names, {
    opened: () => opened,
    mayOpen: () => true,
    allowPrivate: [`start.example.com:${port}`],
  })
  const [nas, moved, trusted] = Object.keys(names).map((host) => send(get(r.url('/', host))))
  while (arrived < 3) await Bun.sleep(5)

  opened = opened.slice(1)
  await recheck()
  expect(await nas).toMatchObject({ ok: false, problem: 'address_not_opened', reached: true })
  learn([{ host: 'moved.example.com', port }])
  await recheck()
  expect(await moved).toMatchObject({ ok: false, problem: 'address_never', reached: true })
  finish()
  expect(await trusted).toMatchObject({ ok: true, text: 'ok' })
})

test('an answer has a limit and a request a time limit; a cut answer cannot end in half a secret', async () => {
  const r = receiver()
  const { send } = outbound({}, { allowPrivate: [`127.0.0.1:${r.port}`], timeoutMs: 300 })
  const value = 'abcdefghijklmnopqrstuvwxyz'
  const half = 256 * 1024 - 10
  r.answers(() => new Response(`${'.'.repeat(half)}${value}${'.'.repeat(1_000)}`))
  const cut = await send(get(r.url(), { mask: createMask('', value) }))
  expect(cut).toMatchObject({ ok: true, cut: true })
  expect(cut.ok && cut.text).toMatch(/^\.+$/)
  r.answers(() => Bun.sleep(2_000).then(() => new Response('late')))
  expect(await send(get(r.url()))).toMatchObject({ problem: 'timeout', reached: true })
  r.answers(() => new Response(new Uint8Array([0, 1, 2, 255])))
  expect(await send(get(r.url()))).toMatchObject({ ok: true, text: null })
})
