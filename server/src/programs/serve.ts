/** A program's own end of the socket. It answers one aina at a time. */
import { chmodSync, chownSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isLanguage } from '../core/languages'
import { inLanguage } from '../core/speaking'
import { type EventOf, encodeFrame, frameReader, isObject, ProgramFailure, type RequestTable } from './wire'

type Reply<O> = O | { readonly value: O; readonly body: Uint8Array }
export type Handlers<R extends RequestTable> = {
  readonly [N in keyof R]: (input: R[N]['in'], body: Buffer) => Reply<R[N]['out']> | Promise<Reply<R[N]['out']>>
}

/** A Unix socket's path may hold about 100 bytes, so it cannot live deep in the data folder. */
export const ownSocketPath = (name: string) =>
  join(tmpdir(), `aina-${name}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`, 's.sock')

export async function serveProgram<R extends RequestTable, E>(opts: {
  readonly socket: string
  readonly handlers: Handlers<R>
  /** aina is gone: end everything done for it. */
  readonly onGone: () => Promise<void>
  readonly log: (message: string) => void
}) {
  let client: Socket | null = null
  let onDisconnect: (() => void) | null = null
  /** Everything done for the one before has ended. The next one is heard only then. */
  let ended = Promise.resolve()
  const send = (header: object, body?: Uint8Array) => client?.write(encodeFrame(header, body))
  const isAsked = (m: Readonly<Record<string, unknown>>) =>
    typeof m.id === 'number' && typeof m.name === 'string' && isObject(m.input)

  type Question = { id: number; name: string; input: object; language?: string }
  async function answer({ id, name, input, language }: Question, body: Buffer) {
    try {
      const run = Object.hasOwn(opts.handlers, name) ? opts.handlers[name] : undefined
      if (!run) throw new ProgramFailure('internal', name)
      const r = await (isLanguage(language) ? inLanguage(language, () => run(input, body)) : run(input, body))
      if ('body' in r && r.body instanceof Uint8Array) send({ id, ok: true, value: r.value }, r.body)
      else send({ id, ok: true, value: r })
    } catch (e) {
      if (e instanceof ProgramFailure) return send({ id, ok: false, code: e.code, detail: e.detail })
      opts.log(`${name}: ${e instanceof Error ? e.message : String(e)}`)
      send({ id, ok: false, code: 'internal', detail: '' })
    }
  }

  mkdirSync(dirname(opts.socket), { recursive: true, mode: 0o700 })
  rmSync(opts.socket, { force: true })
  const server = createServer((socket) => {
    if (client) return socket.destroy()
    client = socket
    const before = ended
    const read = frameReader<Question>(isAsked, (m, body) => void answer(m, Buffer.from(body)))
    socket.on('data', async (chunk: Buffer) => {
      await before
      // Nothing is begun for one that left while it waited.
      if (client !== socket) return
      try {
        read(chunk)
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      client = null
      ended = opts
        .onGone()
        .catch((e) => opts.log(`ending: ${e instanceof Error ? e.message : String(e)}`))
        .then(() => onDisconnect?.())
    })
  })
  await new Promise<void>((done, reject) => {
    server.once('error', reject)
    server.listen(opts.socket, () => done())
  })
  chmodSync(opts.socket, 0o600)
  // The terminal's program is root's, aina is not. The folder they share says who that is.
  if (process.getuid?.() === 0) {
    const { uid, gid } = statSync(dirname(opts.socket))
    chownSync(opts.socket, uid, gid)
  }

  return {
    emit(e: EventOf<E>, body?: Uint8Array) {
      try {
        send(e, body)
      } catch (why) {
        opts.log(`${e.event}: ${why instanceof Error ? why.message : String(why)}`)
      }
    },
    /** Bytes that aina has not taken yet. */
    behind: () => client?.writableLength ?? 0,
    whenDisconnected(then: () => void) {
      onDisconnect = then
    },
    close() {
      server.close()
      client?.destroy()
      rmSync(opts.socket, { force: true })
    },
  }
}

/** Ends the program as its signals ask, and with aina when aina started it. */
export function untilStopped(host: {
  stop(): Promise<void>
  /** For the last moment of the process, when nothing can be waited for. */
  kill(): void
  whenDisconnected(then: () => void): void
}) {
  let leaving = false
  async function leave() {
    if (leaving) return
    leaving = true
    setTimeout(() => process.exit(1), 8_000).unref()
    await host.stop()
    process.exit(0)
  }
  process.on('exit', () => host.kill())
  process.on('SIGTERM', leave)
  process.on('SIGINT', leave)
  if (process.argv.includes('--child')) {
    host.whenDisconnected(() => void leave())
    // aina holds the other end of stdin: it closes when aina is gone, even before it ever connected.
    process.stdin.on('end', leave)
    process.stdin.resume()
  }
}
