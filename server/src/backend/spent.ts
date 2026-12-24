/**
 * The CPU time of everything one user runs, from a look at it now and then. The kernel tells it of each
 * process: its own, and that of the ones it started and waited for. What nobody waited for is told nowhere
 * once it ended, so that is taken to have gone on as fast as it went when it was last seen.
 */

export type Seen = {
  readonly pid: number
  readonly parent: number
  /** In milliseconds: its own CPU time, and that of the ended processes it waited for. */
  readonly own: number
  readonly waited: number
  /** How long ago it started, in milliseconds. */
  readonly age: number
}

/** The kernel counts in steps of this many milliseconds. */
export const tick = 10

/** Tell it all processes of the user each time, and it answers with the milliseconds they have used in all. */
export function createSpent(): (seen: readonly Seen[], at: number) => number {
  let before = new Map<number, Seen>()
  let last = 0
  let untold = 0
  return (seen, at) => {
    const now = new Map(seen.map((p) => [p.pid, p]))
    // A number may have been given to another process since.
    const stays = (p: Seen) => (now.get(p.pid)?.age ?? -1) >= p.age
    /** What ended, by who was told of it, if it waited: the nearest one above that is still there. */
    const ended = new Map<number, Seen[]>()
    for (const p of before.values()) {
      if (stays(p)) continue
      let above = before.get(p.parent)
      while (above && !stays(above)) above = before.get(above.parent)
      const pid = above?.pid ?? 0
      ended.set(pid, [...(ended.get(pid) ?? []), p])
    }
    for (const [pid, gone] of ended) {
      const told = (now.get(pid)?.waited ?? 0) - (before.get(pid)?.waited ?? 0)
      const used = gone.reduce((n, p) => n + p.own + p.waited, 0)
      if (told >= used) continue
      untold += used - told
      for (const p of gone) untold += (at - last) * (p.own / Math.max(p.age, tick))
    }
    before = now
    last = at
    return untold + seen.reduce((n, p) => n + p.own + p.waited, 0)
  }
}
