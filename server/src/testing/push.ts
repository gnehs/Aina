/**
 * Stands in for the push services, and for the browsers that subscribed with them. Nothing leaves this machine.
 * It refuses with 400 what the strictest of the real ones refuses, so a message that arrives here is a good one.
 */
import { createDecipheriv, createECDH, type ECDH, hkdfSync, randomBytes } from 'node:crypto'
import { jwtVerify } from 'jose'
import type { OutRequest, Sent } from '../actions/outbound'
import type { Session } from '../core/actor'
import type { PushDeviceId } from '../core/ids'
import type { World } from './world'

/** What the browser does with what it gets (RFC 8291). */
export function openPush(body: Uint8Array, own: ECDH, auth: Buffer): string {
  const bytes = Buffer.from(body)
  const salt = bytes.subarray(0, 16)
  const sender = bytes.subarray(21, 21 + (bytes[20] ?? 0))
  const sealed = bytes.subarray(21 + sender.length)
  const derive = (key: Buffer, by: Buffer, info: string | Buffer, length: number) =>
    Buffer.from(hkdfSync('sha256', key, by, info, length))
  const about = Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), sender])
  const shared = derive(own.computeSecret(sender), auth, about, 32)
  const cipher = createDecipheriv(
    'aes-128-gcm',
    derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16),
    derive(shared, salt, 'Content-Encoding: nonce\0', 12),
  )
  cipher.setAuthTag(sealed.subarray(-16))
  const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()])
  return plain.subarray(0, plain.lastIndexOf(2)).toString()
}

export type Message = { readonly title: string; readonly body: string; readonly url: string; readonly tag: string }
export type Answering = number | { readonly retryAfter: string } | Omit<Extract<Sent, { ok: false }>, 'host'>

const day = 24 * 60 * 60

/** What is wrong with a request, as RFC 8030, 8188 and 8292 have it, or null. */
export async function wrongWith({ method, url, headers, body }: OutRequest, now: number): Promise<string | null> {
  if (method !== 'POST' || !body) return 'method'
  if (headers['content-encoding'] !== 'aes128gcm') return 'content-encoding'
  if (!/^\d{1,10}$/.test(headers.ttl ?? '')) return 'ttl'
  if (!['very-low', 'low', 'normal', 'high'].includes(headers.urgency ?? '')) return 'urgency'
  if (headers.topic !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(headers.topic)) return 'topic'
  const [, token = '', key = ''] = headers.authorization?.match(/^vapid t=([\w.-]+), k=([\w-]+)$/) ?? []
  const point = Buffer.from(key, 'base64url')
  if (point.length !== 65) return 'key'
  const [x, y] = [point.subarray(1, 33).toString('base64url'), point.subarray(33).toString('base64url')]
  const said = await jwtVerify(token, { kty: 'EC', crv: 'P-256', x, y }, { currentDate: new Date(now) }).catch(
    () => null,
  )
  if (!said) return 'signature'
  const { aud, sub, exp } = said.payload
  if (aud !== new URL(url).origin) return 'aud'
  if (typeof exp !== 'number' || exp - now / 1000 > day) return 'exp'
  // What RFC 8292 has there, less the addresses of this machine, which Apple's is said to refuse.
  if (!sub || !/^(https:\/\/(?!localhost\b)|mailto:).+/.test(sub)) return 'sub'
  return null
}

/** `clock`: the one Aina goes by in the test. */
export function pushService(clock: () => number = Date.now) {
  const requests: OutRequest[] = []
  const taken = new Set<OutRequest>()
  const keys = new Map<string, { own: ECDH; auth: Buffer }>()
  let answer: (r: OutRequest) => Answering | Promise<Answering> = () => 201
  let made = 0

  function browser() {
    const own = createECDH('prime256v1')
    own.generateKeys()
    const auth = randomBytes(16)
    const endpoint = `https://push.example.com/send/${++made}`
    keys.set(endpoint, { own, auth })
    return { endpoint, p256dh: own.getPublicKey('base64url'), auth: auth.toString('base64url') }
  }

  return {
    requests,
    async send(r: OutRequest): Promise<Sent> {
      requests.push(r)
      // The answer is the one set when it arrives, and not when it has been checked.
      const answering = answer
      const said = (await wrongWith(r, clock())) === null ? await answering(r) : 400
      if (typeof said === 'object' && 'problem' in said) return { ...said, host: 'push.example.com' }
      const [status, headers] = typeof said === 'number' ? [said, {}] : [429, { 'retry-after': said.retryAfter }]
      if (status >= 200 && status < 300) taken.add(r)
      return { ok: true, host: 'push.example.com', status, headers, text: '', cut: false }
    },
    answers(fn: typeof answer) {
      answer = fn
    },
    browser,
    /** A browser of this person's login that has notifications on. */
    async subscribe(w: World, session: Session) {
      const input = browser()
      const { id } = await w.ok<{ id: PushDeviceId }>(session, 'account.push_subscribe', input)
      return { ...input, id }
    },
    /** What arrived at each, read with its keys. */
    messages(endpoint?: string): Message[] {
      return [...taken].flatMap((r) => {
        const to = keys.get(r.url)
        if (!to || !r.body || (endpoint && r.url !== endpoint)) return []
        return [JSON.parse(openPush(r.body, to.own, to.auth)) as Message]
      })
    },
  }
}
export type PushService = ReturnType<typeof pushService>
