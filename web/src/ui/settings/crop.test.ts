import { expect, test } from 'bun:test'
import { fitted, maxZoom, moved, sideOf, whole, zoomed } from './crop'

const wide = { width: 400, height: 200 }

test('it starts with the largest square in the middle', () => {
  expect(whole(wide)).toEqual({ x: 200, y: 100, zoom: 1 })
  expect(sideOf(wide, whole(wide))).toBe(200)
})

test('the picture follows the drag and never leaves a gap', () => {
  expect(moved(wide, whole(wide), 0.25, 0)).toEqual({ x: 150, y: 100, zoom: 1 })
  expect(moved(wide, whole(wide), 9, 9)).toEqual({ x: 100, y: 100, zoom: 1 })
  expect(moved(wide, whole(wide), -9, 0)).toEqual({ x: 300, y: 100, zoom: 1 })
})

test('zooming keeps the point under the fingers where it is', () => {
  const at = { x: 0.25, y: -0.25 }
  const before = whole(wide)
  const after = zoomed(wide, before, 2, at)
  const under = (c: typeof before) => [c.x + at.x * sideOf(wide, c), c.y + at.y * sideOf(wide, c)]
  expect(under(after)).toEqual(under(before))
  expect(zoomed(wide, after, 99).zoom).toBe(maxZoom)
  // Zoomed out again it fits, wherever it was.
  expect(fitted(wide, { x: 399, y: 199, zoom: 0 })).toEqual({ x: 300, y: 100, zoom: 1 })
})
