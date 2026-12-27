import { expect, test } from 'bun:test'
import { createNotches } from './notches'

/** Steps as `[ms after the one before, pixels]`. Which of them are notches. */
const told = (steps: readonly (readonly [number, number])[]) => {
  const isNotch = createNotches()
  let now = 1000
  return steps.map(([after, px]) => {
    now += after
    return isNotch(now, px)
  })
}

test('a mouse on Windows or Linux', () => {
  expect(
    told([
      [0, 100],
      [400, 100],
      [120, 100],
      [45, 100],
      [30, 100],
    ]),
  ).toEqual([true, true, true, true, true])
  expect(
    told([
      [0, 120],
      [90, 240],
    ]),
  ).toEqual([true, true])
})

test('a mouse on a Mac, whose notches grow as it is turned faster', () => {
  expect(
    told([
      [0, 4],
      [70, 24],
      [45, 68],
      [35, 160],
      [30, 210],
    ]),
  ).toEqual([false, false, true, true, true])
})

test('a pad goes straight through, also flicked hard and with a frame missing', () => {
  const flick = [2, 9, 34, 80, 140, 190, 160, 120, 90, 60, 41, 20, 6, 1]
  expect(told(flick.map((px) => [16, px])).some(Boolean)).toBe(false)
  expect(told(flick.map((px) => [8, px / 2])).some(Boolean)).toBe(false)
  expect(
    told([
      [0, 3],
      [16, 20],
      [16, 60],
      [16, 90],
      [24, 90],
      [16, 90],
    ]).some(Boolean),
  ).toBe(false)
})

test('a wheel of high resolution, and one that spins freely, move in every frame by themselves', () => {
  expect(
    told([
      [0, 15],
      [30, 15],
      [30, 30],
      [16, 30],
    ]).some(Boolean),
  ).toBe(false)
  expect(
    told([
      [0, 120],
      [15, 120],
      [15, 120],
      [15, 120],
    ]),
  ).toEqual([true, true, false, false])
})
