/**
 * Tells a notch of a mouse wheel from the steps of a pad. No browser says which it was, and the sizes overlap: a
 * notch is 100 or 120 pixels on Windows and Linux and anything from 4 up on a Mac, and a pad flicked hard gives
 * more than that in a frame. But a pad begins small and then tells of every frame, so what is large and comes out
 * of the quiet, or with frames in between, is a notch. Asked here and not in the browser program, because the way
 * there changes when they arrive. Pure: the time is passed in.
 */
export const notches = {
  /** A smaller step is no jump to the eye. High-resolution wheels give 15 or 30. */
  leastPx: 40,
  /** This and the two before it within that time fill every frame, also when one of them is a little late. */
  steadyMs: 40,
} as const

/** Asked of every step in turn, with its larger way in pixels. */
export function createNotches() {
  let before = Number.NEGATIVE_INFINITY
  let last = Number.NEGATIVE_INFINITY
  return (now: number, px: number): boolean => {
    const steady = now - before <= notches.steadyMs
    before = last
    last = now
    return px >= notches.leastPx && !steady
  }
}
