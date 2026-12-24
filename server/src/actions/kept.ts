/** What is held in memory up to a size, oldest dropped first. For pictures that may be private (decision 52). */
export function createKept<T>(limits: { readonly each: number; readonly all: number }, sizeOf: (value: T) => number) {
  /** Oldest first. */
  const kept = new Map<string, T>()
  let held = 0
  const drop = (key: string) => {
    const had = kept.get(key)
    if (had !== undefined) held -= sizeOf(had)
    kept.delete(key)
  }
  return {
    put(key: string, value: T) {
      drop(key)
      const size = sizeOf(value)
      if (size === 0 || size > limits.each) return
      kept.set(key, value)
      held += size
      for (const oldest of kept.keys()) {
        if (held <= limits.all) break
        drop(oldest)
      }
    },
    get: (key: string): T | null => kept.get(key) ?? null,
    drop,
    entries: (): [string, T][] => [...kept],
    clear() {
      kept.clear()
      held = 0
    },
  }
}
