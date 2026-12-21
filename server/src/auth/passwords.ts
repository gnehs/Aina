import { availableParallelism } from 'node:os'
import type { UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { knownDevice } from './devices'
import type { LimitKey, Limits } from './limits'
import { type Client, startLogin } from './logins'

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

/**
 * Runs argon2id at most `concurrency` at a time; each run takes 64 MiB and a core, so unbounded
 * parallel attempts would take the server down. Two lines wait: `first` (a known device, a signed-in
 * person, a new password from a link) is always served before `other` (any other browser), and
 * `other` refuses to queue more than `waiting`, answering 'busy' instead.
 */
export type Argon2Queue = ReturnType<typeof createArgon2Queue>

export function createArgon2Queue(opts: { readonly concurrency?: number; readonly waiting?: number } = {}) {
  const concurrency = opts.concurrency ?? Math.max(1, Math.min(4, availableParallelism()))
  const waiting = opts.waiting ?? 64
  let running = 0
  const lines = { first: [] as (() => void)[], other: [] as (() => void)[] }
  const next = () => {
    const start = lines.first.shift() ?? lines.other.shift()
    if (start) start()
    else running -= 1
  }
  /** Resolves once a slot is this caller's; false when `other` is full. */
  const turn = async (line: 'first' | 'other'): Promise<boolean> => {
    if (running < concurrency) {
      running += 1
      return true
    }
    if (line === 'other' && lines.other.length >= waiting) return false
    await new Promise<void>((resolve) => lines[line].push(resolve))
    return true
  }
  const first = async <T>(work: () => Promise<T>): Promise<T> => {
    await turn('first')
    try {
      return await work()
    } finally {
      next()
    }
  }
  return {
    /** Waits its turn, ahead of every `other`. */
    first,
    /** Waits behind every `first`, or answers 'busy' when too many already wait. */
    async other<T>(work: () => Promise<T>): Promise<T | 'busy'> {
      if (!(await turn('other'))) return 'busy'
      try {
        return await work()
      } finally {
        next()
      }
    },
    hash: (password: string) => first(() => hashPassword(password)),
  }
}

export type PasswordAttempt =
  | { readonly ok: true; readonly secret: string; readonly userId: UserId }
  /** Unknown account, wrong password, no password set, disabled account: one answer for all of them. */
  | { readonly ok: false; readonly reason: 'invalid' }
  | { readonly ok: false; readonly reason: 'throttled'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly reason: 'disabled' }

/** A refusal before any check. A full queue asks for a retry in a second. */
const throttled = (retryAfterMs: number) => ({ ok: false, reason: 'throttled', retryAfterMs }) as const
const busyMs = 1000

export const passwordLoginEnabled = (aina: AinaDb) => aina.setting('password_login') === 'on'

/**
 * The keys a login attempt is counted under (auth/limits.ts). A browser holding this account's
 * device token is counted on its own; any other is counted under the account name as typed, whether
 * or not that account exists, and under its address when the address is known.
 */
function attemptKeys(aina: AinaDb, username: string, client: Client): { keys: LimitKey[]; device: string | null } {
  const user = aina.userByUsername(username)
  const device = user ? knownDevice(aina, user.id, client.devices) : null
  if (device) return { keys: [{ kind: 'device', id: device }], device }
  const keys: LimitKey[] = [{ kind: 'account', id: username }]
  if (client.ip) keys.push({ kind: 'address', id: client.ip })
  return { keys, device: null }
}

/**
 * Username + password → a login. The attempt is counted before the check starts, so attempts sent
 * together cannot all slip in under the limit. The account is looked up and a hash is always
 * verified, whether or not the account exists, so neither the answer nor its timing tells the caller
 * which accounts exist. `username` must already be normalized (UsernameSchema lowercases it).
 */
export async function passwordLogin(
  deps: { readonly aina: AinaDb; readonly limits: Limits; readonly argon2: Argon2Queue },
  input: { readonly username: string; readonly password: string },
  client: Client,
  clock: () => Date = () => new Date(),
): Promise<PasswordAttempt> {
  const { aina, limits, argon2 } = deps
  if (!passwordLoginEnabled(aina)) return { ok: false, reason: 'disabled' }
  const { keys, device } = attemptKeys(aina, input.username, client)
  const taken = limits.take(keys)
  if (!taken.ok) return throttled(taken.retryAfterMs)

  const user = aina.userByUsername(input.username)
  const hash = user ? aina.passwordHash(user.id) : null
  const against = hash ?? (await decoyHash())
  const check = () => verifyPassword(input.password, against)
  const matches = device ? await argon2.first(check) : await argon2.other(check)
  if (matches === 'busy') {
    taken.refund()
    return throttled(busyMs)
  }
  // Re-read after the await: the account may have been disabled or its password changed meanwhile.
  const now = clock()
  const current = user ? aina.user(user.id) : null
  if (!current || current.disabled || hash === null || !matches || aina.passwordHash(current.id) !== hash) {
    return { ok: false, reason: 'invalid' }
  }
  taken.refund()
  if (device) limits.reset({ kind: 'device', id: device })
  return { ok: true, secret: startLogin(aina, current.id, { kind: 'password' }, client, now), userId: current.id }
}

export type PasswordCheck = 'ok' | 'wrong' | { readonly retryAfterMs: number }

/**
 * A signed-in person's current password, before changing it. Counted per account apart from the
 * login form, so a stranger using up the form's attempts does not stop the person changing it, and a
 * stolen session still cannot guess faster than five, then one a minute.
 */
export async function checkPassword(
  deps: { readonly aina: AinaDb; readonly limits: Limits; readonly argon2: Argon2Queue },
  userId: UserId,
  password: string,
): Promise<PasswordCheck> {
  const { aina, limits, argon2 } = deps
  const hash = aina.passwordHash(userId)
  if (hash === null) return 'wrong'
  const taken = limits.take([{ kind: 'signedIn', id: userId }])
  if (!taken.ok) return { retryAfterMs: taken.retryAfterMs }
  if (!(await argon2.first(() => verifyPassword(password, hash)))) return 'wrong'
  taken.refund()
  return 'ok'
}
