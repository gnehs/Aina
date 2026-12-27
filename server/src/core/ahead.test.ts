import { expect, test } from 'bun:test'
import { type Ahead, aheadLimits, arrived, everyMs, newAhead } from './ahead'

/** Pictures that come steadily for `ms`, each `took` on its way. */
function came(a: Ahead, from: number, ms: number, took: number): Ahead {
  let next = a
  for (let at = from; at <= from + ms; at += 50) next = arrived(next, took, at)
  return next
}

test('more leave than at first where those do not last as long as one is on its way', () => {
  const after = (took: number, every: number) => came(newAhead(every, 0), 0, 10_000, took).many
  expect(after(110, everyMs.sharp)).toBe(aheadLimits.most)
  expect(after(300, everyMs.light)).toBe(aheadLimits.most)
  // Light pictures are half as many.
  expect(after(110, everyMs.light)).toBe(aheadLimits.first)
  expect(after(10, everyMs.sharp)).toBe(aheadLimits.first)
})

test('a near line that is farther now lets more leave', () => {
  const near = came(newAhead(everyMs.sharp, 0), 0, 5_000, 10)
  expect(came(near, 5_000, 5_000, 110).many).toBeGreaterThan(near.many)
})

test('one that is quick between slow ones is no queue: the large ones of a new page pass', () => {
  let a = came(newAhead(everyMs.sharp, 0), 0, 5_000, 90)
  const before = a.many
  for (let at = 5_000; at < 15_000; at += 50) a = arrived(a, at % 1000 === 0 ? 95 : 500, at)
  expect(a.many).toBe(before)
  expect(came(a, 15_000, 1_100, 500).many).toBeLessThan(before)
})

test('a picture now and then changes nothing until there are a few', () => {
  let a = came(newAhead(everyMs.sharp, 0), 0, 5_000, 90)
  const before = a.many
  for (let i = 1; i < aheadLimits.fewestPictures; i++) a = arrived(a, 900, 5_000 + i * 60_000)
  expect(a.many).toBe(before)
})

type Line = { readonly mbit: number; readonly ms: number }
const lines = { near: { mbit: 300, ms: 3 }, far: { mbit: 8, ms: 40 }, farther: { mbit: 50, ms: 100 } } as const
const thin: Line = { mbit: 3, ms: 60 }

/**
 * A page that scrolls, sent over a line one picture after the other. What a picture weighs is as it was
 * measured of H.264: the same up to the fourth picture of the page after the last one sent, and then ever more,
 * as what moved is too far away to be found again. `weight`: how much more there is on the page.
 */
function scrolled(o: { line: (second: number) => Line; seconds: number; fixed?: number; weight?: number }) {
  const every = everyMs.sharp
  const kilobytes = (after: number) => (o.weight ?? 1) * Math.min(200, 10 + 16 * Math.max(0, after - 4))
  let ahead = newAhead(every, 0)
  let way: { drawn: number; sent: number; there: number }[] = []
  let next: number | null = null
  let last = Number.NEGATIVE_INFINITY
  let free = 0
  const shown: { at: number; age: number; many: number }[] = []
  const many = () => o.fixed ?? ahead.many
  const send = (drawn: number, at: number) => {
    const { mbit, ms } = o.line(at / 1000)
    // The first is a whole page, and so is one now and then: something opened, or the page began anew.
    const whole = Math.floor(drawn / 7_000) !== Math.floor(last / 7_000)
    const weight = whole ? 330 : kilobytes((drawn - last) / every)
    last = drawn
    // 12 ms to make it, and 6 to show it.
    free = Math.max(free, at + 12) + (weight * 8) / mbit
    way.push({ drawn, sent: at, there: free + 2 * ms + 6 })
  }
  for (let at = 0; at < o.seconds * 1000; at++) {
    const there = way.filter((p) => p.there <= at)
    way = way.filter((p) => p.there > at)
    for (const p of there) {
      ahead = arrived(ahead, at - p.sent, at)
      shown.push({ at, age: at - p.drawn, many: many() })
    }
    if (at % every === 0) next = at
    if (next !== null && way.length < many()) {
      send(next, at)
      next = null
    }
  }
  return (from: number, to: number) => {
    const seen = shown.filter((s) => s.at >= from * 1000 && s.at < to * 1000)
    const ages = seen.map((s) => s.age).toSorted((a, b) => a - b)
    return {
      fps: seen.length / (to - from),
      age: ages[ages.length >> 1] ?? Number.POSITIVE_INFINITY,
      changes: seen.filter((s, i) => i > 0 && s.many !== seen[i - 1]?.many).length,
      fewest: Math.min(...seen.map((s) => s.many)),
    }
  }
}

test.each(Object.entries(lines))('a line that has room is smooth: %s', (_, line) => {
  const seen = scrolled({ line: () => line, seconds: 60 })(5, 60)
  expect(seen.fps).toBeGreaterThan(50)
  expect(seen.age).toBeLessThan(2 * line.ms + 40)
  expect(seen.changes).toBeLessThanOrEqual(1)
})

test('where three keep skipping so much that each is large, more of them are more and younger', () => {
  const o = { line: () => lines.far, seconds: 60 }
  const [seen, three] = [scrolled(o)(5, 60), scrolled({ ...o, fixed: 3 })(5, 60)]
  expect(seen.fps).toBeGreaterThan(three.fps * 2)
  expect(seen.age).toBeLessThan(three.age / 2)
})

test('on a thin line few are on their way, not as old as they were with a fixed six', () => {
  const o = { line: () => thin, seconds: 120, weight: 4 }
  const [seen, three, six] = [undefined, 3, 6].map((fixed) => scrolled({ ...o, ...(fixed && { fixed }) })(60, 120))
  expect(seen?.fewest).toBe(aheadLimits.fewest)
  expect(seen?.age).toBeLessThan((three?.age ?? 0) * 1.1)
  expect(six?.age).toBeGreaterThan((three?.age ?? 0) * 1.5)
})

test('where there is room only for small pictures it tries now and then, and that is worth it', () => {
  const o = { line: () => ({ mbit: 5, ms: 50 }), seconds: 240 }
  const [seen, three] = [scrolled(o)(60, 240), scrolled({ ...o, fixed: 3 })(60, 240)]
  expect(seen.changes).toBeGreaterThan(0)
  expect(seen.fps).toBeGreaterThan(three.fps * 2)
  expect(seen.age).toBeLessThan(three.age)
})

test('no line and no page make it go up and down all the time', () => {
  for (const mbit of [1, 2, 3, 4, 5, 6, 8, 12]) {
    for (const weight of [0.6, 1, 1.5, 2, 4]) {
      // Three minutes, with a try every 15 seconds at most, and a few steps down after each.
      const { changes } = scrolled({ line: () => ({ mbit, ms: 50 }), seconds: 240, weight })(60, 240)
      expect({ mbit, weight, changes: Math.max(48, changes) }).toEqual({ mbit, weight, changes: 48 })
    }
  }
})

test.each([
  ['near', 'far'],
  ['far', 'near'],
  ['near', 'farther'],
  ['farther', 'far'],
] as const)('a line that changes from %s to %s is smooth again within ten seconds', (from, to) => {
  const seen = scrolled({ line: (second) => lines[second < 20 ? from : to], seconds: 60 })(30, 60)
  expect(seen.fps).toBeGreaterThan(50)
  expect(seen.age).toBeLessThan(2 * lines[to].ms + 40)
})

test('from a near line to a far one it stays smooth all the while', () => {
  const seen = scrolled({ line: (second) => lines[second < 20 ? 'near' : 'far'], seconds: 40 })
  expect(seen(21, 25).fps).toBeGreaterThan(40)
})

test('a line that was thin for a while is smooth soon after it is wide again', () => {
  const line = (second: number) => (second > 20 && second < 60 ? { mbit: 0.8, ms: 60 } : lines.far)
  const seen = scrolled({ line, seconds: 100 })
  expect(seen(30, 60).fps).toBeLessThan(10)
  expect(seen(75, 100).fps).toBeGreaterThan(50)
})
