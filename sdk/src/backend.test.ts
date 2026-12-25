import { expect, test } from 'bun:test'
import { ConnectSchema, readConnect } from '../../server/src/apps/connect'
import { readStandIns } from '../../server/src/backend/contract'
import { serveBackend } from './backend'

test('aina.json cannot give a connection the name of something `env` has already', async () => {
  let has: string[] = []
  const { fetch } = serveBackend({
    async fetch(_request: Request, env: object) {
      has = Object.keys(env)
      return new Response()
    },
  })
  await fetch?.(new Request('http://app.invalid/'), async () => ({ kind: 'value', value: null }), { waitUntil() {} })
  expect(has).toContain('writeSheet')
  for (const name of has) {
    const said = readConnect(ConnectSchema.parse({ [name]: { url: 'https://photos.example.com' } }))
    expect([name, 'problems' in said]).toEqual([name, true])
  }
})

test('a program reads what stands for a login: new in every run, and told to aina only once it is read', async () => {
  type Login = { username: string; password: string; fetch: (path: string, init?: RequestInit) => Promise<Response> }
  const read: string[] = []
  const { fetch, scheduled } = serveBackend({
    async fetch(_request: Request, env: { tax: Login; plain: Login }) {
      await env.plain.fetch('/')
      await env.tax.fetch('/captcha')
      const { username, password } = env.tax
      read.push(username, password)
      const got = await env.tax.fetch('/login', { method: 'POST', body: new URLSearchParams({ username, password }) })
      expect([env.tax.username, env.tax.password]).toEqual([username, password])
      expect(got.headers.getSetCookie()).toEqual(['sid=1; Path=/', 'csrf=2'])
      return new Response()
    },
    scheduled(_controller: object, env: { tax: Login }) {
      read.push(env.tax.password)
    },
  })
  const asked: { connection: string; body: string; standIns: unknown }[] = []
  const channel: Parameters<NonNullable<typeof fetch>>[1] = async (call) => {
    if (call.kind !== 'connect') throw new Error(call.kind)
    const { connection, standIns } = call
    asked.push({ connection, standIns, body: new TextDecoder().decode(call.body ?? new Uint8Array()) })
    const headers = [['set-cookie', 'sid=1; Path=/'] as const, ['set-cookie', 'csrf=2'] as const]
    return { kind: 'response', status: 302, headers, body: new ReadableStream({ start: (c) => c.close() }) }
  }
  const ctx = { waitUntil() {} }
  await fetch?.(new Request('http://app.invalid/'), channel, ctx)
  await fetch?.(new Request('http://app.invalid/'), channel, ctx)
  await scheduled?.({ scheduledTime: 0, cron: '', noRetry() {} } as never, channel, ctx)

  expect(read).toHaveLength(5)
  expect(new Set(read).size).toBe(5)
  for (const one of read) expect(readStandIns({ username: one, password: 'f'.repeat(32) })).not.toBeNull()
  const [username, password] = read
  expect(asked.slice(0, 3)).toEqual([
    { connection: 'plain', standIns: null, body: '' },
    { connection: 'tax', standIns: null, body: '' },
    { connection: 'tax', standIns: { username, password }, body: `username=${username}&password=${password}` },
  ])
})

test('field() makes one stand-in for each name of each connection, and sends along every one it made', async () => {
  type Site = { field: (name: string) => string; username: string; fetch: (path: string) => Promise<Response> }
  const runs: string[][] = []
  const { fetch } = serveBackend({
    async fetch(_request: Request, env: { bank: Site; shop: Site }) {
      const { bank, shop } = env
      const id = bank.field('身分證字號')
      const odd = bank.field('__proto__')
      const other = bank.field('constructor')
      const theirs = shop.field('身分證字號')
      expect([bank.field('身分證字號'), env.bank.field('__proto__')]).toEqual([id, odd])
      expect(bank.field('username')).toBe(bank.username)
      runs.push([id, odd, other, bank.username, theirs])
      await bank.fetch('/')
      await shop.fetch('/')
      return new Response()
    },
  })
  const asked: { connection: string; standIns: unknown }[] = []
  const channel: Parameters<NonNullable<typeof fetch>>[1] = async (call) => {
    if (call.kind !== 'connect') throw new Error(call.kind)
    asked.push({ connection: call.connection, standIns: call.standIns })
    return { kind: 'response', status: 204, headers: [], body: new ReadableStream() }
  }
  const run = () => fetch?.(new Request('http://app.invalid/'), channel, { waitUntil() {} })
  await run()
  await run()

  expect(new Set(runs.flat()).size).toBe(10)
  const [id = '', odd = '', other = '', username = '', theirs = ''] = runs[0] ?? []
  const [bank, shop] = asked
  expect(Object.entries(bank?.standIns ?? {})).toEqual([
    ['身分證字號', id],
    ['__proto__', odd],
    ['constructor', other],
    ['username', username],
  ])
  expect(shop).toEqual({ connection: 'shop', standIns: { 身分證字號: theirs } })
  // As it is read on the other side of the socket the call goes over.
  const read = readStandIns(JSON.parse(JSON.stringify(bank?.standIns)))
  expect(Object.entries(read ?? {})).toEqual(Object.entries(bank?.standIns ?? {}))
})
