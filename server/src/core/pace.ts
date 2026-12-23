/**
 * Whether a screen keeps up with the pictures of a page, and so whether they should be made lighter: at one
 * dot to a pixel and fewer a second. One number says it, however slow the part is: how old a picture is when
 * it is on the screen, from the moment the page drew it (the browser program making it, the way there,
 * decoding and painting). Only a page that moves says anything: one that stands still sends no pictures, and
 * is no sign of a screen that keeps up or of one that does not. Pure: the time is always passed in, from a
 * clock that never goes back. Thresholds: docs/decisions/48-browser-pace.md.
 */

/** What a person picks for a screen. `auto` follows what is measured. */
export const paceChoices = ['auto', 'sharp', 'light'] as const
export type PaceChoice = (typeof paceChoices)[number]

export const pacing = {
  /** How long the page has to have moved before what was measured is judged. Standing still in between is not counted. */
  windowMs: 2_000,
  /** And how many pictures that took: a few a second fill it later, and none are thrown away. */
  fewestPictures: 5,
  /** Pictures older than this, more often than not, are too old. */
  slowMs: 220,
  /**
   * Young enough to try the full pictures again. Full ones are a little over twice as large, so with the two
   * limits this far apart no line is quick enough for this and then too slow for those.
   */
  fastMs: 100,
  badToLighten: 2,
  goodToSharpen: 5,
  /** Full pictures that did not last this many windows were a mistake: the next try waits `longer` times as long. */
  provenAfter: 15,
  longer: 4,
  longestWait: 160,
} as const

export type Pace = {
  readonly light: boolean
  /** When it was last looked at, and whether a picture came since. */
  readonly at: number
  readonly moved: boolean
  /** What was measured since the last window, and how long the page moved meanwhile. */
  readonly movingMs: number
  readonly lags: readonly number[]
  readonly dropped: number
  /** Windows in a row. */
  readonly bad: number
  readonly good: number
  /** Good windows it takes to sharpen. */
  readonly wait: number
  /** Windows the full pictures have lasted since they were tried again. null: not tried yet, or proven. */
  readonly tried: number | null
}

const nothing = { moved: false, movingMs: 0, lags: [], dropped: 0 } as const

export const newPace = (at: number): Pace => ({
  ...nothing,
  light: false,
  at,
  bad: 0,
  good: 0,
  wait: pacing.goodToSharpen,
  tried: null,
})

export const pictureShown = (p: Pace, lagMs: number): Pace => ({ ...p, moved: true, lags: [...p.lags, lagMs] })
/** One was never sent, because the screen was still busy when a newer one came. */
export const pictureDropped = (p: Pace): Pace => ({ ...p, moved: true, dropped: p.dropped + 1 })
/** What was measured so far was of something else: another tab, or pictures of another size. */
export const restarted = (p: Pace, at: number): Pace => ({ ...p, ...nothing, at, bad: 0, good: 0 })

const median = (values: readonly number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] ?? 0

/**
 * Called about twice a second; acts once the page has moved for a window. `waitingMs` is the age of the oldest
 * picture still on its way, so that a way too slow to finish any is seen too.
 */
export function judged(p: Pace, at: number, waitingMs: number): Pace {
  const movingMs = p.movingMs + (p.moved || waitingMs > 0 ? at - p.at : 0)
  const seen = { ...p, at, moved: false, movingMs }
  const stuck = waitingMs > pacing.windowMs
  const shown = p.lags.length
  if (movingMs < pacing.windowMs || (shown + p.dropped < pacing.fewestPictures && !stuck)) return seen
  const lag = median(p.lags)
  const bad = stuck || lag > pacing.slowMs
  const good = !bad && shown > 0 && lag <= pacing.fastMs
  const next = { ...seen, ...nothing, bad: bad ? p.bad + 1 : 0, good: good ? p.good + 1 : 0 }
  if (p.light) {
    return next.good < p.wait ? next : { ...next, light: false, bad: 0, good: 0, tried: 0 }
  }
  const lasted = p.tried === null || p.tried + 1 > pacing.provenAfter ? null : p.tried + 1
  if (next.bad < pacing.badToLighten) return { ...next, tried: lasted }
  const wait = lasted === null ? pacing.goodToSharpen : Math.min(pacing.longestWait, p.wait * pacing.longer)
  return { ...next, light: true, bad: 0, good: 0, wait, tried: null }
}
