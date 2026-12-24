/** The socket between aina and a program beside it: what one bad or too large message may and may not end. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Language } from '../core/languages'
import { currentLanguage, inLanguage } from '../core/speaking'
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
  /** The words of an event are said in the language that is current when it is heard. */
  const languages: Language[] = []
  const on = { event: (text: string): void => void heard.push(text) }
  const link = createLink<Requests, Events>({ socket, ownSocket: '', entry: 'test', env: {} }, (e) => {
    languages.push(currentLanguage())
    on.event(e.value.text)
  })
  stops.push(() => link.stop())
  return { socket, server, link, gone, logged, held, heard, languages, on }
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

test('what the program says unasked is in the server’s language, whoever opened the connection', async () => {
  const { server, link, languages } = await program()
  await inLanguage('ja', () => link.ask('echo', { text: '' }))
  server.emit({ event: 'said', value: { text: 'x' } })
  await inLanguage('en', () => link.ask('echo', { text: '' }))
  expect(languages).toEqual(['zh-TW'])
})

describe('told to rest', () => {
  type Asking = { hello: { in: { readonly text: string }; out: { readonly text: string } }; who: Requests['slow'] }
  /** What it was told first on each connection, and what it answers `who` with. */
  async function told(delay = 0) {
    const socket = socketPath()
    const greeted: string[] = []
    const server = await serveProgram<Asking, Events>({
      socket,
      handlers: {
        hello: async ({ text }) => {
          await Bun.sleep(delay)
          greeted.push(text)
          return { text }
        },
        who: () => ({ text: greeted.at(-1) ?? '' }),
      },
      onGone: async () => undefined,
      log: () => undefined,
    })
    stops.push(() => server.close())
    const now = { says: 'first', closed: 0 }
    const greeting = () => [{ name: 'hello' as const, input: { text: now.says } }]
    const link = createLink<Asking, Events>(
      { socket, ownSocket: '', entry: 'test', env: {}, greeting },
      () => undefined,
      () => now.closed++,
    )
    stops.push(() => link.stop())
    return { link, greeted, now }
  }

  test('and woken at once, the first thing asked is answered, each time', async () => {
    const { link, now } = await told()
    await link.ask('who', {})
    for (let i = 1; i <= 30; i++) {
      now.says = `after ${i}`
      link.rest()
      expect(link.connected).toBe(false)
      link.wake()
      expect((await link.ask('who', {})).value).toEqual({ text: `after ${i}` })
      expect(now.closed).toBe(i)
    }
  })

  test('while it is still being reached, that connection is not used, and the next one is told what holds then', async () => {
    const { link, now } = await told(100)
    const early = failure(link.ask('who', {}))
    await Bun.sleep(30)
    link.rest()
    expect(await early).toBe('crashed')
    expect([link.connected, await failure(link.ask('who', {}))]).toEqual([false, 'crashed'])
    now.says = 'second'
    link.wake()
    expect((await link.ask('who', {})).value).toEqual({ text: 'second' })
  })

  test('a program of aina’s own ends, and the next one is there for the first thing asked', async () => {
    const ownSocket = socketPath()
    const entry = join(ownSocket, '..', 'program.ts')
    await Bun.write(
      entry,
      `import { serveProgram, untilStopped } from '${join(import.meta.dir, 'serve.ts')}'
      const socket = ${JSON.stringify(ownSocket)}
      const server = await serveProgram({
        socket,
        handlers: { who: () => ({ text: String(process.pid) }) },
        onGone: () => Bun.sleep(150),
        log: () => undefined,
      })
      untilStopped({
        stop: async () => server.close(),
        kill: () => undefined,
        whenDisconnected: server.whenDisconnected,
      })`,
    )
    const env = { PATH: process.env.PATH ?? '' }
    const link = createLink<Pick<Asking, 'who'>, Events>({ socket: null, ownSocket, entry, env }, () => undefined)
    stops.push(() => link.stop())
    const seen = new Set<string>()
    for (let i = 0; i < 3; i++) {
      seen.add((await link.ask('who', {})).value.text)
      link.rest()
      link.wake()
    }
    expect(seen.size).toBe(3)
  }, 30_000)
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
