import type { UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { type Client, startLogin } from './logins'
import type { Throttle } from './throttle'

/** argon2id with Bun's defaults (64 MiB, 2 passes). Decision 05. */
const algorithm = { algorithm: 'argon2id' } as const

/**
 * NFKC before hashing and before comparing (NIST SP 800-63B 5.1.1.2 allows NFKC or NFKD). NFC alone
 * would make 「é」 typed composed or decomposed the same; the compatibility fold also makes a full-width
 * 「ＡＢＣ１２３」 from a Chinese input method the same as 「ABC123」, which a person cannot see apart.
 */
export const normalizePassword = (password: string) => password.normalize('NFKC')

export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(normalizePassword(password), algorithm)

export const verifyPassword = (password: string, hash: string): Promise<boolean> =>
  Bun.password.verify(normalizePassword(password), hash, 'argon2id')

/**
 * Verified against when the account does not exist or has no password, so a miss costs one argon2id
 * verification just like a wrong password does. Made once, on first use.
 */
let decoy: Promise<string> | null = null
const decoyHash = () => {
  decoy ??= hashPassword(crypto.randomUUID())
  return decoy
}

export type PasswordAttempt =
  | { readonly ok: true; readonly secret: string; readonly userId: UserId }
  /** Unknown account, wrong password, no password set, disabled account: one answer for all of them. */
  | { readonly ok: false; readonly reason: 'invalid' }
  | { readonly ok: false; readonly reason: 'throttled'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly reason: 'disabled' }

/** Keys the throttle counts failures under: the account name as typed, and the source address. */
const throttleKeys = (username: string, client: Client) => [
  `user:${username}`,
  ...(client.ip ? [`ip:${client.ip}`] : []),
]

export const passwordLoginEnabled = (aina: AinaDb) => aina.setting('password_login') === 'on'

/**
 * Username + password → a login. The account is looked up and a hash is always verified, whether or
 * not the account exists, so neither the answer nor its timing tells the caller which accounts exist.
 * `username` must already be normalized (UsernameSchema lowercases it).
 */
export async function passwordLogin(
  aina: AinaDb,
  throttle: Throttle,
  input: { readonly username: string; readonly password: string },
  client: Client,
  clock: () => Date = () => new Date(),
): Promise<PasswordAttempt> {
  if (!passwordLoginEnabled(aina)) return { ok: false, reason: 'disabled' }
  const keys = throttleKeys(input.username, client)
  const wait = throttle.wait(keys, clock().getTime())
  if (wait > 0) return { ok: false, reason: 'throttled', retryAfterMs: wait }

  const user = aina.userByUsername(input.username)
  const hash = user ? aina.passwordHash(user.id) : null
  const matches = await verifyPassword(input.password, hash ?? (await decoyHash()))
  // Re-read after the await: the account may have been disabled or its password changed meanwhile.
  const now = clock()
  const current = user ? aina.user(user.id) : null
  if (!current || current.disabled || hash === null || !matches || aina.passwordHash(current.id) !== hash) {
    throttle.failed(keys, now.getTime())
    return { ok: false, reason: 'invalid' }
  }
  throttle.succeeded(keys)
  return { ok: true, secret: startLogin(aina, current.id, { kind: 'password' }, client, now), userId: current.id }
}

export type PasswordCheck = 'ok' | 'wrong' | { readonly retryAfterMs: number }

/**
 * A signed-in person's current password, before changing it. Counts failures under the same throttle
 * key as the login form, so a stolen session cannot guess the password faster than the form allows.
 */
export async function checkPassword(
  aina: AinaDb,
  throttle: Throttle,
  userId: UserId,
  password: string,
  clock: () => Date = () => new Date(),
): Promise<PasswordCheck> {
  const user = aina.user(userId)
  const hash = aina.passwordHash(userId)
  if (!user?.username || hash === null) return 'wrong'
  const keys = [`user:${user.username}`]
  const wait = throttle.wait(keys, clock().getTime())
  if (wait > 0) return { retryAfterMs: wait }
  if (await verifyPassword(password, hash)) {
    throttle.succeeded(keys)
    return 'ok'
  }
  throttle.failed(keys, clock().getTime())
  return 'wrong'
}
