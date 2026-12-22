/** The socket between aina and a program beside it: what one bad or too large message may and may not end. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLink } from './link'
import { serveProgram } from './serve'
import { encodeFrame, ProgramFailure } from './wire'

type Requests = {
  echo: { in: { readonly text: string }; out: { readonly text: string } }
  much: { in: { readonly bytes: number }; out: { readonly text: string } }
  slow: { in: Record<never, never>; out: { readonly text: string } }
}
type Events = { said: { readonly text: string } }

const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})
function socketPath() {
  const dir = mkdtempSync(join(tmpdir(), 'aina-link-'))
  stops.push(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 's.sock')
}
const tooMuch = 64 * 1024 * 1024 + 1
const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof ProgramFailure ? e.code : String(e)),
  )

async function program() {
  const socket = socketPath()
  const gone = { times: 0 }
  const logged: string[] = []
  const held = Promise.withResolvers<{ text: string }>()
  const server = await serveProgram<Requests, Events>({
    socket,
    handlers: {
      echo: ({ text }) => ({ text }),
      much: ({ bytes }) => ({ value: { text: '' }, body: Buffer.alloc(bytes) }),
      slow: () => held.promise,
    },
    onGone: async () => {
      gone.times++
    },
    log: (m) => logged.push(m),
  })
  stops.push(() => server.close())
  const heard: string[] = []
  const on = { event: (text: string): void => void heard.push(text) }
  const link = createLink<Requests, Events>({ socket, ownSocket: '', entry: 'test', env: {} }, (e) =>
    on.event(e.value.text),
  )
  stops.push(() => link.stop())
  return { socket, server, link, gone, logged, held, heard, on }
}

describe('a message over the limit', () => {
  test('asked by aina, fails alone: what was already asked is still answered', async () => {
    const { link, gone, held } = await program()
    const before = link.ask('slow', {})
    expect(await failure(link.ask('echo', { text: '' }, Buffer.alloc(tooMuch)))).toBe('too_large')
    expect(await failure(link.ask('echo', { text: 'x'.repeat(tooMuch) }))).toBe('too_large')
    held.resolve({ text: 'whole' })
    expect((await before).value).toEqual({ text: 'whole' })
    expect((await link.ask('echo', { text: 'after' })).value).toEqual({ text: 'after' })
    expect(gone.times).toBe(0)
  })

  test('answered or told by the program, fails alone too', async () => {
    const { server, link, gone, held, heard, logged } = await program()
    const before = link.ask('slow', {})
    expect(await failure(link.ask('much', { bytes: tooMuch }))).toBe('too_large')
    server.emit({ event: 'said', value: { text: 'lost' } }, Buffer.alloc(tooMuch))
    server.emit({ event: 'said', value: { text: 'heard' } })
    held.resolve({ text: 'whole' })
    expect((await before).value).toEqual({ text: 'whole' })
    expect(heard).toEqual(['heard'])
    expect(logged.length).toBe(1)
    expect(gone.times).toBe(0)
  })
})

describe('what cannot be understood', () => {
  const frame = (header: string) => {
    const lengths = Buffer.alloc(8)
    lengths.writeUInt32BE(Buffer.byteLength(header), 0)
    return Buffer.concat([lengths, Buffer.from(header)])
  }
  const nonsense = {
    'no JSON': frame('{'),
    null: frame('null'),
    'a list': frame('[]'),
    'an event without a value': frame('{"event":"said"}'),
    'an answer without an id': frame('{"ok":true,"value":{}}'),
    'a length no side sends': Buffer.alloc(8, 255),
  }

  test.each(Object.entries(nonsense))('from the program, %s ends the connection and not aina', async (_, bytes) => {
    const socket = socketPath()
    let clients = 0
    const server = createServer((s: Socket) => {
      s.on('error', () => undefined)
      // The first connection gets nonsense, the next one is answered.
      const first = clients++ === 0
      s.on('data', () => s.write(first ? bytes : encodeFrame({ id: 2, ok: true, value: { text: 'again' } })))
    })
    await new Promise<void>((done) => server.listen(socket, done))
    stops.push(() => server.close())
    const link = createLink<Requests, Events>({ socket, ownSocket: '', entry: 'test', env: {} }, () => undefined)
    stops.push(() => link.stop())
    expect(await failure(link.ask('echo', { text: '' }))).toBe('crashed')
    expect((await link.ask('echo', { text: '' })).value).toEqual({ text: 'again' })
  })

  test('an event aina fails to handle ends the connection and not aina', async () => {
    const { server, link, on, gone } = await program()
    await link.ask('echo', { text: '' })
    on.event = () => {
      throw new Error('no room to write it down')
    }
    const waiting = failure(link.ask('slow', {}))
    server.emit({ event: 'said', value: { text: 'x' } })
    expect(await waiting).toBe('crashed')
    while (!gone.times) await Bun.sleep(5)
    expect((await link.ask('echo', { text: 'again' })).value).toEqual({ text: 'again' })
  })

  test.each([
    ['no JSON', frame('{')],
    ['null', frame('null')],
    ['a request without input', frame('{"id":1,"name":"echo"}')],
  ])('from aina, %s ends the connection and not the program', async (_, bytes) => {
    const { socket, gone, link } = await program()
    const bad = connect(socket)
    await new Promise<void>((done) => {
      bad.once('close', () => done())
      bad.on('error', () => undefined)
      bad.write(bytes)
    })
    while (!gone.times) await Bun.sleep(5)
    expect((await link.ask('echo', { text: 'fine' })).value).toEqual({ text: 'fine' })
  })
})
