import { expect, test } from 'bun:test'
import { afterClosing } from './tab-order'

const tab = (id: string, opener: string | null = null, lane: string | null = null) => ({ id, opener, lane })

test('closing goes back to the opener, else on to the next', () => {
  const row = [tab('a'), tab('b', 'a'), tab('c', 'b'), tab('d'), tab('e', 'a')]
  expect(afterClosing(row, 'e')).toBe('a')
  expect(afterClosing(row, 'b')).toBe('c')
  expect(afterClosing(row, 'a')).toBe('b')
  expect(afterClosing(row, 'd')).toBe('e')
  expect(afterClosing([tab('a'), tab('x', null, 'a_1')], 'a')).toBeNull()
})
