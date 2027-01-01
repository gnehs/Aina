/**
 * Requests aina itself makes to other services: waking an agent, calling what a trigger names, and
 * sending with a secret. Bun's own fetch would look the name up by itself and follow HTTP_PROXY, so the
 * connection is made here from an address that was checked (programs/dial.ts), and HTTP is spoken over it.
 */
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http'
import { isIP, type Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import type { SendProblem } from '../core/automation'
import type { OpenedAddress, Refusal, Target } from '../core/reach'
import { isPublicAddress } from '../programs/address'
import { type Env, list } from '../programs/config'
import { type DialOptions, dial, refusedNow } from '../programs/dial'
import { createReach } from '../programs/reach'
import type { Mask } from './mask'

export const outboundPolicy = {
  /** The whole request, redirects and answer included. */
  timeoutMs: 30_000,
  /** For an answer that is passed on as it comes: all of it, and the longest the other side may say nothing. */
  streamMs: 5 * 60_000,
  idleMs: 30_000,
  maxRedirects: 5,
  /** The most of an answer that is read. */
  readBytes: 256 * 1024,
} as const

export type OutRequest = {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array | null
  /** Goes only to the targets it covers, over HTTPS, or to an address inside the network an admin opened. */
  readonly secret: { readonly header: string; readonly value: string; covers(target: Target): boolean } | null
  /** Taken out of everything that comes back. */
  readonly mask: Mask | null
  /** Asked before every hop, about the host alone. */
  mayGo(target: Target): boolean
  readonly follow: boolean
  /** Ends it at once, wherever it is: the connection closes and it counts as broken. */
  readonly stop: AbortSignal
}
export type Answer = {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  /** null when it is not text. */
  readonly text: string | null
  /** There was more. */
  readonly cut: boolean
}
export type Sent =
  | ({ readonly ok: true; readonly host: string } & Answer)
  /** `reached`: the other side may have received it. */
  | { readonly ok: false; readonly host: string | null; readonly problem: SendProblem; readonly reached: boolean }

/** A request whose answer is passed on as it arrives, however much it is. */
export type StreamRequest = Pick<OutRequest, 'method' | 'url' | 'headers' | 'body' | 'secret' | 'stop'> & {
  /** Asked before every hop, about the whole address. Redirects are followed only where it says yes. */
  mayGo(url: URL): boolean
  /**
   * It signs someone in, or goes on as whom it signed in. It is kept off public networks without TLS, as a
   * secret is, and a redirect is the answer: that is where sites hand out the session.
   */
  readonly signsIn: boolean
}
export type Streamed =
  | {
      readonly ok: true
      readonly status: number
      /** All of them, with nothing taken out: the caller says which go on and what is hidden. */
      readonly headers: IncomingHttpHeaders
      /** Fails when the other side breaks off, says nothing for too long, or may no longer be reached. */
      readonly body: ReadableStream<Uint8Array>
    }
  | { readonly ok: false; readonly problem: SendProblem; readonly reached: boolean }

class Failed extends Error {
  constructor(
    readonly problem: SendProblem,
    readonly reached: boolean,
  ) {
    super(problem)
  }
}

const refusalProblem: { readonly [R in Refusal]: SendProblem } = {
  aina: 'address_never',
  never: 'address_never',
  not_opened: 'address_not_opened',
  not_listed: 'address_not_opened',
  stand_in: 'address_unknown',
}

/** Where a URL leads, or null when aina cannot send there. */
export function readTarget(url: string): { readonly url: URL; readonly target: Target } | null {
  if (!URL.canParse(url)) return null
  const u = new URL(url)
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null
  const host = u.hostname
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.$/, '')
  return { url: u, target: { host, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) } }
}

/** Of an answer's headers, the ones that help to understand it. */
const shownHeaders = ['content-type', 'location', 'link', 'retry-after']

const isCertificate = (e: Error & { code?: string }) =>
  /CERT|SELF_SIGNED|ALTNAME|UNABLE_TO|certificate/i.test(`${e.code ?? ''} ${e.message}`)

function secured(socket: Socket, host: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    // An address may not be a server name. The certificate is checked against `host` either way.
    const named = isIP(host) ? {} : { servername: host }
    const tls = tlsConnect({ socket, host, ...named, ALPNProtocols: ['http/1.1'] })
    tls.once('secureConnect', () => resolve(tls))
    tls.on('error', (e) => {
      socket.destroy()
      reject(new Failed(isCertificate(e) ? 'certificate' : 'unreachable', false))
    })
  })
}

function decoded(bytes: Uint8Array, headers: IncomingHttpHeaders, cut: boolean): string | null {
  // Asked not to pack it, and packed all the same: then it stays unread.
  if (!/^(identity)?$/i.test(headers['content-encoding']?.trim() ?? '')) return null
  const charset = headers['content-type']?.match(/charset="?([\w-]+)/i)?.[1] ?? 'utf-8'
  try {
    const said = new TextDecoder(charset as Bun.Encoding, { fatal: !cut }).decode(bytes)
    return said.includes('\0') ? null : said
  } catch {
    return null
  }
}

type Hop = {
  readonly method: string
  readonly url: URL
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array | null
}

/** The request is out and the answer has begun. `signal` ends it, and its reason is the `Failed` to answer with. */
function ask(socket: Socket, hop: Hop, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const ended = () => {
      socket.destroy()
      reject(signal.reason)
    }
    if (signal.aborted) return ended()
    signal.addEventListener('abort', ended, { once: true })
    const req = httpRequest(
      {
        method: hop.method,
        host: hop.url.hostname,
        path: `${hop.url.pathname}${hop.url.search}`,
        headers: {
          ...hop.headers,
          host: hop.url.host,
          connection: 'close',
          'accept-encoding': 'identity',
          ...(hop.body ? { 'content-length': String(hop.body.length) } : {}),
        },
        createConnection: () => socket,
      },
      resolve,
    )
    req.on('error', () => {
      socket.destroy()
      reject(new Failed('broken', true))
    })
    req.end(hop.body ?? undefined)
  })
}

/** The answer's text, up to what is read of one. */
async function speak(socket: Socket, hop: Hop, signal: AbortSignal) {
  const res = await ask(socket, hop, signal)
  type Read = { status: number; headers: IncomingHttpHeaders; bytes: Uint8Array; cut: boolean }
  return new Promise<Read>((resolve, reject) => {
    const failed = () => {
      socket.destroy()
      reject(new Failed('broken', true))
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    if (signal.aborted) return reject(signal.reason)
    const parts: Buffer[] = []
    let size = 0
    const done = (cut: boolean) => {
      socket.destroy()
      const bytes = Buffer.concat(parts).subarray(0, outboundPolicy.readBytes)
      resolve({ status: res.statusCode ?? 0, headers: res.headers, bytes, cut })
    }
    res.on('data', (part: Buffer) => {
      parts.push(part)
      size += part.length
      if (size > outboundPolicy.readBytes) done(true)
    })
    res.on('end', () => done(false))
    res.on('error', failed)
    res.on('aborted', failed)
  })
}

/** The answer's bytes, read from the network no faster than they are taken. `over` runs once, however it ends. */
function bodyOf(res: IncomingMessage, socket: Socket, signal: AbortSignal, idleMs: number, over: () => void) {
  let done = false
  let idle: ReturnType<typeof setTimeout> | undefined
  let fail: () => void = () => undefined
  const finish = () => {
    if (done) return false
    done = true
    clearTimeout(idle)
    signal.removeEventListener('abort', fail)
    socket.destroy()
    over()
    return true
  }
  return new ReadableStream<Uint8Array>({
    start(c) {
      fail = () => {
        if (finish()) c.error(new Error('the other side broke off'))
      }
      res.on('data', (part: Buffer) => {
        if (done) return
        clearTimeout(idle)
        res.pause()
        c.enqueue(new Uint8Array(part))
      })
      res.on('end', () => {
        if (finish()) c.close()
      })
      res.on('error', fail)
      res.on('aborted', fail)
      res.pause()
      if (signal.aborted) return fail()
      signal.addEventListener('abort', fail, { once: true })
    },
    pull() {
      if (done) return
      clearTimeout(idle)
      idle = setTimeout(fail, idleMs)
      res.resume()
    },
    cancel() {
      finish()
    },
  })
}

/** Where the redirect leads and what goes along. What the caller wrote for one site is not for the next to read. */
function redirected(from: Omit<Hop, 'url'>, at: URL, to: URL, status: number) {
  const asGet = status === 303 || (status < 303 && from.method === 'POST')
  // The caller's own headers were meant for `at`. Carry them on only within the same origin, never to another:
  // a header naming a secret (authorization, cookie, an api key) would otherwise reach wherever `at` sends us.
  // What aina adds itself — the user agent, and a secret that covers the next host — is put back by `send`.
  const keeps = Object.entries(from.headers).filter(
    ([k]) => to.origin === at.origin && !(asGet && /^content-/i.test(k)),
  )
  return {
    url: to.href,
    method: asGet && from.method !== 'HEAD' ? 'GET' : from.method,
    headers: Object.fromEntries(keeps),
    body: asGet ? null : from.body,
  }
}

export type OutboundOptions = Parameters<typeof createReach>[0] & {
  readonly opened: () => readonly OpenedAddress[]
  readonly timeoutMs?: number
  readonly streamMs?: number
  readonly idleMs?: number
}

/** AINA_AUTOMATION_ALLOW_PRIVATE, like the browser's and the terminal's: `host:port` that beats every rule. */
export const allowedPrivately = (env: Env): readonly string[] => list(env.AINA_AUTOMATION_ALLOW_PRIVATE)

export function createOutbound(o: OutboundOptions) {
  const reach = createReach(o)
  // Any public host may be asked: what a project or a secret allows is `mayGo`, before a name is looked up.
  const policy = reach.policy({ sites: () => null, opened: o.opened })
  const way: DialOptions = { ...reach.lookup, policy }
  const problemOf = (why: Refusal) => (why === 'aina' && !reach.knowsAina() ? 'aina_unknown' : refusalProblem[why])
  /** Without TLS a secret crosses only a network that an admin opened. */
  const wayInClear: DialOptions = {
    ...way,
    policy: {
      ...policy,
      async byAddress(target, address) {
        if (isPublicAddress(address)) throw new Failed('needs_https', false)
        return policy.byAddress(target, address)
      },
    },
  }

  type Connected = { readonly target: Target; readonly address: string; readonly end: AbortController }
  const connected = new Set<Connected>()
  /** Ends it when it is one that may not be any more. */
  async function check({ target, address, end }: Connected): Promise<void> {
    const why = await refusedNow(policy, target, address)
    if (why) end.abort(new Failed(problemOf(why), false))
  }

  async function connect(url: URL, target: Target, withSecret: boolean, end: AbortController): Promise<Socket> {
    const { signal } = end
    const secure = url.protocol === 'https:'
    const dialed = await dial(target, withSecret && !secure ? wayInClear : way).catch((e) => {
      throw e instanceof Failed ? e : new Failed('unreachable', false)
    })
    if (typeof dialed === 'string') throw new Failed(problemOf(dialed), false)
    const { socket, address } = dialed
    // Until something listens, an error on it would end the process.
    socket.on('error', () => undefined)
    // Also while TLS is being agreed on. Too late for anyone to use it, when it is over already.
    if (signal.aborted) socket.destroy()
    else signal.addEventListener('abort', () => socket.destroy(), { once: true })
    const open = { target, address, end }
    connected.add(open)
    socket.once('close', () => connected.delete(open))
    // What may be reached can have changed while it was connecting.
    await check(open)
    if (signal.aborted) throw signal.reason
    return secure ? secured(socket, target.host) : socket
  }

  async function send(r: OutRequest): Promise<Sent> {
    const end = new AbortController()
    const { signal } = end
    const ended = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    ended.catch(() => undefined)
    const timer = setTimeout(() => end.abort(new Failed('timeout', false)), o.timeoutMs ?? outboundPolicy.timeoutMs)
    const stopped = () => end.abort(new Failed('broken', false))
    if (r.stop.aborted) stopped()
    else r.stop.addEventListener('abort', stopped, { once: true })
    const hide = (s: string, cut = false) => r.mask?.hide(s, cut) ?? s
    let host: string | null = null
    let reached = false
    let next: Omit<Hop, 'url'> & { readonly url: string } = r
    try {
      for (let hops = 0; ; hops++) {
        const read = readTarget(next.url)
        if (!read) throw new Failed(hops ? 'redirect_refused' : 'bad_url', false)
        const { url, target } = read
        if (!r.mayGo(target)) throw new Failed('redirect_refused', false)
        host = target.host
        const secret = r.secret?.covers(target) ? r.secret : null
        const own = Object.entries(next.headers).filter(([k]) => k.toLowerCase() !== r.secret?.header.toLowerCase())
        const headers = {
          'user-agent': 'Aina',
          ...Object.fromEntries(own),
          ...(secret ? { [secret.header]: secret.value } : {}),
        }
        const connecting = connect(url, target, secret !== null, end)
        connecting.catch(() => undefined)
        const socket = await Promise.race([ended, connecting])
        reached = true
        const answer = await speak(socket, { ...next, url, headers }, signal)
        const { status, bytes, cut } = answer
        const { location } = answer.headers
        if (r.follow && location && [301, 302, 303, 307, 308].includes(status)) {
          if (hops >= outboundPolicy.maxRedirects) throw new Failed('too_many_redirects', true)
          if (!URL.canParse(location, url.href)) throw new Failed('broken', true)
          next = redirected(next, url, new URL(location, url), status)
          continue
        }
        const said = decoded(bytes, answer.headers, cut)
        // A cut may go through the middle of the secret, and half of it would not be recognised.
        const shown = said === null ? null : hide(said, cut)
        const about = shownHeaders.flatMap((h) => {
          const v = answer.headers[h]
          return typeof v === 'string' ? [[h, hide(v)] as const] : []
        })
        return { ok: true, host, status, headers: Object.fromEntries(about), text: shown, cut }
      }
    } catch (e) {
      if (!(e instanceof Failed)) throw e
      return { ok: false, host, problem: e.problem, reached: e.reached || reached }
    } finally {
      clearTimeout(timer)
      r.stop.removeEventListener('abort', stopped)
    }
  }

  /** Like `send`, for an answer that is passed on and never held here. Its time limit runs until it begins. */
  async function stream(r: StreamRequest): Promise<Streamed> {
    const end = new AbortController()
    const { signal } = end
    const ended = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    ended.catch(() => undefined)
    const limit = (ms: number) => setTimeout(() => end.abort(new Failed('timeout', false)), ms)
    let timer = limit(o.timeoutMs ?? outboundPolicy.timeoutMs)
    const stopped = () => end.abort(new Failed('broken', false))
    if (r.stop.aborted) stopped()
    else r.stop.addEventListener('abort', stopped, { once: true })
    const over = () => {
      clearTimeout(timer)
      r.stop.removeEventListener('abort', stopped)
    }
    let reached = false
    let next: Omit<Hop, 'url'> & { readonly url: string } = r
    try {
      for (let hops = 0; ; hops++) {
        const read = readTarget(next.url)
        if (!read) throw new Failed(hops ? 'redirect_refused' : 'bad_url', false)
        const { url, target } = read
        if (!r.mayGo(url)) throw new Failed('redirect_refused', false)
        const secret = r.secret?.covers(target) ? r.secret : null
        const own = Object.entries(next.headers).filter(([k]) => k.toLowerCase() !== r.secret?.header.toLowerCase())
        const headers = {
          'user-agent': 'Aina',
          ...Object.fromEntries(own),
          ...(secret ? { [secret.header]: secret.value } : {}),
        }
        const connecting = connect(url, target, secret !== null || r.signsIn, end)
        connecting.catch(() => undefined)
        const socket = await Promise.race([ended, connecting])
        reached = true
        const res = await ask(socket, { ...next, url, headers }, signal)
        const status = res.statusCode ?? 0
        const { location } = res.headers
        if (location && !r.signsIn && [301, 302, 303, 307, 308].includes(status)) {
          socket.destroy()
          if (hops >= outboundPolicy.maxRedirects) throw new Failed('too_many_redirects', true)
          if (!URL.canParse(location, url.href)) throw new Failed('broken', true)
          next = redirected(next, url, new URL(location, url), status)
          continue
        }
        clearTimeout(timer)
        timer = limit(o.streamMs ?? outboundPolicy.streamMs)
        const body = bodyOf(res, socket, signal, o.idleMs ?? outboundPolicy.idleMs, over)
        return { ok: true, status, headers: res.headers, body }
      }
    } catch (e) {
      over()
      if (!(e instanceof Failed)) throw e
      return { ok: false, problem: e.problem, reached: e.reached || reached }
    }
  }

  /** An address that no admin can open to it either: worth saying before it is ever tried. */
  function neverTo(target: Target): boolean {
    const why = policy.trusts(target) ? null : policy.byName(target)
    return (why === 'aina' && reach.knowsAina()) || why === 'never'
  }

  return {
    send,
    stream,
    neverTo,
    /** Where Aina is now (programs/reach.ts). `recheck` ends what is on its way there. */
    learn: reach.learn,
    /** After what may be reached changed: ends every request that is on its way to where none may go now. */
    async recheck() {
      await Promise.all([...connected].map(check))
    },
  }
}
export type Outbound = ReturnType<typeof createOutbound>
