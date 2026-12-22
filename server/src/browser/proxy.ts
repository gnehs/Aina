/**
 * The only way out for a browser. Chromium sends every connection here and can resolve no name itself
 * (launch.ts), so this is where the connection is really made: resolve once, refuse unless every answer
 * is a public host, then connect to the address that was checked. A name that changes its answer
 * afterwards, a redirect, an iframe, a WebSocket and a script's fetch all meet the same check.
 *
 * One proxy per browser, on loopback, because Chromium can reach a proxy only over TCP. It leads
 * nowhere a process on this machine could not go by itself.
 */
import { lookup, Resolver } from 'node:dns/promises'
import { type AddressInfo, connect, createServer, isIP, type Socket } from 'node:net'
import { isPublicAddress, isStandIn } from './address'

export type ProxyRules = {
  /** `host:port` that may be reached although it is private. Only from how the program was started. */
  readonly allowPrivate: readonly string[]
  /** Names Aina itself answers to, `*` for any one label or part of it: refused wherever they resolve to, unless `allowPrivate` names that port. */
  readonly denyHosts: readonly string[]
  readonly resolve?: (host: string) => Promise<readonly string[]>
  /** DNS servers to ask for the real address when this machine gives a stand-in. None: the name is refused. */
  readonly realDns?: readonly string[]
  readonly resolveReal?: (host: string) => Promise<readonly string[]>
  /** Told `host:port` for each connection refused, and whether only a stand-in was known for it. */
  readonly onRefused?: (target: string, standIn: boolean) => void
}

const headLimit = 64 * 1024
const connectMs = 15_000

type Target = { readonly host: string; readonly port: number }

const systemResolve = async (host: string) => (await lookup(host, { all: true, verbatim: false })).map((a) => a.address)

async function askServers(servers: readonly string[], host: string): Promise<readonly string[]> {
  const dns = new Resolver({ timeout: 3_000, tries: 2 })
  dns.setServers(servers)
  const found = await Promise.all([dns.resolve4(host).catch(() => []), dns.resolve6(host).catch(() => [])])
  return found.flat()
}

const isOneOf = (names: readonly string[], host: string) =>
  names.some((name) => {
    const [before = '', after] = name.split('*')
    if (after === undefined) return name === host
    return host.length > name.length - 1 && host.startsWith(before) && host.endsWith(after)
  })

/** The addresses that may be connected to for this host, or why there are none. */
async function allowed({ host, port }: Target, rules: ProxyRules): Promise<readonly string[] | 'refused' | 'stand_in'> {
  const named = rules.allowPrivate.includes(`${host}:${port}`)
  if (isOneOf(rules.denyHosts, host) && !named) return 'refused'
  let addresses = await (rules.resolve ?? systemResolve)(host)
  if (named) return addresses
  if (!isIP(host) && addresses.some(isStandIn)) {
    const servers = rules.realDns ?? []
    if (!servers.length && !rules.resolveReal) return 'stand_in'
    addresses = await (rules.resolveReal ?? ((h) => askServers(servers, h)))(host)
    if (!addresses.length) throw new Error('no address')
  }
  return addresses.length > 0 && addresses.every((a) => isPublicAddress(a)) ? addresses : 'refused'
}

function connectTo(address: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: address, port })
    const timer = setTimeout(() => socket.destroy(new Error('timeout')), connectMs)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
  })
}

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

export async function startProxy(rules: ProxyRules): Promise<{ readonly port: number; stop(): void }> {
  const sockets = new Set<Socket>()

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

    let addresses: Awaited<ReturnType<typeof allowed>>
    try {
      addresses = await allowed(target, rules)
    } catch {
      return answer(client, '502 Bad Gateway')
    }
    if (typeof addresses === 'string') {
      rules.onRefused?.(`${target.host}:${target.port}`, addresses === 'stand_in')
      return answer(client, '403 Forbidden')
    }
    let upstream: Socket | null = null
    for (const address of addresses) {
      upstream = await connectTo(address, target.port).catch(() => null)
      if (upstream) break
    }
    if (!upstream) return answer(client, '502 Bad Gateway')
    if (client.destroyed) return upstream.destroy()
    const up = upstream
    sockets.add(up)
    up.once('close', () => {
      sockets.delete(up)
      client.destroy()
    })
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
    const kept = headers.filter((h) => !hopHeaders.test(h))
    up.write(
      `${method} ${path.startsWith('/') ? path : `/${path}`} ${version}\r\n${kept.join('\r\n')}\r\nconnection: close\r\n\r\n`,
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
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    port: (server.address() as AddressInfo).port,
    stop() {
      server.close()
      for (const s of sockets) s.destroy()
    },
  }
}
