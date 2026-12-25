/** Where the other side of the Markdown editor goes. The numbers are worked out by hand from decision 47. */
import { describe, expect, test } from 'bun:test'
import { followed, type Stop } from './scroll'

/** 1000 of source in a window of 200, 2000 of preview in a window of 400. */
const source = { scrollHeight: 1000, clientHeight: 200 }
const preview = { scrollHeight: 2000, clientHeight: 400 }
/** A picture: one line of source from 400 to 420, and 900 high in the preview, from 500 to 1400. */
const stops: Stop[] = [
  { from: 400, to: 500 },
  { from: 420, to: 1400 },
]
const flipped = (all: Stop[]) => all.map(({ from, to }) => ({ from: to, to: from }))
const down = (top: number, all = stops) => followed(all, source, preview, top)

describe('the preview follows the source', () => {
  test('the start goes with the start and the end with the end', () => {
    expect(down(0)).toBe(0)
    expect(down(800)).toBe(1600)
    expect(followed(flipped(stops), preview, source, 1600)).toBe(800)
  })

  test('a little of the source is a lot of the preview where a picture stands', () => {
    // At 328 the matched line is 328 * 1000 / 800 = 410, halfway through the picture's line: 950 there,
    // which is 950 * 1600 / 2000 = 760 of scrolling.
    expect(down(328)).toBeCloseTo(760)
  })

  test('there and back is where it was, and it never turns back', () => {
    let last = -1
    for (let top = 0; top <= 800; top += 7) {
      const there = down(top)
      expect(there).toBeGreaterThan(last)
      expect(followed(flipped(stops), preview, source, there)).toBeCloseTo(top)
      last = there
    }
  })

  test('a side with nothing to scroll stays at the top', () => {
    const short = { scrollHeight: 200, clientHeight: 200 }
    expect(followed(stops, source, short, 300)).toBe(0)
    expect(followed(stops, short, preview, 0)).toBe(0)
  })

  test('a block out of order, twice, or past the end is left out', () => {
    const odd = [
      stops[0] as Stop,
      stops[0] as Stop,
      { from: 405, to: 100 },
      { from: 100, to: 600 },
      stops[1] as Stop,
      { from: 1200, to: 3000 },
    ]
    for (const top of [100, 328, 500, 700]) expect(down(top, odd)).toBeCloseTo(down(top))
  })
})
