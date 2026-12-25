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
