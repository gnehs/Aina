/**
 * How many dots to a pixel the pictures of a page have on a sharp screen: two to read, one while it moves. Pure:
 * the time is always passed in, from a clock that never goes back.
 *
 * A hand that scrolls always counts as moving. For a screen that cannot keep up so do pictures that come one after
 * another, whatever made them: a key, a script or an agent. A caret that blinks, a clock or somebody who types is
 * neither, or the words would go from sharp to blurred while they are read.
 */
import type { Dots } from './protocol'

export const resting = {
  /** A hand on a wheel or a pad pauses for less than this. */
  handMs: 200,
  /**
   * For a screen that cannot keep up. A sharp picture is on its way for up to a second and cannot be called back, so
   * the short stops between two turns of a wheel get none. Not longer: a scrollbar begins to fade after 475 ms, and
   * a caret blinks every 500 ms or slower.
   */
  lightMs: 450,
  /** So few pictures in that time are a caret or a clock: the page stands. */
  few: 2,
  /**
   * Pictures no further apart than `gapMs`, for longer than `movingMs`, and a page that stood moves. A scrollbar takes
   * 280 ms to fade, and keys come slower than this unless one is held down.
   */
  gapMs: 100,
  movingMs: 400,
} as const

export function createDots() {
  let dots: Dots = 2
  let light = false
  let hand = Number.NEGATIVE_INFINITY
  /** When the last ones came, the newest at the end. */
  let pictures: number[] = []
  /** Since when they have come one after another. */
  let runFrom = Number.POSITIVE_INFINITY

  const last = () => pictures.at(-1) ?? Number.NEGATIVE_INFINITY
  const moves = (now: number) => now - last() <= resting.gapMs && last() - runFrom > resting.movingMs
  const standsAt = () => {
    const oneTooMany = pictures.at(-1 - resting.few) ?? Number.NEGATIVE_INFINITY
    return light ? Math.max(hand, oneTooMany) + resting.lightMs : hand + resting.handMs
  }

  return {
    /** What the pictures should have now. */
    at(now: number): Dots {
      if (dots === 1) dots = now < standsAt() ? 1 : 2
      else if (light && moves(now)) dots = 1
      return dots
    },
    /** How long until `at` may say two by itself. null: it does already. */
    wait: (now: number): number | null => (dots === 2 ? null : Math.max(0, standsAt() - now)),
    scrolled(now: number) {
      hand = now
      dots = 1
    },
    pictured(now: number) {
      if (now - last() > resting.gapMs) runFrom = now
      pictures = [...pictures, now].slice(-1 - resting.few)
    },
    lighten(on: boolean) {
      light = on
    },
    /** Somebody comes to look. With a slow screen they first get a picture that is there soon. */
    begin(now: number) {
      if (light) this.scrolled(now)
    },
  }
}
