/**
 * The last picture each person was shown of their own browser, for the card on their project's page. What is
 * in it may be private, so it is held in memory and nowhere else (docs/decisions/52).
 */
type Shot = { readonly tab: string; readonly jpeg: Buffer; readonly n: number }

export function createShots(limits: { readonly each: number; readonly all: number }) {
  /** Oldest first. */
  const kept = new Map<string, Shot>()
  let held = 0
  let n = 0
  const drop = (key: string) => {
    held -= kept.get(key)?.jpeg.length ?? 0
    kept.delete(key)
  }
  return {
    put(key: string, tab: string, jpeg: Uint8Array) {
      drop(key)
      if (jpeg.length === 0 || jpeg.length > limits.each) return
      // Copied: what came from the program may be a view of a much larger piece.
      kept.set(key, { tab, jpeg: Buffer.from(jpeg), n: ++n })
      held += jpeg.length
      for (const oldest of kept.keys()) {
        if (held <= limits.all) break
        drop(oldest)
      }
    },
    get: (key: string): Shot | null => kept.get(key) ?? null,
    drop,
    /** A picture of a tab that is closed is not shown again. */
    keepTabs(key: string, open: readonly string[]) {
      const shot = kept.get(key)
      if (shot && !open.includes(shot.tab)) drop(key)
    },
    clear() {
      kept.clear()
      held = 0
    },
  }
}
