/** Who waits for a place. People take turns: whoever had none for longest goes first, each in their own order. */
export function createLine<T>() {
  /** In the order of their turns. */
  const waiting = new Map<string, T[]>()
  const owners = new Map<T, string>()
  return {
    push(who: string, item: T) {
      const theirs = waiting.get(who)
      if (theirs) theirs.push(item)
      else waiting.set(who, [item])
      owners.set(item, who)
    },
    remove(item: T) {
      const who = owners.get(item)
      if (who === undefined) return
      owners.delete(item)
      const theirs = waiting.get(who)
      theirs?.splice(theirs.indexOf(item), 1)
      if (!theirs?.length) waiting.delete(who)
    },
    /** The first that `fits`. Its owner then waits behind everyone else. null: none does. */
    take(fits: (item: T) => boolean): T | null {
      for (const [who, theirs] of waiting) {
        const at = theirs.findIndex(fits)
        if (at < 0) continue
        const [item] = theirs.splice(at, 1) as [T]
        owners.delete(item)
        waiting.delete(who)
        if (theirs.length) waiting.set(who, theirs)
        return item
      }
      return null
    },
    /** For each who waits, in the order of their turns, the first of theirs that is `which`. */
    firsts: (which: (item: T) => boolean): T[] => [...waiting.values()].flatMap((theirs) => theirs.find(which) ?? []),
    of: (who: string) => waiting.get(who)?.length ?? 0,
    all: (): T[] => [...owners.keys()],
  }
}
