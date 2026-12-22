/**
 * From this program to the server an app is developed with, which listens inside the project. aina names a
 * path and nothing else: which project is said in the request, and the port is always the project's one.
 */
import { chmodSync, rmSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join as joined } from './bridge'
import { TerminalFailure } from './protocol'

export const devLimits = {
  /** Answers asked for at once. The rest waits its turn. */
  atOnce: 24,
  waiting: 500,
  /** The largest one, and the largest message about an update. */
  bodyBytes: 16 * 1024 * 1024,
  messageBytes: 1024 * 1024,
  sockets: 20,
  /** A first answer waits until Vite has gone through the packages. */
  answerMs: 30_000,
} as const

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

/** Makes `dial` an address of this program's own, so what speaks HTTP and WebSocket here can be Bun's. */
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
  readonly onSaid: (id: string, data: string) => void
  readonly onGone: (id: string) => void
}) {
  const sockets = new Map<string, WebSocket>()
  const turns: (() => void)[] = []
  let busy = 0
  const host = `127.0.0.1:${o.port}`

  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (busy >= devLimits.atOnce) {
      if (turns.length >= devLimits.waiting) throw new TerminalFailure('busy')
      await new Promise<void>((r) => turns.push(r))
    }
    busy++
    try {
      return await work()
    } finally {
      busy--
      turns.shift()?.()
    }
  }

  async function read(res: Response): Promise<Buffer> {
    const pieces: Uint8Array[] = []
    let size = 0
    for await (const piece of res.body ?? []) {
      size += piece.length
      if (size > devLimits.bodyBytes) throw new TerminalFailure('too_large')
      pieces.push(piece)
    }
    return Buffer.concat(pieces)
  }

  return {
    get: (path: string, accept: string) =>
      inTurn(async (): Promise<{ value: DevAnswer; body: Buffer }> => {
        try {
          const res = await fetch(`http://${host}${path}`, {
            unix: o.socket,
            redirect: 'manual',
            headers: { accept, host, 'accept-encoding': 'identity', connection: 'close' },
            signal: AbortSignal.timeout(devLimits.answerMs),
          })
          const type = res.headers.get('content-type') ?? ''
          const lasting = /\bimmutable\b/.test(res.headers.get('cache-control') ?? '')
          return { value: { status: res.status, type, lasting }, body: await read(res) }
        } catch (e) {
          if (e instanceof TerminalFailure) throw e
          throw new TerminalFailure('no_server')
        }
      }),

    /** Answers once the server has taken it. */
    open(id: string, path: string, protocol: string): Promise<void> {
      if (sockets.size >= devLimits.sockets || sockets.has(id)) throw new TerminalFailure('busy')
      const ws = new WebSocket(`ws+unix://${o.socket}:${path}`, { protocols: [protocol], headers: { host } })
      sockets.set(id, ws)
      return new Promise((resolve, reject) => {
        let taken = false
        const timer = setTimeout(() => ws.close(), devLimits.answerMs)
        ws.onopen = () => {
          clearTimeout(timer)
          taken = true
          resolve()
        }
        ws.onmessage = ({ data }) => {
          if (typeof data !== 'string' || data.length > devLimits.messageBytes) return ws.close()
          o.onSaid(id, data)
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
      if (ws?.readyState === WebSocket.OPEN) ws.send(data)
    },
    close: (id: string) => sockets.get(id)?.close(),
    closeAll() {
      for (const ws of sockets.values()) ws.terminate()
    },
  }
}
export type DevClient = ReturnType<typeof createDevClient>
