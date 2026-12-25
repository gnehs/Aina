import type { Session, Via } from '../core/actor'
import type { LoginId, UserId } from '../core/ids'
import { text } from '../core/text'
import { isPast } from '../core/time'
import { activeAdmin } from '../store/account-state'
import type { AinaDb, LoginFacts, LoginMethod } from '../store/aina-db'
import { hashToken, humanSession } from './session'

const minute = 60_000
const day = 24 * 60 * minute

/** How long a login and a one-time link last. */
export const loginPolicy = {
  /** A login unused this long ends. */
  idleMs: 30 * day,
  /** A login ends this long after it started, used or not. */
  absoluteMs: 180 * day,
  /** last_used_at is rewritten at most this often, so reads don't each write aina.db. */
  touchEveryMs: 10 * minute,
  linkMs: 15 * minute,
  /** A reset link is handed from an admin to its owner, often through another channel, so it lasts longer. */
  resetLinkMs: day,
} as const

/**
 * What the HTTP adapter knows about the browser. `ip` is the client's own address, null when it is
 * not known (behind a proxy that is not declared); it is shown in the device list and keys the
 * address limits. `devices` are the browser's device tokens (auth/devices.ts).
 */
export type Client = {
  readonly userAgent: string | null
  readonly ip: string | null
  readonly devices: readonly string[]
}

export type LinkTarget =
  | { readonly purpose: 'login'; readonly userId: UserId }
  /** createdBy: the admin who made it, or null for a server command. */
  | { readonly purpose: 'reset'; readonly userId: UserId; readonly createdBy: UserId | null }
  | { readonly purpose: 'setup' }

const lifetimeOf = (purpose: LinkTarget['purpose']) =>
  purpose === 'reset' ? loginPolicy.resetLinkMs : loginPolicy.linkMs

export type Profile = { readonly username: string; readonly displayName: string; readonly timezone: string }

export const randomSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
const iso = (t: number) => new Date(t).toISOString()

/** Starts a login and returns the cookie secret. Only its hash is stored, with what opened it. */
export function startLogin(
  aina: AinaDb,
  userId: UserId,
  method: LoginMethod,
  client: Client,
  now: Date = new Date(),
): string {
  const secret = randomSecret()
  aina.insertLogin({
    userId,
    hash: hashToken(secret),
    device: describeDevice(client.userAgent),
    ip: client.ip,
    method,
    at: now.toISOString(),
    expiresAt: iso(now.getTime() + loginPolicy.absoluteMs),
  })
  return secret
}

/**
 * A browser that had one login is given another. Its notifications go along when it is the same person, and end
 * when it is not: they are for whoever uses it now. The earlier login itself stays as it was.
 */
export function replaceLogin(aina: AinaDb, before: string, after: string): void {
  const [was, is] = [aina.loginByHash(hashToken(before)), aina.loginByHash(hashToken(after))]
  if (!was || !is || was.id === is.id) return
  if (was.userId === is.userId) aina.push.move(was.id, is.id)
  else aina.push.removeOf(was.id)
}

/** Cookie secret → Session. Expired logins are deleted; a disabled account fails in humanSession. */
export function sessionFromLogin(aina: AinaDb, secret: string, via: Via, now: Date = new Date()): Session | null {
  const login = aina.loginByHash(hashToken(secret))
  return login && sessionOfLogin(aina, login, via, now)
}

/** The same checks for a login already looked up: what a stored Grantee resumes through. */
export const loginExpired = (login: LoginFacts, t: number): boolean =>
  isPast(login.expiresAt, t) || isPast(Date.parse(login.lastUsedAt) + loginPolicy.idleMs, t)

/** Whether that login would still let its person in. Asking does not count as using it. */
export function loginStands(aina: AinaDb, userId: UserId, loginId: LoginId, now: Date): boolean {
  const login = aina.loginsOf(userId).find((l) => l.id === loginId)
  if (!login || loginExpired(login, now.getTime())) return false
  return aina.user(userId)?.disabled === false
}

export function sessionOfLogin(aina: AinaDb, login: LoginFacts, via: Via, now: Date = new Date()): Session | null {
  const t = now.getTime()
  const lastUsed = Date.parse(login.lastUsedAt)
  if (loginExpired(login, t)) {
    aina.deleteLogin(login.id)
    return null
  }
  const session = humanSession(aina, login, via)
  if (session && isPast(lastUsed + loginPolicy.touchEveryMs, t)) aina.touchLogin(login.id, iso(t))
  return session
}

/** Issues a one-time link token, valid for loginPolicy.linkMs (resetLinkMs for a reset). Only its hash is stored. */
export function issueLink(aina: AinaDb, target: LinkTarget, now: Date = new Date()): string {
  const token = randomSecret()
  aina.insertLoginLink({
    purpose: target.purpose,
    userId: target.purpose === 'setup' ? null : target.userId,
    createdBy: target.purpose === 'reset' ? target.createdBy : null,
    hash: hashToken(token),
    at: now.toISOString(),
    expiresAt: iso(now.getTime() + lifetimeOf(target.purpose)),
  })
  return token
}

export function usableLink(aina: AinaDb, token: string, purpose: LinkTarget['purpose'], now: Date) {
  const link = aina.loginLinkByHash(hashToken(token))
  if (!link || link.purpose !== purpose || link.used || link.revoked || isPast(link.expiresAt, now.getTime()))
    return null
  return link
}

/** The active account a login or reset link is for, or null when the link is not usable. GET pages ask this. */
export function linkAccount(aina: AinaDb, token: string, purpose: 'login' | 'reset', now: Date = new Date()) {
  const link = usableLink(aina, token, purpose, now)
  const user = link?.userId ? aina.user(link.userId) : null
  if (!link || !user || user.disabled) return null
  return link.createdBy === null || activeAdmin(aina, link.createdBy) ? { link, user } : null
}

/**
 * Login link → cookie secret, or null. Unknown, used, expired and disabled-account links all give null,
 * so the caller cannot tell them apart.
 */
export function redeemLoginLink(aina: AinaDb, token: string, client: Client, now: Date = new Date()): string | null {
  return aina.transaction(() => {
    const found = linkAccount(aina, token, 'login', now)
    if (!found || !aina.useLoginLink(found.link.id, now.toISOString())) return null
    return startLogin(aina, found.user.id, { kind: 'link' }, client, now)
  })
}

/** Whether a setup link would still create the first admin: unused, unexpired, and no account exists yet. */
export function setupLinkUsable(aina: AinaDb, token: string, now: Date = new Date()): boolean {
  return usableLink(aina, token, 'setup', now) !== null && aina.userCount() === 0
}

/** Setup link + profile → the first admin, logged in. null when the link is not usable (see setupLinkUsable). */
export function completeSetup(
  aina: AinaDb,
  token: string,
  profile: Profile,
  client: Client,
  now: Date = new Date(),
): string | null {
  return aina.transaction(() => {
    const link = usableLink(aina, token, 'setup', now)
    if (!link || aina.userCount() > 0 || !aina.useLoginLink(link.id, now.toISOString())) return null
    const userId = aina.createUser({
      username: profile.username,
      name: profile.displayName,
      timezone: profile.timezone,
      isAdmin: true,
    })
    return startLogin(aina, userId, { kind: 'link' }, client, now)
  })
}

/** On a fresh data folder, a link that creates the first admin. null once any account exists. */
export function firstRunSetupLink(aina: AinaDb, now: Date = new Date()): string | null {
  return aina.userCount() === 0 ? issueLink(aina, { purpose: 'setup' }, now) : null
}

const browsers: readonly [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/^curl\//, 'curl'],
]
const systems: readonly [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
]

/** "Safari · iOS" from a User-Agent. Only for people to recognize their devices; never used for decisions. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return text.auth.unknownDevice
  const browser = browsers.find(([re]) => re.test(userAgent))?.[1]
  const system = systems.find(([re]) => re.test(userAgent))?.[1]
  return [browser, system].filter(Boolean).join(' · ') || text.auth.unknownDevice
}
