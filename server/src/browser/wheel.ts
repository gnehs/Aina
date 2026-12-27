/**
 * The person's wheel over one page. A pad says where it is in every frame, and goes straight through. A notch of a
 * mouse glides (glide.ts), unless the page answers the wheel itself or has nothing to scroll, as with a map or a
 * carousel: such a page may count the times it is told, so it is told once.
 */
import { createGlide, gliding, type Step } from './glide'
import type { Pointer } from './protocol'

/** A busy Chromium answers late. What comes due meanwhile goes with the next step, so nothing piles up. */
const mostUnderWay = 2

export function createWheel(send: (p: Pointer) => Promise<unknown>) {
  const glide = createGlide()
  let timer: ReturnType<typeof setTimeout> | null = null
  let underWay = 0
  /** The page answered the last wheel itself. */
  let kept = false
  /** The notch that glides: all its steps go to where that was turned. */
  let last: Pointer | null = null
  let moved: () => void = () => undefined

  const give = async (p: Pointer | null, step: Step | null) => {
    if (!p || !step) return
    underWay++
    moved()
    try {
      await send({ ...p, ...step })
    } finally {
      underWay--
    }
  }
  const goOn = () => {
    if (!timer && glide.moving()) timer = setTimeout(tick, gliding.frameMs)
  }
  const tick = () => {
    timer = null
    if (underWay < mostUnderWay) give(last, glide.at(performance.now())).catch(stop)
    goOn()
  }
  const stop = () => {
    if (timer) clearTimeout(timer)
    timer = null
    glide.stop()
  }

  return {
    /** Done when Chromium has taken the first step. `onStep` is called for each. */
    async turn(p: Pointer, onStep: () => void) {
      moved = onStep
      if (!p.notch || kept) {
        glide.past(p)
        return give(p, p)
      }
      last = p
      const first = glide.notch(p, performance.now())
      goOn()
      await give(p, first)
    },
    /** Whether the page answers the wheel itself, as it just did or did not. */
    answered(itself: boolean) {
      kept = itself
      if (!kept || !glide.moving()) return
      give(last, glide.rest()).catch(() => undefined)
      stop()
    },
    /** Something else is done to the page, or it is another one: nothing is left of the wheel. */
    stop,
    arrived() {
      stop()
      kept = false
    },
  }
}
export type Wheel = ReturnType<typeof createWheel>
