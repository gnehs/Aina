/**
 * A software passkey authenticator for tests: ES256, "none" attestation, discoverable. It produces
 * what a browser's credential.toJSON() would send, so the real @simplewebauthn/server verification
 * runs on it end to end.
 */

type Cbor = number | string | Uint8Array | ReadonlyMap<Cbor, Cbor>

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n]
  if (n < 0x100) return [(major << 5) | 24, n]
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff]
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

function cbor(v: Cbor): number[] {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v)
    return [...head(3, b.length), ...b]
  }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v]
  const out = head(5, v.size)
  for (const [k, val] of v) out.push(...cbor(k), ...cbor(val))
  return out
}

const b64url = (b: Uint8Array | ArrayBuffer) => Buffer.from(new Uint8Array(b)).toString('base64url')
const sha256 = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  return out
}

/** WebCrypto signs ECDSA as r‖s; WebAuthn wants ASN.1 DER. */
function der(raw: Uint8Array): Uint8Array {
  const int = (x: Uint8Array) => {
    let i = 0
    while (i < x.length - 1 && x[i] === 0) i++
    const t = x.slice(i)
    const v = (t[0] ?? 0) & 0x80 ? concat(new Uint8Array([0]), t) : t
    return concat(new Uint8Array([0x02, v.length]), v)
  }
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)))
  return concat(new Uint8Array([0x30, body.length]), body)
}

type Creation = { challenge: string; rp: { id: string }; user: { id: string } }
type Request = { challenge: string; rpId?: string }

export function createAuthenticator(origin: string) {
  const credentials: { id: Uint8Array; keys: CryptoKeyPair; rpId: string; userHandle: string; count: number }[] = []

  const clientData = (type: string, challenge: string) =>
    new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }))

  return {
    credentials,
    /** navigator.credentials.create(), then toJSON(). */
    async create(options: Creation) {
      const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair
      const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey)
      const id = crypto.getRandomValues(new Uint8Array(16))
      const cose = new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(jwk.x ?? '', 'base64url'))],
        [-3, new Uint8Array(Buffer.from(jwk.y ?? '', 'base64url'))],
      ])
      const authData = concat(
        await sha256(new TextEncoder().encode(options.rp.id)),
        new Uint8Array([0x45, 0, 0, 0, 0]),
        new Uint8Array(16),
        new Uint8Array([0, id.length]),
        id,
        new Uint8Array(cbor(cose)),
      )
      const attestation = new Map<Cbor, Cbor>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ])
      credentials.push({ id, keys, rpId: options.rp.id, userHandle: options.user.id, count: 0 })
      return {
        id: b64url(id),
        rawId: b64url(id),
        type: 'public-key',
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientData('webauthn.create', options.challenge)),
          attestationObject: b64url(new Uint8Array(cbor(attestation))),
          transports: ['internal'],
        },
      }
    },
    /** navigator.credentials.get() with the newest credential (or `pick`), then toJSON(). */
    async get(options: Request, pick = credentials.length - 1) {
      const c = credentials[pick]
      if (!c) throw new Error('no credential')
      c.count += 1
      const authData = concat(
        await sha256(new TextEncoder().encode(options.rpId ?? c.rpId)),
        new Uint8Array([0x05, (c.count >>> 24) & 0xff, (c.count >> 16) & 0xff, (c.count >> 8) & 0xff, c.count & 0xff]),
      )
      const data = clientData('webauthn.get', options.challenge)
      const signed = concat(authData, await sha256(data))
      const raw = new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, c.keys.privateKey, signed),
      )
      return {
        id: b64url(c.id),
        rawId: b64url(c.id),
        type: 'public-key',
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(data),
          authenticatorData: b64url(authData),
          signature: b64url(der(raw)),
          userHandle: c.userHandle,
        },
      }
    },
  }
}
