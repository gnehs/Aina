import type { Via } from '../core/actor'
import { type LoginId, newId, type UserId } from '../core/ids'
import { z } from '../core/schema'
import { ssoOnly } from '../store/account-state'
import type { AinaDb } from '../store/aina-db'
import { rememberDevice } from './devices'
import { acceptInvite, completeReset, type NewAccount, openInvite } from './invites'
import type { Limits } from './limits'
import {
  type Client,
  completeSetup,
  describeDevice,
  linkAccount,
  loginPolicy,
  type Profile,
  redeemLoginLink,
  replaceLogin,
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
import { type Argon2Queue, passwordLogin, passwordLoginEnabled } from './passwords'
import { hashToken } from './session'
import { localPath, type SsoOutcome, type SsoPurpose, ssoPolicy } from './sso'
import type { SsoNow } from './sso-now'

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
  opts: {
    /** null when no address Aina is opened at can use passkeys. Asked each time, as all settings are. */
    readonly rp: () => RelyingParty | null
    readonly limits: Limits
    readonly argon2: Argon2Queue
    readonly sso: SsoNow
    readonly via?: Via
  },
) {
  const { limits, argon2 } = opts
  const via: Via = opts.via ?? { kind: 'web' }
  /** Every ceremony asks these, invites and resets included, so SSO-only closes them all at once. */
  const onlySso = () => ssoOnly(aina, opts.sso.now()?.config.issuer ?? null)
  const passwordOn = () => passwordLoginEnabled(aina) && !onlySso()
  const relyingParty = () => (onlySso() ? null : opts.rp())

  const startSso = async (origin: string, purpose: SsoPurpose, sso = opts.sso.now()) =>
    sso ? ((await sso.start(purpose, origin)) ?? ('unavailable' as const)) : null

  return {
    session: (secret: string) => sessionFromLogin(aina, secret, via),
    /** Which ways of logging in the login page should offer. */
    methods() {
      const sso = opts.sso.now()
      return {
        password: passwordOn(),
        passkey: relyingParty() !== null,
        sso: sso ? { name: sso.config.name } : null,
        ssoOnly: onlySso(),
      }
    },

    /** The display name a login link would log in as, for the confirm page; null when unusable. */
    loginLinkName: (token: string) => linkAccount(aina, token, 'login')?.user.name ?? null,
    redeemLoginLink: (token: string, client: Client) => redeemLoginLink(aina, token, client),
    setupLinkUsable: (token: string) => setupLinkUsable(aina, token),
    completeSetup: (token: string, profile: Profile, client: Client) => completeSetup(aina, token, profile, client),

    async passwordLogin(input: { username: string; password: string }, client: Client) {
      if (!passwordOn()) return { ok: false, reason: 'disabled' } as const
      return passwordLogin({ aina, limits, argon2 }, input, client)
    },

    /**
     * After any login: what this browser's device cookie should hold, with a token for the account
     * the login is for (auth/devices.ts). null when the secret names no login.
     */
    rememberDevice(secret: string, client: Client): string[] | null {
      const login = aina.loginByHash(hashToken(secret))
      return login ? rememberDevice(aina, login.userId, client.devices) : null
    },

    replaceLogin: (before: string, after: string) => replaceLogin(aina, before, after),

    /** Free to ask for: the challenge is signed, not stored (auth/passkeys.ts). */
    async passkeyLoginOptions() {
      const rp = relyingParty()
      return rp ? authenticationOptions(aina, rp) : null
    },

    /** Failed assertions are what one address may only make so many of. */
    async passkeyLogin(raw: unknown, client: Client) {
      const rp = relyingParty()
      if (!rp) return { ok: false, reason: 'invalid' } as const
      const taken = client.ip ? limits.take([{ kind: 'passkey', id: client.ip }]) : null
      if (taken && !taken.ok) return { ok: false, reason: 'throttled', retryAfterMs: taken.retryAfterMs } as const
      const r = await verifyAuthentication(aina, rp, raw)
      if (!r.ok) return r
      const user = aina.user(r.passkey.userId)
      if (!user || user.disabled) return { ok: false, reason: 'invalid' } as const
      taken?.refund()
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
      if (!passwordOn() || !openInvite(aina, token)) return null
      const hash = await argon2.hash(password)
      return acceptInvite(aina, token, account, { kind: 'password', hash }, client)
    },

    async invitePasskeyOptions(token: string, account: NewAccount) {
      const rp = relyingParty()
      const invite = openInvite(aina, token)
      if (!rp || !invite) return null
      // Whether the name is taken is answered only on redemption, where acceptInvite counts it.
      const username = invite.username ?? account.username
      const userId: UserId = newId.user()
      const payload = JSON.stringify({ inviteId: invite.id, ...account, username })
      return registrationOptions(aina, rp, { userId, username, displayName: account.displayName }, 'invite', payload)
    },

    async acceptInviteWithPasskey(token: string, raw: unknown, client: Client) {
      const rp = relyingParty()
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
      if (!passwordOn() || !linkAccount(aina, token, 'reset')) return null
      const hash = await argon2.hash(password)
      return completeReset(aina, token, { kind: 'password', hash }, client)
    },

    async resetPasskeyOptions(token: string) {
      const rp = relyingParty()
      const found = linkAccount(aina, token, 'reset')
      if (!rp || !found) return null
      return registrationOptions(
        aina,
        rp,
        { userId: found.user.id, username: found.user.username, displayName: found.user.name },
        'reset',
        found.link.id,
      )
    },

    async resetWithPasskey(token: string, raw: unknown, client: Client) {
      const rp = relyingParty()
      if (!rp || !linkAccount(aina, token, 'reset')) return null
      const verified = await verifyRegistration(aina, rp, raw, 'reset')
      const userId = verified?.challenge.userId
      const linkId = verified?.challenge.payload
      if (!verified || !userId || !linkId) return null
      const credential = { kind: 'passkey', passkey: verified.passkey, name: describeDevice(client.userAgent) } as const
      return completeReset(aina, token, credential, client, { userId, linkId })
    },

    /**
     * The way to the identity service for each thing SSO can do. null: SSO is not set up, or the invite
     * or reset link is not usable. 'unavailable': the identity service did not answer.
     */
    ssoLogin: (origin: string, input: { returnTo?: string | undefined; timezone: string }) =>
      startSso(origin, { kind: 'login', returnTo: localPath(input.returnTo), timezone: input.timezone }),
    ssoLink: (origin: string, loginId: LoginId) => startSso(origin, { kind: 'link', loginId }),
    /** Settings an admin has not saved yet, tried by the login that wrote them (auth/sso-now.ts). */
    async ssoTry(origin: string, loginId: LoginId, draft: string) {
      const found = opts.sso.draft(draft, loginId)
      return found ? startSso(origin, { kind: 'try', loginId, draft }, found.sso) : null
    },
    async ssoInvite(origin: string, token: string, account: NewAccount) {
      const invite = openInvite(aina, token)
      if (!invite) return null
      return startSso(origin, {
        kind: 'invite',
        token,
        account: { ...account, username: invite.username ?? account.username },
      })
    },
    ssoReset: async (origin: string, token: string) =>
      linkAccount(aina, token, 'reset') ? startSso(origin, { kind: 'reset', token }) : null,

    /** The answer the identity service sent the browser back with. `login` is the login cookie it has, if any. */
    async ssoCallback(
      query: URLSearchParams,
      browser: { flow: string | null; login: string | null },
      client: Client,
    ): Promise<SsoOutcome | null> {
      const actor = browser.login ? sessionFromLogin(aina, browser.login, via)?.actor : null
      const login = actor?.kind === 'human' ? { id: actor.loginId, userId: actor.userId } : null
      return opts.sso.complete(query, { flow: browser.flow, login, client })
    },
    ssoFlowMaxAge: Math.floor(ssoPolicy.flowMs / 1000),

    /** Seconds a login cookie may live in the browser; the server enforces the real limits. */
    cookieMaxAge: Math.floor(loginPolicy.absoluteMs / 1000),
  }
}

export type WebAuth = ReturnType<typeof createWebAuth>
