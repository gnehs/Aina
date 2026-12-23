import { createHmac, timingSafeEqual } from 'node:crypto'
import type { LoginId, UserId } from '../core/ids'
import { DisplayNameSchema, UsernameSchema, z } from '../core/schema'
import type { SettingId, SettingValue } from '../core/settings'
import { text } from '../core/text'
import { isPast } from '../core/time'
import { changeAdmin } from '../store/account-state'
import type { AinaDb, SecurityActor } from '../store/aina-db'
import type { JoinedBy } from '../store/identities'
import { acceptInvite, completeReset } from './invites'
import type { Limits } from './limits'
import { type Client, describeDevice, randomSecret, startLogin } from './logins'
import { createOidcClient, OidcError, type OidcIdentity } from './oidc'
import { hashToken } from './session'

/** SSO as an admin set it up on the settings page, or the deployer in the environment (AINA_OIDC_*). */
export type SsoConfig = {
  readonly issuer: string
  readonly clientId: string
  readonly clientSecret: string | null
  /** What the button calls the identity service. */
  readonly name: string
  /**
   * People in this group get an account at their first login, and have to be in it at the later ones.
   * null: they need an invite, or to be in the directory.
   */
  readonly group: string | null
  /** Whoever is in this group is an admin, decided again at every SSO login. null: SSO leaves admins alone. */
  readonly adminGroup: string | null
}

/** null while there is no identity service, or not all it takes to use one. */
export function ssoConfigOf(value: <I extends SettingId>(id: I) => SettingValue<I>): SsoConfig | null {
  const [issuer, clientId] = [value('sso.issuer'), value('sso.client_id')]
  if (!issuer || !clientId) return null
  return {
    issuer,
    clientId,
    clientSecret: value('sso.client_secret'),
    name: value('sso.name'),
    group: value('sso.group'),
    adminGroup: value('sso.admin_group'),
  }
}

/** Whether both ask the same of whoever logs in, whatever the button is called. */
export const sameSso = (a: SsoConfig | null, b: SsoConfig | null): boolean =>
  a !== null && b !== null && JSON.stringify({ ...a, name: '' }) === JSON.stringify({ ...b, name: '' })

export const ssoPolicy = {
  /** How long someone may take at the identity service. */
  flowMs: 10 * 60_000,
  /** SSO-only may be turned on this long after the admin's own SSO login: it works now, not once upon a time. */
  confirmedForMs: 15 * 60_000,
} as const

const FlowSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
  redirectUri: z.string(),
  expiresAt: z.number(),
  purpose: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('login'), returnTo: z.string(), timezone: z.string() }),
    z.object({ kind: z.literal('link'), loginId: z.string() }),
    z.object({
      kind: z.literal('invite'),
      token: z.string(),
      account: z.object({ username: z.string(), displayName: z.string(), timezone: z.string() }),
    }),
    z.object({ kind: z.literal('reset'), token: z.string() }),
    z.object({ kind: z.literal('try'), loginId: z.string(), draft: z.string() }),
  ]),
})
type Flow = z.infer<typeof FlowSchema>
/** What the person set out to do. It decides what a verified identity is allowed to change. */
export type SsoPurpose = Flow['purpose']

/**
 * not_allowed covers a disabled account, someone outside the group or no longer in it, and someone the
 * directory has turned off. They get the same answer, so it never says whether an account exists.
 */
export type SsoFailure =
  | 'unavailable'
  | 'cancelled'
  | 'expired'
  | 'rejected'
  | 'throttled'
  | 'not_allowed'
  | 'linked_elsewhere'
  | 'already_linked'
  | 'username_taken'

/** What a login with settings that are not saved yet found out. It changed nothing. */
export type Tried = {
  readonly username: string | null
  readonly displayName: string | null
  /** Whose account that person's identity opens: the admin's own, someone else's or nobody's. */
  readonly account: 'mine' | 'other' | 'none'
  /** Whether they are in the group that may join. null when there is none. */
  readonly member: boolean | null
  /** Whether they are in the admin group. null when there is none. */
  readonly admin: boolean | null
}

export type SsoOutcome =
  /**
   * `secret` is the new login's cookie; null when a link was added to the login there already is.
   * `https`: the browser has Aina open over HTTPS. The way back carries no Origin to tell by.
   */
  | { readonly ok: true; readonly to: string; readonly secret: string | null; readonly https: boolean }
  | { readonly ok: false; readonly to: string; readonly reason: SsoFailure }

/** The browser that came back: its flow cookie, and the login it has, if any. */
export type Returning = {
  readonly flow: string | null
  readonly login: { readonly id: LoginId; readonly userId: UserId } | null
  readonly client: Client
}

/**
 * A path on this site, or '/'. Resolving it first is what catches `//host`, `/\host` and `/.//host`,
 * which browsers read as another site.
 */
export function localPath(raw: string | undefined): string {
  const here = 'http://here.invalid'
  if (!raw?.startsWith('/') || raw.length > 512 || !URL.canParse(raw, here)) return '/'
  const u = new URL(raw, here)
  return u.origin === here && !u.pathname.startsWith('//') ? u.pathname + u.search : '/'
}

/** An account name from the one at the identity service, which allows more than Aina does. */
function usernameFrom(aina: AinaDb, preferred: string | undefined): string {
  const folded = (preferred ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/@.*$/, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 28)
  const base = UsernameSchema.safeParse(folded).success ? folded : 'user'
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? base : `${base}-${n}`
    if (!aina.userByUsername(name)) return name
  }
  return `user-${hashToken(randomSecret()).slice(0, 16)}`
}

const displayNameFrom = (identity: OidcIdentity, username: string) => {
  // Cut to what Aina stores, without leaving half of a surrogate pair at the end.
  const name = DisplayNameSchema.safeParse(
    (identity.name ?? '')
      .trim()
      .slice(0, 64)
      .replace(/[\uD800-\uDBFF]$/, ''),
  )
  return name.success ? name.data : username
}

/**
 * What failed, as one short line of the log. The browser and the identity service both get to write some of
 * it, so nothing in it may end the line, move the cursor or reorder the text.
 */
const logLine = (message: string) => message.slice(0, 300).replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')

export type SsoOptions = {
  readonly limits: Limits
  readonly log: (message: string) => void
  readonly timing?: Parameters<typeof createOidcClient>[1]
}

/**
 * The flow lives in a cookie in the browser that started it, signed, so starting one costs no row
 * and an answer opened in any other browser has no flow to complete.
 */
function flowSeal(aina: AinaDb) {
  const mac = (body: string) =>
    createHmac('sha256', aina.serverKey('sso-flow', randomSecret)).update(`aina sso flow ${body}`).digest()
  return {
    seal(flow: Flow) {
      const body = Buffer.from(JSON.stringify(flow)).toString('base64url')
      return `${body}.${mac(body).toString('base64url')}`
    },
    unseal(cookie: string | null): Flow | null {
      const [body = '', sent = ''] = cookie?.split('.') ?? []
      const given = Buffer.from(sent, 'base64url')
      const expected = mac(body)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
      const parsed = FlowSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
      return parsed.success ? parsed.data : null
    },
  }
}
/** The draft a browser's flow is trying out, if that is what it is for. */
export function draftOf(aina: AinaDb, cookie: string | null): string | null {
  const purpose = flowSeal(aina).unseal(cookie)?.purpose
  return purpose?.kind === 'try' ? purpose.draft : null
}

export function createSso(
  aina: AinaDb,
  config: SsoConfig,
  opts: SsoOptions & {
    /** For settings that are only being tried: no login of theirs does anything but this. */
    readonly onTried?: (found: Tried) => void
  },
) {
  const oidc = createOidcClient(config, opts.timing)
  const wantsGroups = config.group !== null || config.adminGroup !== null
  const service: SecurityActor = { kind: 'idp', name: config.name }
  const logFailure = (why: string) => opts.log(text.cli.ssoFailed(config.name, logLine(why)))

  const { seal, unseal } = flowSeal(aina)

  /** Where the browser goes when the flow ends, and where a failure is explained. */
  const back = (purpose: SsoPurpose): string => {
    switch (purpose.kind) {
      case 'login':
        return purpose.returnTo
      case 'link':
        return '/settings/login'
      case 'invite':
        return `/auth/invite/${purpose.token}`
      case 'reset':
        return `/auth/reset/${purpose.token}`
      case 'try':
        return `/admin/login?try=${purpose.draft}`
    }
  }

  const inGroup = (identity: OidcIdentity, group: string | null) =>
    group !== null && (identity.groups?.includes(group) ?? false)

  /**
   * Admin follows the group at every SSO login. Naming no groups counts as being in none: people can
   * withhold that at the identity service, and must not keep a right by doing so. The last enabled
   * admin keeps it whatever the group says, or nobody could manage the site.
   */
  const followAdminGroup = (userId: UserId, identity: OidcIdentity, at: string) => {
    if (config.adminGroup !== null) changeAdmin(aina, userId, inGroup(identity, config.adminGroup), service, at)
  }

  const inDirectory = (identity: OidcIdentity) =>
    aina.directory.personBySubject(config.issuer, identity.subject) !== null

  /** What lets someone without an account get one by logging in, or null when nothing does. */
  const joining = (identity: OidcIdentity): JoinedBy | null => {
    const member = inGroup(identity, config.group)
    // Before there is any account, only an admin may be the first: anyone else would use up the setup link.
    if (aina.userCount() === 0) {
      if (!inGroup(identity, config.adminGroup)) return null
      return member ? 'group' : 'admin_group'
    }
    if (config.group !== null) return member ? 'group' : null
    return inDirectory(identity) ? 'directory' : null
  }

  /**
   * Whether what made the account still holds. A group that is no longer configured asks nothing of
   * anyone: taking the setting away must not lock out everyone who came in by it.
   */
  const stillMeets = (joinedBy: JoinedBy, identity: OidcIdentity): boolean => {
    switch (joinedBy) {
      case 'group':
        return config.group === null || inGroup(identity, config.group)
      case 'admin_group':
        return config.adminGroup === null || inGroup(identity, config.adminGroup) || inGroup(identity, config.group)
      case 'directory':
        return inDirectory(identity)
    }
  }

  type Finished = { readonly secret: string | null } | { readonly reason: SsoFailure }

  function logIn(
    purpose: Extract<SsoPurpose, { kind: 'login' }>,
    identity: OidcIdentity,
    from: Returning,
    now: Date,
  ): Finished {
    const at = now.toISOString()
    const label = identity.username ?? null
    const linked = aina.identities.bySubject(config.issuer, identity.subject)
    let userId: UserId
    if (linked) {
      userId = linked.userId
      if (linked.joinedBy !== null && !stillMeets(linked.joinedBy, identity)) {
        // The account stays, with whatever else opens it, but not as an admin the group no longer names.
        if (!inGroup(identity, config.adminGroup)) followAdminGroup(userId, identity, at)
        return { reason: 'not_allowed' }
      }
      aina.identities.touch(linked.id, label, at)
    } else {
      const joinedBy = joining(identity)
      if (!joinedBy) return { reason: 'not_allowed' }
      const username = usernameFrom(aina, identity.username)
      const name = displayNameFrom(identity, username)
      userId = aina.createUser({ username, name, timezone: purpose.timezone })
      aina.identities.link({ issuer: config.issuer, subject: identity.subject, userId, label, joinedBy, at })
    }
    followAdminGroup(userId, identity, at)
    // Logging in again in the same browser replaces its login instead of leaving one nobody can use.
    if (from.login?.userId === userId) aina.deleteLogin(from.login.id)
    return { secret: startLogin(aina, userId, { kind: 'sso' }, from.client, now) }
  }

  /** Links only to the login that started it, so nobody can be sent an answer that links someone else's identity. */
  function link(
    purpose: Extract<SsoPurpose, { kind: 'link' }>,
    identity: OidcIdentity,
    from: Returning,
    now: Date,
  ): Finished {
    // Looked up again: the login may have ended while the identity service was answering.
    if (from.login?.id !== purpose.loginId) return { reason: 'expired' }
    const { userId } = from.login
    if (!aina.loginsOf(userId).some((l) => l.id === purpose.loginId)) return { reason: 'expired' }
    const holder = aina.identities.bySubject(config.issuer, identity.subject)
    if (holder) return holder.userId === userId ? { secret: null } : { reason: 'linked_elsewhere' }
    if (aina.identities.ofUser(config.issuer, userId)) return { reason: 'already_linked' }
    const at = now.toISOString()
    const label = identity.username ?? null
    const { issuer } = config
    const { subject } = identity
    // Unlinking and linking the same person again does not turn a group's member into someone allowed by hand.
    const joinedBy = aina.identities.joinedBefore(issuer, subject, userId)
    aina.identities.link({ issuer, subject, userId, label, joinedBy, at })
    const device = describeDevice(from.client.userAgent)
    aina.addSecurityEvent(userId, { kind: 'sso_linked', by: { kind: 'self' }, device, ip: from.client.ip, label }, at)
    return { secret: null }
  }

  /** Tells what a login with these settings would find, for the login that asked, and changes nothing. */
  function tryOut(purpose: Extract<SsoPurpose, { kind: 'try' }>, identity: OidcIdentity, from: Returning): Finished {
    if (!opts.onTried || from.login?.id !== purpose.loginId) return { reason: 'expired' }
    const holder = aina.identities.bySubject(config.issuer, identity.subject)?.userId
    opts.onTried({
      username: identity.username ?? null,
      displayName: identity.name ?? null,
      account: holder === undefined ? 'none' : holder === from.login.userId ? 'mine' : 'other',
      member: config.group === null ? null : inGroup(identity, config.group),
      admin: config.adminGroup === null ? null : inGroup(identity, config.adminGroup),
    })
    return { secret: null }
  }

  const credentialOf = (identity: OidcIdentity) =>
    ({ kind: 'sso', issuer: config.issuer, subject: identity.subject, label: identity.username ?? null }) as const

  /** An invite or a reset link just linked this person and logged them in: the admin group counts there too. */
  function entered(secret: string, identity: OidcIdentity, now: Date): Finished {
    const userId = aina.identities.bySubject(config.issuer, identity.subject)?.userId
    if (userId) followAdminGroup(userId, identity, now.toISOString())
    return { secret }
  }

  function finish(purpose: SsoPurpose, identity: OidcIdentity, from: Returning, now: Date): Finished {
    if (purpose.kind === 'try') return tryOut(purpose, identity, from)
    // Settings that are not saved open nothing.
    if (opts.onTried) return { reason: 'expired' }
    // Unlinking first, or coming in through another door, is no way around having been turned off.
    const off =
      aina.directory.personBySubject(config.issuer, identity.subject)?.active === false ||
      aina.identities.accountsOf(config.issuer, identity.subject).some((id) => aina.user(id)?.disabled !== false)
    if (off) return { reason: 'not_allowed' }
    switch (purpose.kind) {
      case 'login':
        return logIn(purpose, identity, from, now)
      case 'link':
        return link(purpose, identity, from, now)
      case 'invite': {
        const r = acceptInvite(aina, purpose.token, purpose.account, credentialOf(identity), from.client, {}, now)
        if (!r) return { reason: 'expired' }
        if (!r.ok) return { reason: r.reason === 'taken' ? 'username_taken' : 'linked_elsewhere' }
        return entered(r.secret, identity, now)
      }
      case 'reset': {
        const secret = completeReset(aina, purpose.token, credentialOf(identity), from.client, {}, now)
        return secret ? entered(secret, identity, now) : { reason: 'linked_elsewhere' }
      }
    }
  }

  return {
    config,
    /** Asks the identity service about these settings, without anyone logging in. */
    probe: (redirectUri: string) => oidc.probe(redirectUri),

    /**
     * Where to send the browser, and the flow to keep in its cookie meanwhile. `origin` is the address
     * this browser has Aina open at; the identity service must have its callback registered.
     */
    async start(
      purpose: SsoPurpose,
      origin: string,
      now: Date = new Date(),
    ): Promise<{ readonly url: string; readonly flow: string } | null> {
      const flow: Flow = {
        state: randomSecret(),
        nonce: randomSecret(),
        verifier: randomSecret(),
        redirectUri: `${origin}/auth/sso/callback`,
        expiresAt: now.getTime() + ssoPolicy.flowMs,
        purpose,
      }
      try {
        return { url: await oidc.authorizationUrl({ ...flow, groups: wantsGroups }), flow: seal(flow) }
      } catch (e) {
        if (!(e instanceof OidcError)) throw e
        logFailure(e.message)
        return null
      }
    },

    /** The browser is back. Its state works once, and is used up before anything else is asked of anyone. */
    async complete(query: URLSearchParams, from: Returning, clock: () => Date = () => new Date()): Promise<SsoOutcome> {
      const flow = unseal(from.flow)
      const now = clock()
      if (!flow) return { ok: false, to: '/', reason: 'expired' }
      const to = back(flow.purpose)
      const failed = (reason: SsoFailure): SsoOutcome => ({ ok: false, to, reason })
      const taken = from.client.ip ? opts.limits.take([{ kind: 'sso', id: from.client.ip }]) : null
      if (taken && !taken.ok) return failed('throttled')
      const state = query.get('state') ?? ''
      if (hashToken(state) !== hashToken(flow.state) || isPast(flow.expiresAt, now.getTime())) return failed('expired')
      if (!aina.spendChallenge(hashToken(state), new Date(flow.expiresAt).toISOString(), now.toISOString())) {
        return failed('expired')
      }
      const code = query.get('code')
      if (!code) {
        const error = query.get('error') ?? ''
        if (error === 'access_denied') return failed('cancelled')
        logFailure(`authorization endpoint answered ${error}`)
        return failed('rejected')
      }
      try {
        const identity = await oidc.identify({
          code,
          issuer: query.get('iss'),
          nonce: flow.nonce,
          verifier: flow.verifier,
          redirectUri: flow.redirectUri,
          groups: wantsGroups,
        })
        const done = aina.transaction(() => finish(flow.purpose, identity, from, clock()))
        if ('reason' in done) return failed(done.reason)
        taken?.refund()
        const landing = flow.purpose.kind === 'invite' || flow.purpose.kind === 'reset' ? '/' : to
        return { ok: true, to: landing, secret: done.secret, https: flow.redirectUri.startsWith('https:') }
      } catch (e) {
        if (!(e instanceof OidcError)) throw e
        logFailure(e.message)
        return failed(e.reason)
      }
    },
  }
}

export type Sso = ReturnType<typeof createSso>
