/**
 * Web Push's two standards: what a message is sealed with so that only the browser reads it (RFC 8291,
 * `aes128gcm`), and how the server shows the push service that it is the one the browser subscribed with
 * (RFC 8292, VAPID).
 */
import { createCipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto'
import { importJWK, type JWK, SignJWT } from 'jose'

const curve = 'prime256v1'
/** One record holds the whole message, so this only has to be at least its length. */
const recordSize = 4096

const derive = (key: Buffer, salt: Buffer, info: string | Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', key, salt, info, length))

/** A public key as the browser gives it: a point on the curve, uncompressed. */
export function isPushKey(p256dh: Buffer): boolean {
  if (p256dh.length !== 65 || p256dh[0] !== 4) return false
  const probe = createECDH(curve)
  probe.generateKeys()
  try {
    probe.computeSecret(p256dh)
    return true
  } catch {
    return false
  }
}

/** `fixed`: the standard's own example, for its test. Each message otherwise has a salt and a key of its own. */
export function sealPush(
  message: Buffer,
  to: { readonly p256dh: Buffer; readonly auth: Buffer },
  fixed?: { readonly salt: Buffer; readonly privateKey: Buffer },
): Buffer {
  const own = createECDH(curve)
  if (fixed) own.setPrivateKey(fixed.privateKey)
  else own.generateKeys()
  const ownPublic = own.getPublicKey()
  const salt = fixed?.salt ?? randomBytes(16)
  const about = Buffer.concat([Buffer.from('WebPush: info\0'), to.p256dh, ownPublic])
  const shared = derive(own.computeSecret(to.p256dh), to.auth, about, 32)
  const key = derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16)
  const nonce = derive(shared, salt, 'Content-Encoding: nonce\0', 12)
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  // 2: this is the last record.
  const body = [cipher.update(Buffer.concat([message, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]
  const size = Buffer.alloc(4)
  size.writeUInt32BE(recordSize)
  return Buffer.concat([salt, size, Buffer.from([ownPublic.length]), ownPublic, ...body])
}

export type VapidKey = JWK & { readonly x: string; readonly y: string; readonly d: string }

export const newVapidKey = (): VapidKey =>
  generateKeyPairSync('ec', { namedCurve: curve }).privateKey.export({ format: 'jwk' }) as VapidKey

/** What the browser is given to subscribe with. */
export const vapidPublicKey = (key: VapidKey): string =>
  Buffer.concat([Buffer.from([4]), Buffer.from(key.x, 'base64url'), Buffer.from(key.y, 'base64url')]).toString(
    'base64url',
  )

/** The standard allows a day at most. */
const headerLastsMs = 12 * 60 * 60_000
/** Long before it ends: a clock of theirs may be ahead, and a push service may hold a message for a while. */
const headerUsedMs = 6 * 60 * 60_000
const headersKept = 100

/**
 * The `authorization` header of a request to a push service, by its origin. Each is used again for hours, as
 * the standard asks (RFC 8292, section 5): the service then checks one signature and not one for every message.
 */
export function createVapidHeaders() {
  const made = new Map<string, { readonly from: string; readonly at: number; readonly header: Promise<string> }>()

  async function sign(key: VapidKey, audience: string, subject: string, now: number): Promise<string> {
    const token = await new SignJWT({})
      .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
      .setAudience(audience)
      .setSubject(subject)
      .setExpirationTime(Math.floor((now + headerLastsMs) / 1000))
      .sign(await importJWK(key, 'ES256'))
    return `vapid t=${token}, k=${vapidPublicKey(key)}`
  }

  return (key: VapidKey, audience: string, subject: string, now: number): Promise<string> => {
    const from = `${vapidPublicKey(key)} ${subject}`
    const held = made.get(audience)
    if (held?.from === from && now >= held.at && now - held.at < headerUsedMs) return held.header
    made.delete(audience)
    const header = sign(key, audience, subject, now)
    made.set(audience, { from, at: now, header })
    header.catch(() => made.delete(audience))
    // The origins come from browsers, so there may be any number of them.
    if (made.size > headersKept) made.delete(made.keys().next().value ?? audience)
    return header
  }
}
