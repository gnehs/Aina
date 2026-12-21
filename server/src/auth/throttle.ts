/**
 * Slows repeated failures. Each key (an account name, a source address) gets some free failures;
 * after that every further attempt waits twice as long as the last, up to a cap. Kept in memory: a
 * restart forgets it, which costs an attacker one restart's worth of guesses and keeps aina.db free
 * of a write per failed login.
 */
export type ThrottlePolicy = {
  /** Failures allowed without waiting, by key kind (the text before the first ':'). */
  readonly free: Readonly<Record<string, number>>
  readonly baseMs: number
  readonly maxMs: number
}

export const loginThrottlePolicy: ThrottlePolicy = {
  free: { user: 5, ip: 20 },
  baseMs: 1000,
  maxMs: 15 * 60_000,
}

export type Throttle = ReturnType<typeof createThrottle>

const maxEntries = 10_000

export function createThrottle(policy: ThrottlePolicy = loginThrottlePolicy) {
  const failures = new Map<string, { count: number; last: number }>()
  const freeOf = (key: string) => policy.free[key.slice(0, key.indexOf(':'))] ?? 0

  const waitFor = (key: string, now: number) => {
    const f = failures.get(key)
    // The failure that uses up the free ones starts the first wait.
    const over = f ? f.count - freeOf(key) + 1 : 0
    if (!f || over <= 0) return 0
    const delay = Math.min(policy.baseMs * 2 ** (over - 1), policy.maxMs)
    return Math.max(0, f.last + delay - now)
  }

  return {
    /** Milliseconds until another attempt is allowed on every key; 0 means now. */
    wait(keys: readonly string[], now: number): number {
      return Math.max(0, ...keys.map((k) => waitFor(k, now)))
    },
    failed(keys: readonly string[], now: number): void {
      if (failures.size > maxEntries) {
        for (const [k, f] of failures) if (now - f.last > policy.maxMs) failures.delete(k)
      }
      for (const k of keys) {
        const f = failures.get(k)
        // A key quiet for longer than the cap starts over, so old failures do not count forever.
        const count = f && now - f.last <= policy.maxMs ? f.count : 0
        failures.set(k, { count: count + 1, last: now })
      }
    },
    succeeded(keys: readonly string[]): void {
      for (const k of keys) failures.delete(k)
    },
  }
}
