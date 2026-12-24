import { expect, test } from 'bun:test'
import { createSpent, type Seen } from './spent'

const p = (pid: number, parent: number, own: number, waited = 0, age = 60_000, running = true): Seen => ({
  ...{ pid, parent, own, waited, age, running },
})

test('what a process waited for counts once', () => {
  const spent = createSpent()
  expect(spent([p(1, 0, 100), p(2, 1, 400)], 0)).toBe(500)
  // 2 went on for a while and ended, and 1 was told.
  expect(spent([p(1, 0, 150, 600)], 1_000)).toBe(750)
  expect(spent([p(1, 0, 150, 600), p(3, 1, 50, 0, 500)], 2_000)).toBe(800)
})

test('what nobody waited for counts, as fast as it went when it was seen', () => {
  const spent = createSpent()
  spent([p(1, 0, 100), p(2, 1, 250, 0, 500)], 0)
  // Half of the time it was there it was busy.
  expect(spent([p(1, 0, 100)], 1_000)).toBe(100 + 250 + 500)
  expect(spent([p(1, 0, 100)], 2_000)).toBe(850)
})

test('one too young to have been counted counts by whether it ran, unless someone waited for it', () => {
  const after = (young: Seen, told = 0) => {
    const spent = createSpent()
    spent([p(1, 0, 100), young], 0)
    return spent([p(1, 0, 100, told)], 100)
  }
  expect(after(p(2, 1, 0, 0, 3))).toBe(200)
  expect(after(p(2, 1, 0, 0, 3, false))).toBe(100)
  expect(after(p(2, 1, 0, 0, 3), 40)).toBe(140)
  // There for long and doing nothing: only seen as it ended.
  expect(after(p(2, 1, 0, 0, 500))).toBe(100)
})

test('a swarm of them counts for no more than the processors there are', () => {
  const spent = createSpent(4)
  spent([p(1, 0, 0, 0, 60_000, false), ...Array.from({ length: 40 }, (_, i) => p(i + 2, 1, 0, 0, 3))], 0)
  expect(spent([p(1, 0, 0, 0, 60_000, false)], 100)).toBeCloseTo(400)
})

test('one that ended with those it had started is told to the one above', () => {
  const spent = createSpent()
  spent([p(1, 0, 0), p(2, 1, 100, 300), p(3, 2, 200)], 0)
  expect(spent([p(1, 0, 0, 600)], 1_000)).toBe(600)
})

test('a number that was given to another process is another process', () => {
  const spent = createSpent()
  spent([p(1, 0, 0), p(2, 1, 1_000, 0, 1_000)], 0)
  expect(spent([p(1, 0, 0), p(2, 1, 0, 0, 100)], 1_000)).toBe(2_000)
})
