import { expect, test } from 'bun:test'
import { movedBefore, type Placed, placed } from './tab-row'

const tab = (id: string, opener: string | null = null, lane = 'owner'): Placed => ({ id, opener, lane })

test('a new tab goes to the end, or behind the one that opened it and its others', () => {
  const row = [tab('a'), tab('b', 'a'), tab('c', 'b'), tab('d')]
  expect(placed(row, tab('e'))).toEqual(['a', 'b', 'c', 'd', 'e'])
  expect(placed(row, tab('e', 'a'))).toEqual(['a', 'b', 'c', 'e', 'd'])
  expect(placed(row, tab('e', 'a', 't-agent'))).toEqual(['a', 'b', 'c', 'd', 'e'])
})

test('a move is said by name, and a name that is gone changes nothing', () => {
  const ids = ['a', 'b', 'c']
  expect(movedBefore(ids, 'c', 'a')).toEqual(['c', 'a', 'b'])
  expect(movedBefore(ids, 'a', null)).toEqual(['b', 'c', 'a'])
  expect(movedBefore(movedBefore(ids, 'c', 'b'), 'c', 'b')).toEqual(['a', 'c', 'b'])
  expect(movedBefore(ids, 'x', 'a')).toBe(ids)
  expect(movedBefore(ids, 'a', 'x')).toBe(ids)
})
