import { describe, expect, test } from 'bun:test'
import { createDots } from './dots'

/** Pictures every `every` ms from `from` until `to`, looked at every 10 ms like a timer would. What the dots were, each once. */
function steps(d: ReturnType<typeof createDots>, from: number, to: number, every: number | null) {
  const seen: number[] = []
  for (let now = from; now < to; now += 10) {
    if (every !== null && (now - from) % every === 0) d.pictured(now)
    const dots = d.at(now)
    if (seen.at(-1) !== dots) seen.push(dots)
  }
  return seen
}
const light = () => {
  const d = createDots()
  d.lighten(true)
  return d
}

describe('a screen that keeps up', () => {
  test('has one dot while a hand scrolls, whatever else moves', () => {
    const d = createDots()
    expect(steps(d, 0, 1000, 20)).toEqual([2])
    d.scrolled(1000)
    expect(d.at(1000)).toBe(1)
    expect(d.at(1190)).toBe(1)
    d.scrolled(1190)
    expect(d.at(1380)).toBe(1)
    expect(d.at(1390)).toBe(2)
  })
})

describe('a screen that cannot keep up', () => {
  test('gets something quick first, and one sharp picture once the page stands', () => {
    const d = light()
    d.begin(0)
    expect(d.at(0)).toBe(1)
    expect(d.wait(100)).toBe(350)
    expect(steps(d, 0, 2000, null)).toEqual([1, 2])
    expect(d.wait(2000)).toBeNull()
  })

  test('has one dot while pictures come one after another, also slow ones', () => {
    for (const every of [30, 100]) {
      const d = light()
      expect(steps(d, 0, 3000, every)).toEqual([2, 1])
      expect(steps(d, 3000, 4000, null)).toEqual([1, 2])
    }
  })

  test('stays sharp with a caret that blinks, and while somebody types', () => {
    for (const every of [500, 530, 200, 120]) expect(steps(light(), 0, 5000, every)).toEqual([2])
  })

  test('a scrollbar that fades after the page came to stand does not blur it again', () => {
    const d = light()
    d.scrolled(0)
    expect(steps(d, 0, 470, null)).toEqual([1, 2])
    expect(steps(d, 470, 770, 10)).toEqual([2])
    expect(steps(d, 770, 3000, null)).toEqual([2])
  })

  test('a caret does not keep a page that moved from standing', () => {
    const d = light()
    steps(d, 0, 600, 30)
    expect(steps(d, 600, 2000, 500)).toEqual([1, 2])
  })

  test('a wheel counts at once, and its short stops get no sharp picture', () => {
    const d = light()
    for (let now = 0; now < 3000; now += 400) {
      d.scrolled(now)
      expect(steps(d, now, now + 400, null)).toEqual([1])
    }
  })

  test('a page in between does not go back and forth', () => {
    const d = light()
    expect(steps(d, 0, 5000, 130)).toEqual([2])
    d.scrolled(5000)
    expect(steps(d, 5000, 10_000, 130)).toEqual([1])
  })

  test('what moved just before the screen was found to be slow counts', () => {
    const d = createDots()
    steps(d, 0, 500, 20)
    d.lighten(true)
    expect(d.at(500)).toBe(1)
    d.lighten(false)
    expect(d.at(510)).toBe(2)
  })
})
