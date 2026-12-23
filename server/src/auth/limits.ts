/**
 * How many attempts each kind of caller gets. Every key is a bucket of attempts that refills at a
 * steady rate; an attempt takes one from each of its keys before any password is checked, so
 * attempts sent all at once are counted as they arrive, not after their checks finish. A success
 * gives its attempt back.
 *
 * Which keys an attempt is counted under is the defence (auth/passwords.ts):
 *   device    a browser that has logged in to this account before (auth/devices.ts). Only its owner
 *             can spend it, so a stranger can never use up the owner's attempts.
 *   account   every other browser trying this account name. A stranger can use this up; then the
 *             owner is slowed only on a browser that has never logged in, and still has passkeys
 *             and the server's login-link command.
 *   address   every other browser at one client address, across all accounts. Generous: it only
 *             caps one address spraying many accounts, and it is skipped when the address is not
 *             known to be the client's (core/client-address.ts).
 *   signed-in a logged-in person re-entering their current password.
 *   passkey   failed passkey assertions from one address.
 *   sso       SSO answers from one address that did not end in a login. Each may make a request to
 *             the identity service or write a line in the server's log. Coming back without a flow
 *             does neither and is not counted: any site can send a browser here that way.
 *   connect   requests to connect an agent from one source, which nobody has to log in for
 *             (auth/connect.ts). Those whose address is not known share `connectShared`.
 *   linkOpen     opening an app by its link from one address, which a whole office may share. In the time a
 *             page counts as open (auth/apps.ts, `presentMs`) it is less than the places one app has, so
 *             one address never takes them all.
 *   linkOpenAll  the same from everyone, for each app. What visitors ask for afterwards is counted by the
 *             time it takes (adapters/guest-budget.ts).
 *   avatar    a person or an agent changing its picture. Every try counts, as each is opened and made again
 *             (actions/avatars.ts).
 *   connectCode  a logged-in person trying connection codes that lead nowhere.
 *
 * Kept in memory. See rationale.md, "Login limits", for why not aina.db.
 */
export type Bucket = { readonly size: number; readonly refillMs: number }

export const loginLimits = {
  device: { size: 10, refillMs: 60_000 },
  account: { size: 10, refillMs: 3 * 60_000 },
  address: { size: 100, refillMs: 10_000 },
  signedIn: { size: 5, refillMs: 60_000 },
  passkey: { size: 30, refillMs: 10_000 },
  sso: { size: 30, refillMs: 10_000 },
  connect: { size: 10, refillMs: 60_000 },
  connectShared: { size: 60, refillMs: 5_000 },
  connectCode: { size: 10, refillMs: 60_000 },
  avatar: { size: 10, refillMs: 6 * 60_000 },
  /** All personas of one connection together, so new names are no way past the line above. */
  personaAvatars: { size: 60, refillMs: 60_000 },
  linkOpen: { size: 60, refillMs: 5_000 },
  linkOpenAll: { size: 200, refillMs: 500 },
} as const satisfies Record<string, Bucket>

export type LimitKind = keyof typeof loginLimits
export type LimitKey = { readonly kind: LimitKind; readonly id: string }

export type Taken =
  | {
      readonly ok: true
      /** The attempt succeeded: give its attempt back to every key it took from. */
      refund(): void
    }
  | { readonly ok: false; readonly retryAfterMs: number }

const maxKeys = 100_000

export type Limits = ReturnType<typeof createLimits>

export function createLimits(
  policy: Readonly<Record<LimitKind, Bucket>> = loginLimits,
  clock: () => number = Date.now,
) {
  /** Attempts left per key as of `at`. A key at full size is the same as no entry and is dropped. */
  const buckets = new Map<string, { left: number; at: number }>()
  const name = (k: LimitKey) => `${k.kind}:${k.id}`

  const leftOf = (k: LimitKey, now: number) => {
    const b = buckets.get(name(k))
    const { size, refillMs } = policy[k.kind]
    if (!b) return size
    return Math.min(size, b.left + (now - b.at) / refillMs)
  }

  const set = (k: LimitKey, left: number, now: number) => {
    const key = name(k)
    buckets.delete(key)
    if (left < policy[k.kind].size) buckets.set(key, { left, at: now })
  }

  const prune = (now: number) => {
    for (const [key, b] of buckets) {
      const kind = key.slice(0, key.indexOf(':')) as LimitKind
      if (b.left + (now - b.at) / policy[kind].refillMs >= policy[kind].size) buckets.delete(key)
    }
    // Still full of live keys: forget the least recently touched (Map keeps insertion order).
    for (const key of buckets.keys()) {
      if (buckets.size <= maxKeys) break
      buckets.delete(key)
    }
  }

  return {
    /** One attempt from every key, or from none and the wait until all have one. */
    take(keys: readonly LimitKey[]): Taken {
      const now = clock()
      const short = keys.map((k) => {
        const left = leftOf(k, now)
        return left >= 1 ? 0 : (1 - left) * policy[k.kind].refillMs
      })
      const wait = Math.max(0, ...short)
      if (wait > 0) return { ok: false, retryAfterMs: Math.ceil(wait) }
      for (const k of keys) set(k, leftOf(k, now) - 1, now)
      if (buckets.size > maxKeys) prune(now)
      let refunded = false
      return {
        ok: true,
        refund() {
          if (refunded) return
          refunded = true
          const later = clock()
          for (const k of keys) set(k, leftOf(k, later) + 1, later)
        },
      }
    },
    /** Fills a key back up: the owner of a device proved who they are. */
    reset(key: LimitKey): void {
      buckets.delete(name(key))
    },
  }
}
