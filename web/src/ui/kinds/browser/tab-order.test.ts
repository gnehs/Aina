import { expect, test } from 'bun:test'
import { afterClosing, arrange } from './tab-order'

const tab = (id: string, opener: string | null = null, lane: string | null = null) => ({ id, opener, lane })

test('a tab opened from another stands behind it and those it opened before', () => {
  const tabs = [tab('a'), tab('b'), tab('c', 'a'), tab('d', 'a'), tab('e', 'c'), tab('f')]
  expect(arrange([], tabs)).toEqual(['a', 'c', 'e', 'd', 'b', 'f'])
})

test('nothing moves because something else closed', () => {
  const before = arrange([], [tab('a'), tab('b'), tab('c', 'a')])
  // Once the opener is gone, the tab no longer says who opened it.
  expect(arrange(before, [tab('b'), tab('c')])).toEqual(['c', 'b'])
})

test('an agent’s tab is no place for the person’s own', () => {
  expect(arrange([], [tab('x', null, 'a_1'), tab('y', null, 'a_1'), tab('mine', 'x')])).toEqual(['x', 'y', 'mine'])
})

test('closing goes back to the opener, else on to the next', () => {
  const row = [tab('a'), tab('b', 'a'), tab('c', 'b'), tab('d'), tab('e', 'a')]
  expect(afterClosing(row, 'e')).toBe('a')
  expect(afterClosing(row, 'b')).toBe('c')
  expect(afterClosing(row, 'a')).toBe('b')
  expect(afterClosing(row, 'd')).toBe('e')
  expect(afterClosing([tab('a'), tab('x', null, 'a_1')], 'a')).toBeNull()
})
