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

test('an icon is found in Japanese and in simplified Chinese as well', () => {
  expect(found('飛行機')[0]).toBe('plane')
  expect(found('自転車')).toEqual(found('腳踏車'))
  expect(found('カレンダー')).toEqual(found('日曆'))
  expect(found('飞机')).toEqual(found('飛機'))
  expect(found('鼠标')).toEqual(found('滑鼠'))
})

test('every word finds something', () => {
  const lost = iconWords.flatMap((w) => w.said).filter((word) => found(word).length === 0)
  expect(lost).toEqual([])
})

test('names close to a wrong one are suggested', () => {
  expect(similarIcons('house')).toContain('home')
  expect(similarIcons('map-pin')).toContain('map-point')
  expect(icons.every((i) => isIcon(i.name))).toBe(true)
  expect(isIcon('🗺️')).toBe(false)
})
