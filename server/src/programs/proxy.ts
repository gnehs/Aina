/**
 * The only way out for a browser and for a project's commands. Neither can resolve a name or open a
 * connection by itself, so this is where one is really made (dial.ts). A redirect, an iframe, a
 * WebSocket and a script's fetch all meet the same check.
 *
 * It listens on loopback, or on a Unix socket for commands that have a network of their own.
 */
import { type AddressInfo, createServer, type Socket } from 'node:net'
import type { Refusal, Target } from '../core/reach'
import { connectTo, type DialOptions, dial, type Unreachable, Unreached } from './dial'

export type ProxyOptions = DialOptions & {
  readonly onRefused?: (target: Target, why: Refusal) => void
  /** Allowed, and still not reached. */
  readonly onUnreachable?: (target: Target, why: Unreachable) => void
  /** What the refused side reads. Empty unless given. */
  readonly explain?: (target: Target, why: Refusal) => string
  /** A Unix socket to listen on instead of a port of loopback. */
  readonly socket?: string
  /** A name of the program's own: what is asked of it over plain HTTP goes to a Unix socket, not to the network. */
  readonly inner?: { readonly host: string; readonly socket: string }
}

const headLimit = 64 * 1024

const answer = (socket: Socket, status: string, body = '') =>
  socket.end(
    `HTTP/1.1 ${status}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
  )

function targetOf(authority: string, fallbackPort: number): Target | null {
  const m = authority.match(/^(?:\[([^\]]+)\]|([^:[\]]+))(?::(\d{1,5}))?$/)
  const host = (m?.[1] ?? m?.[2])?.toLowerCase().replace(/\.$/, '')
  const port = m?.[3] ? Number(m[3]) : fallbackPort
  return host && port > 0 && port < 65536 ? { host, port } : null
}

/**
 * How many bytes of request body follow the head. null for a body whose end only its own framing says
 * (chunked): the connection then carries one request, and what follows it stays with that host.
 */
function bodyLength(headers: readonly string[]): number | null {
  const value = (name: string) =>
    headers
      .find((h) => h.toLowerCase().startsWith(`${name}:`))
      ?.slice(name.length + 1)
      .trim()
  if (value('transfer-encoding')) return null
  return Number(value('content-length') ?? 0)
}

const hopHeaders = /^(proxy-connection|proxy-authorization|connection|keep-alive):/i

export type ProxyServer = Awaited<ReturnType<typeof startProxy>>

export async function startProxy(o: ProxyOptions) {
  const sockets = new Set<Socket>()
  const open = new Map<Socket, { readonly target: Target; readonly address: string }>()
  const stillAllowed = async (target: Target, address: string) =>
    o.policy.trusts(target) || (o.policy.byName(target) ?? (await o.policy.byAddress(target, address))) === null

  async function serve(client: Socket) {
    let head = Buffer.alloc(0)
    const end = await new Promise<number>((resolve) => {
      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk])
        const at = head.indexOf('\r\n\r\n')
        if (at === -1 && head.length < headLimit) return
        client.off('data', onData)
        client.pause()
        resolve(at)
      }
      client.on('data', onData)
      client.once('close', () => resolve(-1))
    })
    if (end === -1) return client.destroy()
    const [requestLine = '', ...headers] = head.subarray(0, end).toString('latin1').split('\r\n')
    const rest = head.subarray(end + 4)
    const [method = '', url = '', version = ''] = requestLine.split(' ')
    const tunnel = method === 'CONNECT'
    const plain = tunnel ? null : url.match(/^http:\/\/([^/?#]*)(.*)$/i)
    const target = tunnel ? targetOf(url, 443) : plain ? targetOf(plain[1] ?? '', 80) : null
    if (!target) return answer(client, '400 Bad Request')

    const { inner } = o
    const inside = inner && plain && target.host === inner.host && target.port === 80
    let dialed: { readonly socket: Socket; readonly address: string | null } | Refusal
    try {
      dialed = inside ? { socket: await connectTo({ path: inner.socket }), address: null } : await dial(target, o)
    } catch (e) {
      o.onUnreachable?.(target, e instanceof Unreached ? e.why : 'no_answer')
      return answer(client, '502 Bad Gateway')
    }
    if (typeof dialed === 'string') {
      o.onRefused?.(target, dialed)
      return answer(client, '403 Forbidden', o.explain?.(target, dialed))
    }
    const { address } = dialed
    const up = dialed.socket
    sockets.add(up)
    if (address !== null) open.set(up, { target, address })
    up.once('close', () => {
      sockets.delete(up)
      open.delete(up)
      // Once the other side is done, `pipe` ends this one after what is still on its way to it.
      if (!up.readableEnded) client.destroy()
    })
    // The policy may have changed while it was connecting.
    if (client.destroyed || (address !== null && !(await stillAllowed(target, address)))) return up.destroy()
    up.on('error', () => client.destroy())
    client.once('close', () => up.destroy())

    if (tunnel) {
      client.write('HTTP/1.1 200 OK\r\n\r\n')
      if (rest.length) up.write(rest)
      client.pipe(up)
      up.pipe(client)
      return
    }
    const path = plain?.[2] ?? ''
    // The host that was checked is the one the other side reads: one address may answer for many sites.
    const kept = headers.filter((h) => !hopHeaders.test(h) && !/^host:/i.test(h))
    // Bun's HTTP server, told to close a Unix socket, drops what a slow reader has not read yet. There the
    // reader is the one to close (door.ts says so to it).
    const lines = [`host: ${plain?.[1]}`, ...kept, ...(address === null ? [] : ['connection: close'])]
    up.write(
      `${method} ${path.startsWith('/') ? path : `/${path}`} ${version}\r\n${lines.join('\r\n')}\r\n\r\n`,
      'latin1',
    )
    // Chromium sends the next request for any host down a connection it thinks is idle. This one leads
    // to a single host, so anything past this request's body ends it and Chromium starts a new one.
    let left = bodyLength(headers)
    const forward = (chunk: Buffer) => {
      if (left === null) return up.write(chunk)
      if (chunk.length > left) return client.destroy()
      left -= chunk.length
      return up.write(chunk)
    }
    if (rest.length) forward(rest)
    client.on('data', (chunk: Buffer) => {
      if (!forward(chunk)) {
        client.pause()
        up.once('drain', () => client.resume())
      }
    })
    client.resume()
    up.pipe(client)
  }

  const server = createServer((client) => {
    sockets.add(client)
    client.on('error', () => client.destroy())
    client.once('close', () => sockets.delete(client))
    void serve(client).catch(() => client.destroy())
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    if (o.socket) server.listen(o.socket, resolve)
    else server.listen(0, '127.0.0.1', resolve)
  })
  return {
    /** 0 when it listens on a socket. */
    port: o.socket ? 0 : (server.address() as AddressInfo).port,
    /** After the policy changed: ends every connection it no longer allows. */
    async recheck() {
      for (const [up, { target, address }] of open) if (!(await stillAllowed(target, address))) up.destroy()
    },
    stop() {
      server.close()
      for (const s of sockets) s.destroy()
    },
  }
}
