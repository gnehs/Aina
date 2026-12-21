import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import type { UserId } from '../core/ids'
import { z } from '../core/schema'
import { isPast } from '../core/time'
import type { AinaDb, ChallengePurpose, PasskeyFacts } from '../store/aina-db'
import { hashToken } from './session'

/**
 * Who the passkeys belong to: the RP ID is the host of the first AINA_ORIGIN a browser may use
 * WebAuthn on, which is HTTPS or http://localhost (browsers refuse plain HTTP anywhere else).
 * null when there is none: passkeys are then hidden and every passkey endpoint refuses.
 */
export type RelyingParty = { readonly id: string; readonly name: string; readonly origins: readonly string[] }

export function relyingParty(origins: readonly string[]): RelyingParty | null {
  const usable = origins.flatMap((o) => {
    try {
      const u = new URL(o)
      return u.protocol === 'https:' || u.hostname === 'localhost' ? [u] : []
    } catch {
      return []
    }
  })
  const first = usable[0]
  if (!first) return null
  const id = first.hostname
  return {
    id,
    name: 'Aina',
    origins: usable.filter((u) => u.hostname === id || u.hostname.endsWith(`.${id}`)).map((u) => u.origin),
  }
}

export const passkeyPolicy = {
  /** How long a challenge waits for the browser. Matches the timeout given to the browser. */
  challengeMs: 5 * 60_000,
} as const

export type CreationOptions = PublicKeyCredentialCreationOptionsJSON
export type RequestOptions = PublicKeyCredentialRequestOptionsJSON

/** What a verified registration gives, ready for aina.insertPasskey. */
export type NewPasskey = {
  readonly credentialId: string
  readonly publicKey: string
  readonly counter: number
  readonly transports: readonly string[]
  readonly deviceType: 'singleDevice' | 'multiDevice'
  readonly backedUp: boolean
}

export type VerifiedChallenge = { readonly userId: UserId | null; readonly payload: string | null }

const b64url = z
  .string()
  .max(64 * 1024)
  .regex(/^[A-Za-z0-9_-]*$/)
const transports = ['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'] as const
type Transport = (typeof transports)[number]
const isTransport = (t: string): t is Transport => (transports as readonly string[]).includes(t)
const common = {
  id: b64url,
  rawId: b64url,
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults: z.looseObject({}).default({}),
}
/** The browser's credential.toJSON(), checked at the boundary before the library sees it. */
const RegistrationSchema = z
  .object({
    ...common,
    response: z.object({
      clientDataJSON: b64url,
      attestationObject: b64url,
      // Unknown transports from newer browsers are dropped, not refused.
      transports: z
        .array(z.string())
        .default([])
        .transform((ts) => ts.filter(isTransport)),
    }),
  })
  .transform(
    ({ authenticatorAttachment, ...rest }): RegistrationResponseJSON => ({
      ...rest,
      ...(authenticatorAttachment ? { authenticatorAttachment } : {}),
    }),
  )
const AuthenticationSchema = z
  .object({
    ...common,
    response: z.object({
      clientDataJSON: b64url,
      authenticatorData: b64url,
      signature: b64url,
      userHandle: b64url.optional(),
    }),
  })
  .transform(
    ({ authenticatorAttachment, response: { userHandle, ...response }, ...rest }): AuthenticationResponseJSON => ({
      ...rest,
      response: { ...response, ...(userHandle ? { userHandle } : {}) },
      ...(authenticatorAttachment ? { authenticatorAttachment } : {}),
    }),
  )

const iso = (t: number) => new Date(t).toISOString()
const fromB64url = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'))

/** The challenge the browser signed, read from clientDataJSON. */
function signedChallenge(clientDataJSON: string): string | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8'))
    const c = z.object({ challenge: b64url }).safeParse(parsed)
    return c.success ? c.data.challenge : null
  } catch {
    return null
  }
}

/**
 * A challenge is stored only as its hash and removed the first time anyone presents it. The bytes go
 * to the library; the browser signs their base64url form, which is what gets hashed.
 */
function issueChallenge(
  aina: AinaDb,
  purpose: ChallengePurpose,
  userId: UserId | null,
  payload: string | null,
  now: Date,
): Uint8Array<ArrayBuffer> {
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  aina.insertChallenge({
    hash: hashToken(Buffer.from(challenge).toString('base64url')),
    purpose,
    userId,
    payload,
    expiresAt: iso(now.getTime() + passkeyPolicy.challengeMs),
    now: now.toISOString(),
  })
  return challenge
}

function takeChallenge(aina: AinaDb, clientDataJSON: string, purpose: ChallengePurpose, now: Date) {
  const challenge = signedChallenge(clientDataJSON)
  const row = challenge ? aina.takeChallenge(hashToken(challenge)) : null
  if (!challenge || !row || row.purpose !== purpose || isPast(row.expiresAt, now.getTime())) return null
  return { challenge, row }
}

/** The WebAuthn user handle: the account id's bytes. Not personal data, and stable across renames. */
const userHandle = (userId: UserId) => new TextEncoder().encode(userId)

export async function registrationOptions(
  aina: AinaDb,
  rp: RelyingParty,
  account: { readonly userId: UserId; readonly username: string; readonly displayName: string },
  purpose: Exclude<ChallengePurpose, 'login'>,
  payload: string | null,
  now: Date = new Date(),
): Promise<CreationOptions> {
  return generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: account.username,
    userDisplayName: account.displayName,
    userID: userHandle(account.userId),
    challenge: issueChallenge(aina, purpose, account.userId, payload, now),
    timeout: passkeyPolicy.challengeMs,
    attestationType: 'none',
    excludeCredentials: aina
      .passkeysOf(account.userId)
      .map((p) => ({ id: p.credentialId, transports: [...p.transports] })),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
  })
}

/**
 * A registration response → the new passkey and the challenge it answered, or null. The challenge is
 * used up whether or not the rest verifies.
 */
export async function verifyRegistration(
  aina: AinaDb,
  rp: RelyingParty,
  raw: unknown,
  purpose: Exclude<ChallengePurpose, 'login'>,
  now: Date = new Date(),
): Promise<{ challenge: VerifiedChallenge; passkey: NewPasskey } | null> {
  const parsed = RegistrationSchema.safeParse(raw)
  if (!parsed.success) return null
  const response = parsed.data
  const taken = takeChallenge(aina, response.response.clientDataJSON, purpose, now)
  if (!taken) return null
  try {
    const v = await verifyRegistrationResponse({
      response,
      expectedChallenge: taken.challenge,
      expectedOrigin: [...rp.origins],
      expectedRPID: rp.id,
      requireUserVerification: false,
    })
    if (!v.verified) return null
    const { credential, credentialDeviceType, credentialBackedUp } = v.registrationInfo
    return {
      challenge: { userId: taken.row.userId, payload: taken.row.payload },
      passkey: {
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ?? response.response.transports ?? [],
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
      },
    }
  } catch {
    return null
  }
}

/**
 * A login challenge is not stored: it is a nonce and an expiry, signed with a key kept in aina.db.
 * Anyone may ask for one as often as they like (the login page asks on every load) without writing
 * a row or using up anything that someone else needs. It becomes a row only when an assertion that
 * signed it is checked (spendLoginChallenge), so each one still works once.
 */
const loginChallengeKey = (aina: AinaDb) =>
  Buffer.from(
    aina.serverKey('passkey-login', () =>
      Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'),
    ),
    'base64url',
  )

const macOf = (key: Buffer, body: Uint8Array) =>
  createHmac('sha256', key).update('aina passkey login').update(body).digest().subarray(0, 16)

function signLoginChallenge(aina: AinaDb, now: Date): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(24)
  body.set(crypto.getRandomValues(new Uint8Array(16)))
  new DataView(body.buffer).setBigUint64(16, BigInt(now.getTime() + passkeyPolicy.challengeMs))
  const challenge = new Uint8Array(40)
  challenge.set(body)
  challenge.set(macOf(loginChallengeKey(aina), body), 24)
  return challenge
}

/** The signed challenge's expiry, or null when it is not one this server signed. */
function loginChallengeExpiry(aina: AinaDb, challenge: string): number | null {
  const bytes = Buffer.from(challenge, 'base64url')
  if (bytes.length !== 40) return null
  const body = bytes.subarray(0, 24)
  if (!timingSafeEqual(bytes.subarray(24), macOf(loginChallengeKey(aina), body))) return null
  return Number(body.readBigUInt64BE(16))
}

/** A login challenge this server signed, unexpired and not used before; it is used up now. */
function spendLoginChallenge(aina: AinaDb, clientDataJSON: string, now: Date): string | null {
  const challenge = signedChallenge(clientDataJSON)
  const expiry = challenge ? loginChallengeExpiry(aina, challenge) : null
  if (!challenge || expiry === null || expiry <= now.getTime()) return null
  return aina.spendChallenge(hashToken(challenge), iso(expiry), now.toISOString()) ? challenge : null
}

export async function authenticationOptions(
  aina: AinaDb,
  rp: RelyingParty,
  now: Date = new Date(),
): Promise<RequestOptions> {
  return generateAuthenticationOptions({
    rpID: rp.id,
    allowCredentials: [],
    userVerification: 'preferred',
    timeout: passkeyPolicy.challengeMs,
    challenge: signLoginChallenge(aina, now),
  })
}

export type PasskeyAssertion =
  | { readonly ok: true; readonly passkey: PasskeyFacts }
  /** No passkey with this credential ID: the browser may tell its password manager to forget it. */
  | { readonly ok: false; readonly reason: 'unknown_credential' }
  | { readonly ok: false; readonly reason: 'invalid' }

/** An assertion → the passkey that signed it. Updates its counter and last use. */
export async function verifyAuthentication(
  aina: AinaDb,
  rp: RelyingParty,
  raw: unknown,
  now: Date = new Date(),
): Promise<PasskeyAssertion> {
  const parsed = AuthenticationSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'invalid' }
  const response = parsed.data
  const challenge = spendLoginChallenge(aina, response.response.clientDataJSON, now)
  if (!challenge) return { ok: false, reason: 'invalid' }
  const passkey = aina.passkeyByCredentialId(response.id)
  if (!passkey) return { ok: false, reason: 'unknown_credential' }
  const handle = response.response.userHandle
  if (handle && handle !== Buffer.from(userHandle(passkey.userId)).toString('base64url')) {
    return { ok: false, reason: 'invalid' }
  }
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: [...rp.origins],
      expectedRPID: rp.id,
      credential: {
        id: passkey.credentialId,
        publicKey: fromB64url(passkey.publicKey),
        counter: passkey.counter,
        transports: [...passkey.transports],
      },
      requireUserVerification: false,
    })
    if (!v.verified) return { ok: false, reason: 'invalid' }
    aina.touchPasskey(passkey.id, v.authenticationInfo.newCounter, now.toISOString())
    return { ok: true, passkey }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}
