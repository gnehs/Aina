/** Stands in for the push services, and for the browsers that subscribed with them. Nothing leaves this machine. */
import { createDecipheriv, createECDH, type ECDH, hkdfSync, randomBytes } from 'node:crypto'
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
export type Answering = number | Omit<Extract<Sent, { ok: false }>, 'host'>

export function pushService() {
  const requests: OutRequest[] = []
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
      const said = await answer(r)
      if (typeof said !== 'number') return { ...said, host: 'push.example.com' }
      return { ok: true, host: 'push.example.com', status: said, headers: {}, text: '', cut: false }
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
      return requests.flatMap((r) => {
        const to = keys.get(r.url)
        if (!to || !r.body || (endpoint && r.url !== endpoint)) return []
        return [JSON.parse(openPush(r.body, to.own, to.auth)) as Message]
      })
    },
  }
}
export type PushService = ReturnType<typeof pushService>
