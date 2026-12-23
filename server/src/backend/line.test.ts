import { expect, test } from 'bun:test'
import { createLine } from './line'

test('people take turns, however many one of them asks for', () => {
  const line = createLine<string>()
  for (const item of ['a1', 'a2', 'a3']) line.push('a', item)
  line.push('b', 'b1')
  line.push('c', 'c1')
  const all = () => true
  const taken = [line.take(all), line.take(all), line.take(all), line.take(all), line.take(all), line.take(all)]
  expect(taken).toEqual(['a1', 'b1', 'c1', 'a2', 'a3', null])
})

test('one whose turn cannot be taken yet keeps it, and does not hold up the others', () => {
  const line = createLine<string>()
  line.push('a', 'full')
  line.push('b', 'b1')
  expect(line.take((i) => i !== 'full')).toBe('b1')
  line.push('b', 'b2')
  expect(line.take(() => true)).toBe('full')
  line.remove('b2')
  expect([line.take(() => true), line.of('b'), line.all()]).toEqual([null, 0, []])
})
