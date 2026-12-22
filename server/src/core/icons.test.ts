import { expect, test } from 'bun:test'
import { iconWords } from './icon-words'
import { icons, isIcon, searchIcons, similarIcons } from './icons'

const found = (query: string) => searchIcons(query).map((i) => i.name)

test('an icon is found by its name, by what it is also called, and in Chinese', () => {
  expect(found('home')[0]).toBe('home')
  expect(found('map point')[0]).toBe('map-point')
  expect(found('favorite')).toContain('star')
  expect(found('飛機')[0]).toBe('plane')
  expect(found('旅行').slice(0, 20)).toContain('suitcase')
  expect(found('xyzzy')).toEqual([])
  expect(found('  ')).toEqual([])
})

test('every Chinese word finds something', () => {
  const lost = iconWords.flatMap((w) => w.said).filter((word) => found(word).length === 0)
  expect(lost).toEqual([])
})

test('names close to a wrong one are suggested', () => {
  expect(similarIcons('house')).toContain('home')
  expect(similarIcons('map-pin')).toContain('map-point')
  expect(icons.every((i) => isIcon(i.name))).toBe(true)
  expect(isIcon('🗺️')).toBe(false)
})
