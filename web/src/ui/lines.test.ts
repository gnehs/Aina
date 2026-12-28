import { expect, test } from 'bun:test'
import { type Lines, linesAround } from './lines'

/** A screen of ten lines at `from`. */
const at = (from: number): Lines => ({ from, to: from + 10 })

test('there are more lines where the list is going than where it came from', () => {
  expect(linesAround({ from: 90, to: 105 }, at(100), 6, true)).toEqual({ from: 97, to: 119 })
  expect(linesAround({ from: 105, to: 120 }, at(100), 6, false)).toEqual({ from: 91, to: 113 })
  expect(linesAround({ from: 0, to: 30 }, at(0), 6, true)).toEqual({ from: 0, to: 19 })
})

test('scrolling a line or two draws nothing, and the same object says so', () => {
  const had = { from: 97, to: 119 }
  expect(linesAround(had, at(101), 6, true)).toBe(had)
  expect(linesAround(had, at(102), 6, true)).toBe(had)
  expect(linesAround(had, at(103), 6, true)).toEqual({ from: 100, to: 122 })
})

test('landing somewhere else draws only what is on the screen, and the rest once it is still', () => {
  const landed = linesAround({ from: 97, to: 119 }, at(5000), 6, true)
  expect(landed).toEqual(at(5000))
  expect(linesAround(landed, at(5000), 6, true)).toEqual({ from: 4997, to: 5019 })
})

test('every line on the screen is drawn, however it is scrolled', () => {
  for (const spare of [1, 6, 8]) {
    let had: Lines = { from: 0, to: 30 }
    let top = 0
    for (const by of [1, 1, 3, 7, 40, -2, -2, 1, -30, 900, -1, -5, 5, -900, -40, 2, 2, 2]) {
      top = Math.max(0, top + by)
      had = linesAround(had, at(top), spare, by > 0)
      expect(had.from).toBeLessThanOrEqual(top)
      expect(had.to).toBeGreaterThanOrEqual(top + 10)
      expect(had.to - had.from).toBeLessThanOrEqual(10 + spare * 2 + spare)
    }
  }
})
