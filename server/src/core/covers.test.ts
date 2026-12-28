import { expect, test } from 'bun:test'
import { colorsOf, coverColorNames, coverColors, coverInks } from './covers'
import { newId } from './ids'

const light = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [low = 0, high = 0] = [light(a), light(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

test('all words on a cover can be read, and its shapes made out, in every colour', () => {
  for (const name of coverColorNames) {
    const { deep, main, pale } = coverColors[name]
    const words = [
      ['#ffffff', deep],
      [pale, deep],
      [coverInks.ink, pale],
      [coverInks.muted, pale],
    ] as const
    for (const [ink, ground] of words) expect([name, ink, contrast(ink, ground) >= 4.5]).toEqual([name, ink, true])
    // The large icon is there for its looks. White on `main` is what tells one app from another.
    expect([name, contrast('#ffffff', main) >= 3.5, contrast(main, pale) >= 3]).toEqual([name, true, true])
  }
})

test('an app that names no colour has one that comes from its node, and all of them are used', () => {
  const nodes = Array.from({ length: 600 }, () => newId.node())
  for (const node of nodes) expect(colorsOf(node, undefined)).toEqual(colorsOf(node, { cover: { line: 'x' } }))
  expect(new Set(nodes.map((n) => colorsOf(n, undefined).cover)).size).toBe(coverColorNames.length)
})

test('its pages and its cover have the same colour, unless it names one for each', () => {
  const node = newId.node()
  const own = colorsOf(node, undefined).cover
  const [cover, look] = [{ color: 'pink' }, { style: 'tool', color: 'blue' }] as const
  expect(colorsOf(node, { look: { style: 'tool' } })).toEqual({ page: own, cover: own })
  expect(colorsOf(node, { cover, look: { style: 'tool' } })).toEqual({ page: 'pink', cover: 'pink' })
  expect(colorsOf(node, { cover: { line: 'x' }, look })).toEqual({ page: 'blue', cover: 'blue' })
  expect(colorsOf(node, { cover, look })).toEqual({ page: 'blue', cover: 'pink' })
})
