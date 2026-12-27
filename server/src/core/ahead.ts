/**
 * How many pictures of a film may be on their way to a screen at once. On a far line the next ones have to leave
 * long before the first is there. On a thin one they only queue, and each is older for it. What tells the two
 * apart is how long a picture is on its way, from being given to the encoder until the screen has drawn it: a queue
 * that never empties, also one before a busy encoder, keeps even the quickest one well above the lowest seen.
 * Pure, like pace.ts: the time is always passed in, from a clock that never goes back.
 */
export const aheadLimits = {
  fewest: 3,
  most: 12,
  /**
   * Before anything is known. What changed since the picture before is all that is sent, so where too few may
   * leave, more is skipped in between, each is larger, and they keep queueing on a line that has room for more.
   */
  first: 6,
  /** How long to look before the number changes, and at how many pictures. */
  lookMs: 1_000,
  fewestPictures: 5,
  /** The quickest is a sign of a queue at more than this many times the lowest. */
  queueTimes: 1.5,
  /** And only from here on: nobody sees so short a one, and with fewer on their way each is larger. */
  queueMs: 160,
  /** No line is farther than this: what takes longer has queued. */
  farthestMs: 300,
  /** After it had to go down it goes up again this much later, and `longer` times as long after each failure. */
  waitMs: 2_000,
  longer: 3,
  longestWaitMs: 15_000,
  /** What lasted this long was no failure. */
  provenMs: 8_000,
} as const

/** How often a page draws, as pace.ts lets it. */
export const everyMs = { sharp: 17, light: 33 } as const

export type Ahead = {
  /** How many may be on their way. */
  readonly many: number
  readonly everyMs: number
  readonly lowestMs: number
  /** What came since `many` was last looked at, and the quickest of those. */
  readonly since: number
  readonly came: number
  readonly quickestMs: number
  /** When it last went up, when it may again, and how long the next failure keeps it down. */
  readonly raisedAt: number
  readonly raisesAt: number
  readonly waitMs: number
}

const nothing = { came: 0, quickestMs: Number.POSITIVE_INFINITY } as const

export const newAhead = (every: number, at: number): Ahead => ({
  ...nothing,
  many: aheadLimits.first,
  everyMs: every,
  lowestMs: aheadLimits.farthestMs,
  since: at,
  raisedAt: at,
  raisesAt: at,
  waitMs: aheadLimits.waitMs,
})

/** A picture is on the screen, `tookMs` after it left. */
export function arrived(a: Ahead, tookMs: number, at: number): Ahead {
  const { fewest, most, farthestMs, provenMs, waitMs, longer, longestWaitMs } = aheadLimits
  const came = a.came + 1
  const quickestMs = Math.min(a.quickestMs, tookMs)
  const lowestMs = Math.min(a.lowestMs, tookMs)
  const seen = { ...a, came, quickestMs, lowestMs }
  if (at - a.since < aheadLimits.lookMs || came < aheadLimits.fewestPictures) return seen
  const next = { ...seen, ...nothing, since: at }
  if (quickestMs <= Math.max(aheadLimits.queueMs, lowestMs * aheadLimits.queueTimes)) {
    // A line that is a little farther than it was is not told from a short queue, and needs more on their way.
    const lowest = quickestMs <= aheadLimits.queueMs ? quickestMs : lowestMs
    // As many as the page draws while one is on its way, and one for when it is not quite even.
    const needed = Math.min(Math.ceil(lowest / a.everyMs) + 1, most)
    if (a.many >= needed || at < a.raisesAt) return { ...next, lowestMs: lowest }
    // Not step by step: where large pictures queue, a few more are not enough for the small ones to follow.
    return { ...next, lowestMs: lowest, many: most, raisedAt: at }
  }
  if (a.many > fewest) {
    const failed = at - a.raisedAt < provenMs
    return {
      ...next,
      many: Math.max(fewest, Math.min(a.many - 1, Math.floor((a.many * lowestMs) / quickestMs) + 1)),
      raisesAt: at + a.waitMs,
      waitMs: failed ? Math.min(longestWaitMs, a.waitMs * longer) : waitMs,
    }
  }
  // So few do not say whether they queue or the line has changed. Taken for a change, which more will then prove.
  return at < a.raisesAt ? next : { ...next, lowestMs: Math.min(quickestMs, farthestMs) }
}
