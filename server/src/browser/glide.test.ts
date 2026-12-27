import { expect, test } from 'bun:test'
import { createGlide, gliding, type Step } from './glide'

/** What is due every 16 ms from `from` until `to`. */
function steps(g: ReturnType<typeof createGlide>, from: number, to: number): Step[] {
  const out: Step[] = []
  for (let now = from; now <= to; now += 16) {
    const step = g.at(now)
    if (step) out.push(step)
  }
  return out
}
const down = (all: readonly (Step | null)[]) => all.reduce((sum, s) => sum + (s?.dy ?? 0), 0)

test('a notch begins at once, slows down and ends exactly where it should', () => {
  for (const by of [120, -100, 53.5, 900]) {
    const g = createGlide()
    const first = g.notch({ dx: 0, dy: by }, 1000)
    const rest = steps(g, 1016, 1000 + gliding.ms)
    const sizes = [first, ...rest].map((s) => Math.abs(s?.dy ?? 0))
    expect(sizes[0]).toBeGreaterThan(Math.abs(by) / 8)
    expect(sizes.length).toBeGreaterThanOrEqual(8)
    expect(sizes[0]).toBeGreaterThan(sizes.at(-2) ?? 0)
    expect(down([first, ...rest])).toBe(by)
    expect(g.moving()).toBe(false)
    expect(g.at(5000)).toBeNull()
  }
})

test('a notch on top of another adds up, and one back takes what is left away', () => {
  const g = createGlide()
  const all = [g.notch({ dx: 0, dy: 120 }, 0), ...steps(g, 16, 48), g.notch({ dx: 0, dy: 120 }, 60)]
  expect(down([...all, ...steps(g, 76, 400)])).toBe(240)

  g.notch({ dx: 0, dy: 120 }, 1000)
  const back = [g.notch({ dx: 0, dy: -120 }, 1040), ...steps(g, 1056, 1400)]
  expect(back.every((s) => (s?.dy ?? 0) < 0)).toBe(true)
  expect(down(back)).toBe(-120)
})

test('a tick that comes late makes up for it', () => {
  const g = createGlide()
  const first = g.notch({ dx: 120, dy: 0 }, 0)
  expect((first?.dx ?? 0) + (g.at(5000)?.dx ?? 0)).toBe(120)
})

test('a step straight to the page ends only a glide against it', () => {
  const g = createGlide()
  const first = g.notch({ dx: 0, dy: 120 }, 0)
  g.past({ dx: 0, dy: 5 })
  expect(down([first, g.rest()])).toBe(120)
  g.notch({ dx: 0, dy: 120 }, 1000)
  g.past({ dx: 0, dy: -5 })
  expect(g.moving()).toBe(false)
})
