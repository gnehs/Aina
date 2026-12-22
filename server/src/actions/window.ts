/** Counts what happened under a key in the last `ms`. Held in memory: a restart starts counting again. */
export function createWindow(max: number, ms: number) {
  const seen = new Map<string, number[]>()
  return {
    /** false, and not counted, when there were `max` already. */
    take(key: string, now: number): boolean {
      const recent = (seen.get(key) ?? []).filter((t) => t > now - ms)
      const ok = recent.length < max
      if (ok) recent.push(now)
      seen.set(key, recent)
      if (seen.size > 10_000) for (const [k, times] of seen) if (!times.some((t) => t > now - ms)) seen.delete(k)
      return ok
    },
  }
}
