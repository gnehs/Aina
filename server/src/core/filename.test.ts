import { expect, test } from 'bun:test'
import { createNamer, nameProblem } from './filename'

test('a taken name gets the first number nobody has, and a given name counts as taken', () => {
  const name = createNamer(['a.txt', 'a (3).txt', '沒有副檔名'])
  expect(['a.txt', 'a.txt', 'a.txt', 'b.txt', 'b.txt', '沒有副檔名', '.env', '.env'].map(name)).toEqual([
    'a (2).txt',
    'a (4).txt',
    'a (5).txt',
    'b.txt',
    'b (2).txt',
    '沒有副檔名 (2)',
    '.env',
    '.env (2)',
  ])
})

test('a numbered name is still a valid name, however long the original or its ending', () => {
  for (const long of [`${'長'.repeat(82)}.txt`, `a.${'x'.repeat(250)}`, '長'.repeat(85)]) {
    const name = createNamer([long])
    const given = Array.from({ length: 12 }, () => name(long))
    expect(given.map(nameProblem)).toEqual(given.map(() => null))
    expect(new Set(given).size).toBe(12)
  }
})
