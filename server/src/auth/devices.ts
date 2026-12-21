import type { UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { randomSecret } from './logins'
import { hashToken } from './session'

const day = 24 * 60 * 60_000

/**
 * A browser that has logged in to an account carries a token for it (OWASP's "device cookie"). The
 * token is 32 random bytes and only its hash is stored, bound to the account, so nobody can make one;
 * password attempts that carry a valid one are counted apart from everyone else's (auth/limits.ts).
 */
export const devicePolicy = {
  /** Forgotten after this long without a login; also the cookie's lifetime, the most browsers keep one. */
  unusedMs: 400 * day,
  /** Tokens one browser keeps, newest first, for people who share a browser between accounts. */
  perBrowser: 5,
} as const

const iso = (t: number) => new Date(t).toISOString()

/** The hash of the token in `tokens` that belongs to this account, or null. */
export function knownDevice(aina: AinaDb, userId: UserId, tokens: readonly string[], now: Date = new Date()) {
  const since = iso(now.getTime() - devicePolicy.unusedMs)
  for (const token of tokens.slice(0, devicePolicy.perBrowser)) {
    const hash = hashToken(token)
    if (aina.knownDeviceUser(hash, since) === userId) return hash
  }
  return null
}

/**
 * After a login: the browser's tokens with one for this account first, minted when it had none.
 * Returns what the cookie should hold.
 */
export function rememberDevice(aina: AinaDb, userId: UserId, tokens: readonly string[], now: Date = new Date()) {
  const at = iso(now.getTime())
  const kept = tokens.slice(0, devicePolicy.perBrowser)
  const mine = knownDevice(aina, userId, kept, now)
  const own = mine ? kept.find((t) => hashToken(t) === mine) : undefined
  if (mine && own) {
    aina.touchKnownDevice(mine, at)
    return [own, ...kept.filter((t) => t !== own)]
  }
  aina.forgetDevices(null, iso(now.getTime() - devicePolicy.unusedMs))
  const token = randomSecret()
  aina.insertKnownDevice({ hash: hashToken(token), userId, at })
  return [token, ...kept].slice(0, devicePolicy.perBrowser)
}
