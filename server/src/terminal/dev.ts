/**
 * From this program to the server an app is developed with, which listens inside the project. aina names a
 * path and nothing else: which project is said in the request, and the port is always the project's one.
 */
import { chmodSync, rmSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { devLimits as limits } from '../core/dev-limits'
import { createAllowance, type Room } from '../core/flow'
import { join as joined } from './bridge'
import { TerminalFailure } from './protocol'

export type DevLimits = { readonly [name in keyof typeof limits]: Wide<(typeof limits)[name]> }
type Wide<T> = T extends number ? number : { readonly [name in keyof T]: Wide<T[name]> }

const maxSpares = 16
const spareMs = 2_000

/**
 * Connections the project's bridge has made in advance, for when this program wants one. So this program,
 * which is root, never opens a path the project could have put a link at.
 */
export function takeSpares(socket: string) {
  const spares: Socket[] = []
  const wanted: ((s: Socket | null) => void)[] = []
  // Not paused, so one whose other end is gone is noticed and not handed out.
  const server = createServer((s) => {
    s.on('error', () => s.destroy())
    const next = wanted.shift()
    if (next) return next(s)
    if (spares.length >= maxSpares) return s.destroy()
    spares.push(s)
    s.once('close', () => {
      const i = spares.indexOf(s)
      if (i >= 0) spares.splice(i, 1)
    })
  })
  return {
    listen: () => listening(server, socket),
    dial: async (): Promise<Socket | null> => {
      const ready = spares.shift()
      if (ready) return ready
      const { promise, resolve } = Promise.withResolvers<Socket | null>()
      wanted.push(resolve)
      const timer = setTimeout(() => {
        const i = wanted.indexOf(resolve)
        if (i >= 0) wanted.splice(i, 1)
        resolve(null)
      }, spareMs)
      return promise.finally(() => clearTimeout(timer))
    },
    close() {
      server.close()
      for (const s of spares.splice(0)) s.destroy()
      for (const w of wanted.splice(0)) w(null)
    },
  }
}

const listening = (server: ReturnType<typeof createServer>, socket: string) =>
  new Promise<void>((done, reject) => {
    rmSync(socket, { force: true })
    server.once('error', reject)
    server.listen(socket, () => {
      chmodSync(socket, 0o600)
      done()
    })
  })

/**
 * Makes `dial` an address of this program's own, so what speaks HTTP and WebSocket here can be Bun's. That
 * keeps a message until its end has come, however long it is, so how much may come is counted here.
 */
export async function answerAt(socket: string, dial: () => Promise<Socket | null>) {
  const open = new Set<Socket>()
  const server = createServer({ pauseOnConnect: true }, async (from) => {
    open.add(from)
    from.on('error', () => from.destroy())
    from.once('close', () => open.delete(from))
    const to = await dial().catch(() => null)
    if (!to || from.destroyed) {
      to?.destroy()
      from.destroy()
      return
    }
    const may = createAllowance({ size: limits.bodyBytes + limits.behindBytes, perMs: limits.said.perMs })
    to.on('data', (piece) => {
      if (!may(piece.length)) to.destroy()
    })
    joined(from, to)
    from.resume()
    to.resume()
  })
  await listening(server, socket)
  return () => {
    server.close()
    for (const s of open) s.destroy()
    rmSync(socket, { force: true })
  }
}

export type DevAnswer = {
  readonly status: number
  readonly type: string
  /** Whether what is at this address never changes. */
  readonly lasting: boolean
}

export function createDevClient(o: {
  readonly socket: string
  readonly port: number
  readonly project: string
  readonly limits: DevLimits
  /** For the answers of every project. */
  readonly room: Room
  /** Bytes on their way to aina that it has not taken yet. */
  readonly behind: () => number
  readonly onSaid: (id: string, data: string) => void
  readonly onGone: (id: string) => void
}) {
  const { limits } = o
  const sockets = new Map<string, WebSocket>()
  const mayAllSay = {
    bytes: createAllowance({ size: limits.saidInAll.bytes, perMs: limits.saidInAll.perMs }),
    messages: createAllowance({ size: limits.saidInAll.messages, perMs: limits.saidInAll.perMs }),
  }
  const host = `127.0.0.1:${o.port}`

  /** Those asked for, by the name aina gave each. */
  const asked = new Map<string, AbortController>()
  const turns = new Set<() => void>()
  let busy = 0
  function next() {
    const [go] = turns
    if (!go || busy >= limits.atOnce) return
    turns.delete(go)
    busy++
    go()
  }

  async function inTurn<T>(quit: AbortSignal, work: () => Promise<T>): Promise<T> {
    let counted = false
    const stepAside = () => {
      if (!counted) return
      counted = false
      busy--
      next()
    }
    await new Promise<void>((go, no) => {
      turns.add(go)
      quit.addEventListener('abort', () => turns.delete(go) && no(quit.reason), { once: true })
      next()
    })
    counted = true
    const slow = setTimeout(stepAside, limits.asideMs)
    try {
      quit.throwIfAborted()
      return await work()
    } finally {
      clearTimeout(slow)
      stepAside()
    }
  }

  async function read(res: Response): Promise<Buffer> {
    const pieces: Uint8Array[] = []
    const held: (() => void)[] = []
    let size = 0
    try {
      for await (const piece of res.body ?? []) {
        size += piece.length
        if (size > limits.bodyBytes) throw new TerminalFailure('too_large')
        const back = o.room.take(o.project, piece.length)
        if (!back) throw new TerminalFailure('busy')
        held.push(back)
        pieces.push(piece)
      }
      return Buffer.concat(pieces)
    } finally {
      for (const back of held) back()
    }
  }

  return {
    async get(id: string, path: string, accept: string): Promise<{ value: DevAnswer; body: Buffer }> {
      if (asked.size >= limits.inAll || asked.has(id) || o.behind() > limits.room.each) {
        throw new TerminalFailure('busy')
      }
      const quit = new AbortController()
      asked.set(id, quit)
      try {
        return await inTurn(quit.signal, async () => {
          const res = await fetch(`http://${host}${path}`, {
            unix: o.socket,
            redirect: 'manual',
            headers: { accept, host, 'accept-encoding': 'identity', connection: 'close' },
            signal: AbortSignal.any([quit.signal, AbortSignal.timeout(limits.answerMs)]),
          })
          const type = res.headers.get('content-type') ?? ''
          const lasting = /\bimmutable\b/.test(res.headers.get('cache-control') ?? '')
          return { value: { status: res.status, type, lasting }, body: await read(res) }
        })
      } catch (e) {
        if (e instanceof TerminalFailure) throw e
        throw new TerminalFailure('no_server')
      } finally {
        asked.delete(id)
      }
    },
    /** Nobody waits for it any more. */
    drop: (id: string) => asked.get(id)?.abort(),

    /** Answers once the server has taken it. */
    open(id: string, path: string, protocol: string): Promise<void> {
      if (sockets.size >= limits.sockets || sockets.has(id)) throw new TerminalFailure('busy')
      const ws = new WebSocket(`ws+unix://${o.socket}:${path}`, { protocols: [protocol], headers: { host } })
      sockets.set(id, ws)
      const maySay = {
        bytes: createAllowance({ size: limits.said.bytes, perMs: limits.said.perMs }),
        messages: createAllowance({ size: limits.said.messages, perMs: limits.said.perMs }),
      }
      const heard = (size: number) =>
        size <= limits.messageBytes &&
        o.behind() <= limits.behindBytes &&
        [maySay, mayAllSay].every((may) => may.messages(1) && may.bytes(size))
      return new Promise((resolve, reject) => {
        let taken = false
        let over = false
        const timer = setTimeout(() => ws.close(), limits.answerMs)
        ws.onopen = () => {
          clearTimeout(timer)
          taken = true
          resolve()
        }
        ws.onmessage = ({ data }) => {
          if (over) return
          if (typeof data === 'string' && heard(Buffer.byteLength(data))) return o.onSaid(id, data)
          over = true
          ws.terminate()
        }
        ws.onclose = () => {
          clearTimeout(timer)
          sockets.delete(id)
          if (taken) o.onGone(id)
          else reject(new TerminalFailure('no_server'))
        }
      })
    },
    send(id: string, data: string) {
      const ws = sockets.get(id)
      if (ws?.readyState !== WebSocket.OPEN) return
      if (ws.bufferedAmount > limits.behindBytes) return ws.terminate()
      ws.send(data)
    },
    close: (id: string) => sockets.get(id)?.close(),
    closeAll() {
      for (const quit of asked.values()) quit.abort()
      for (const ws of sockets.values()) ws.terminate()
    },
  }
}
export type DevClient = ReturnType<typeof createDevClient>
