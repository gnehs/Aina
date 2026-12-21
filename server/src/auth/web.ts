import type { Via } from '../core/actor'
import { newId, type UserId } from '../core/ids'
import { z } from '../core/schema'
import type { AinaDb } from '../store/aina-db'
import { acceptInvite, completeReset, type NewAccount, openInvite } from './invites'
import {
  type Client,
  completeSetup,
  describeDevice,
  linkAccount,
  loginPolicy,
  type Profile,
  redeemLoginLink,
  sessionFromLogin,
  setupLinkUsable,
  startLogin,
} from './logins'
import {
  authenticationOptions,
  type RelyingParty,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './passkeys'
import { hashPassword, passwordLogin, passwordLoginEnabled } from './passwords'
import { createThrottle, type Throttle } from './throttle'

/** Unauthenticated callers may ask for passkey options this often per address before waiting. */
const optionsThrottlePolicy = { free: { ip: 60 }, baseMs: 1000, maxMs: 60_000 }

const InvitePayload = z.object({
  inviteId: z.string(),
  username: z.string(),
  displayName: z.string(),
  timezone: z.string(),
})

const parsePayload = <T>(schema: z.ZodType<T>, payload: string | null): T | null => {
  if (!payload) return null
  try {
    const r = schema.safeParse(JSON.parse(payload))
    return r.success ? r.data : null
  } catch {
    return null
  }
}

/**
 * Every login ceremony the web runs before there is a Session, in one place. The HTTP adapter parses
 * the wire and calls these; each ends in startLogin() and returns the cookie secret.
 */
export function createWebAuth(
  aina: AinaDb,
  opts: { readonly rp: RelyingParty | null; readonly throttle?: Throttle; readonly via?: Via },
) {
  const { rp } = opts
  const throttle = opts.throttle ?? createThrottle()
  const optionsThrottle = createThrottle(optionsThrottlePolicy)
  const via: Via = opts.via ?? { kind: 'web' }

  /** Options cost a row in aina.db, so an address asking too often waits. */
  const optionsAllowed = (client: Client) => {
    const keys = client.ip ? [`ip:${client.ip}`] : []
    const now = Date.now()
    if (optionsThrottle.wait(keys, now) > 0) return false
    optionsThrottle.failed(keys, now)
    return true
  }

  return {
    rp,
    session: (secret: string) => sessionFromLogin(aina, secret, via),
    /** Which ways of logging in the login page should offer. */
    methods: () => ({ password: passwordLoginEnabled(aina), passkey: rp !== null }),

    /** The display name a login link would log in as, for the confirm page; null when unusable. */
    loginLinkName: (token: string) => linkAccount(aina, token, 'login')?.user.name ?? null,
    redeemLoginLink: (token: string, client: Client) => redeemLoginLink(aina, token, client),
    setupLinkUsable: (token: string) => setupLinkUsable(aina, token),
    completeSetup: (token: string, profile: Profile, client: Client) => completeSetup(aina, token, profile, client),

    passwordLogin: (input: { username: string; password: string }, client: Client) =>
      passwordLogin(aina, throttle, input, client),

    async passkeyLoginOptions(client: Client) {
      if (!rp) return null
      if (!optionsAllowed(client)) return 'throttled' as const
      return authenticationOptions(aina, rp)
    },

    async passkeyLogin(raw: unknown, client: Client) {
      if (!rp) return { ok: false, reason: 'invalid' } as const
      const r = await verifyAuthentication(aina, rp, raw)
      if (!r.ok) return r
      const user = aina.user(r.passkey.userId)
      if (!user || user.disabled) return { ok: false, reason: 'invalid' } as const
      return {
        ok: true,
        secret: startLogin(aina, user.id, { kind: 'passkey', passkeyId: r.passkey.id }, client),
      } as const
    },

    /** What the invite page shows, or null for an unusable invite. */
    invite(token: string) {
      const invite = openInvite(aina, token)
      return invite ? { username: invite.username, isAdmin: invite.isAdmin } : null
    },

    async acceptInviteWithPassword(token: string, account: NewAccount, password: string, client: Client) {
      if (!openInvite(aina, token)) return null
      const hash = await hashPassword(password)
      return acceptInvite(aina, token, account, { kind: 'password', hash }, client)
    },

    async invitePasskeyOptions(token: string, account: NewAccount, client: Client) {
      const invite = openInvite(aina, token)
      if (!rp || !invite) return null
      const username = invite.username ?? account.username
      if (aina.userByUsername(username)) return { ok: false, reason: 'taken' } as const
      if (!optionsAllowed(client)) return { ok: false, reason: 'throttled' } as const
      const userId: UserId = newId.user()
      const payload = JSON.stringify({ inviteId: invite.id, ...account, username })
      const options = await registrationOptions(
        aina,
        rp,
        { userId, username, displayName: account.displayName },
        'invite',
        payload,
      )
      return { ok: true, options } as const
    },

    async acceptInviteWithPasskey(token: string, raw: unknown, client: Client) {
      if (!rp || !openInvite(aina, token)) return null
      const verified = await verifyRegistration(aina, rp, raw, 'invite')
      const payload = parsePayload(InvitePayload, verified?.challenge.payload ?? null)
      const userId = verified?.challenge.userId
      if (!verified || !payload || !userId) return null
      const { inviteId, ...account } = payload
      const credential = { kind: 'passkey', passkey: verified.passkey, name: describeDevice(client.userAgent) } as const
      return acceptInvite(aina, token, account, credential, client, { userId, inviteId })
    },

    /** Who a reset link is for, or null when it is not usable. */
    resetAccount(token: string) {
      const found = linkAccount(aina, token, 'reset')
      return found ? { username: found.user.username, displayName: found.user.name } : null
    },

    async resetWithPassword(token: string, password: string, client: Client) {
      if (!linkAccount(aina, token, 'reset')) return null
      const hash = await hashPassword(password)
      return completeReset(aina, token, { kind: 'password', hash }, client)
    },

    async resetPasskeyOptions(token: string, client: Client) {
      const found = linkAccount(aina, token, 'reset')
      if (!rp || !found) return null
      if (!optionsAllowed(client)) return 'throttled' as const
      return registrationOptions(
        aina,
        rp,
        { userId: found.user.id, username: found.user.username ?? found.user.id, displayName: found.user.name },
        'reset',
        found.link.id,
      )
    },

    async resetWithPasskey(token: string, raw: unknown, client: Client) {
      if (!rp || !linkAccount(aina, token, 'reset')) return null
      const verified = await verifyRegistration(aina, rp, raw, 'reset')
      const userId = verified?.challenge.userId
      const linkId = verified?.challenge.payload
      if (!verified || !userId || !linkId) return null
      const credential = { kind: 'passkey', passkey: verified.passkey, name: describeDevice(client.userAgent) } as const
      return completeReset(aina, token, credential, client, { userId, linkId })
    },

    /** Seconds a login cookie may live in the browser; the server enforces the real limits. */
    cookieMaxAge: Math.floor(loginPolicy.absoluteMs / 1000),
  }
}

export type WebAuth = ReturnType<typeof createWebAuth>
