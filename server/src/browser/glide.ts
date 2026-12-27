/**
 * One notch of a mouse wheel as a run of small steps, quick at first and slower towards the end. Chromium does this
 * itself for a real mouse; what it is told over the DevTools protocol it takes for a pad, and jumps the whole notch
 * within one frame. Pure: the time is always passed in, from a clock that never goes back.
 */
export type Step = { readonly dx: number; readonly dy: number }

export const gliding = {
  /** From one frame of a page to the next. */
  frameMs: 16,
  /** A notch takes this long. Turned on meanwhile, what is left and what is new take this long together. */
  ms: 150,
} as const

type Way = { readonly whole: number; readonly given: number }
const still: Way = { whole: 0, given: 0 }

const left = ({ whole, given }: Way) => whole - given

/** Turned the other way, what is left of this one is not wanted any more. */
const added = (way: Way, by: number): Way => ({ whole: left(way) * by < 0 ? by : left(way) + by, given: 0 })

export function createGlide() {
  let x = still
  let y = still
  let from = 0
  const moving = () => left(x) !== 0 || left(y) !== 0

  /** What is due by now, in whole pixels until the last. null: nothing yet. */
  const at = (now: number): Step | null => {
    const ahead = Math.max(0, 1 - (now - from) / gliding.ms)
    const due = ({ whole, given }: Way) => (ahead ? Math.trunc(whole * (1 - ahead ** 2)) : whole) - given
    const step = { dx: due(x), dy: due(y) }
    x = { ...x, given: x.given + step.dx }
    y = { ...y, given: y.given + step.dy }
    if (!ahead) x = y = still
    return step.dx || step.dy ? step : null
  }

  return {
    moving,
    at,
    /** A notch. Its first step is due at once. */
    notch(by: Step, now: number): Step | null {
      x = added(x, by.dx)
      y = added(y, by.dy)
      from = now - gliding.frameMs
      return at(now)
    },
    /** A step that goes straight to the page. What is left of a notch the other way is not to work against it. */
    past(by: Step) {
      if (left(x) * by.dx < 0) x = still
      if (left(y) * by.dy < 0) y = still
    },
    /** All that is left. */
    rest: (): Step | null => at(Number.POSITIVE_INFINITY),
    stop() {
      x = y = still
    },
  }
}
