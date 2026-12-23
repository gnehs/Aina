/** How much others may make us carry: from one of them over time, and from all of them at once. */

/** `size` at once, which comes back evenly over `perMs`. Says whether `amount` still fit, and counts it if so. */
export function createAllowance(
  { size, perMs }: { readonly size: number; readonly perMs: number },
  clock: () => number = () => performance.now(),
): (amount: number) => boolean {
  let left = size
  let at = clock()
  return (amount) => {
    const now = clock()
    left = Math.min(size, left + ((now - at) / perMs) * size)
    at = now
    if (amount > left) return false
    left -= amount
    return true
  }
}

/** `all` bytes for everyone together, of which one owner has at most `each`. */
export function createRoom({ all, each }: { readonly all: number; readonly each: number }) {
  let used = 0
  const byOwner = new Map<string, number>()
  return {
    /** What gives it back, once however often it is called. null: there is not that much left. */
    take(owner: string, bytes: number): (() => void) | null {
      const mine = byOwner.get(owner) ?? 0
      if (used + bytes > all || mine + bytes > each) return null
      used += bytes
      byOwner.set(owner, mine + bytes)
      let held = true
      return () => {
        if (!held) return
        held = false
        used -= bytes
        const rest = (byOwner.get(owner) ?? 0) - bytes
        if (rest > 0) byOwner.set(owner, rest)
        else byOwner.delete(owner)
      }
    },
  }
}
export type Room = ReturnType<typeof createRoom>

/** Runs at most so many at once, in the order they came. */
export function turns(most: number) {
  let busy = 0
  const waiting: (() => void)[] = []
  return async <T>(work: () => Promise<T>): Promise<T> => {
    // Who waited is handed a place that was never free in between.
    if (busy >= most) await new Promise<void>((go) => waiting.push(go))
    else busy++
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else busy--
    }
  }
}
