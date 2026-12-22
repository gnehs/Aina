import { describe, expect, test } from 'bun:test'
import { between } from '../../core/positions'
import { keysAt } from './positions'

/** A list kept in order by its keys alone, the way rows are: each insert only makes keys for what is new. */
function list() {
  let items: { pos: string }[] = []
  return {
    get length() {
      return items.length
    },
    insert(at: number, n = 1, keys = keysAt(items, at, n)) {
      const made = keys.map((pos) => ({ pos }))
      const next = [...items.slice(0, at), ...made, ...items.slice(at)]
      expect(new Set(next.map((x) => x.pos)).size).toBe(next.length)
      expect(next.toSorted((a, b) => (a.pos < b.pos ? -1 : 1))).toEqual(next)
      items = next
    },
    key: (at: number) => items[at]?.pos ?? null,
    longest: () => Math.max(...items.map((x) => x.pos.length)),
  }
}

describe('keys stay short however a list is filled', () => {
  test.each<[string, (i: number, length: number) => number]>([
    ['always last', (_, length) => length],
    ['always first', () => 0],
    ['always right after the same row', () => 1],
    ['always right before the same row', (_, length) => length - 1],
    ['first and last in turn', (i, length) => (i % 2 ? 0 : length)],
    ['down the list, one after each row', (i, length) => Math.min(i * 2 + 1, length)],
    ['anywhere', (i, length) => ((i * 7919 + 13) % 1009) % (length + 1)],
  ])('%s', (_, where) => {
    const l = list()
    l.insert(0, 2)
    for (let i = 0; i < 1500; i++) l.insert(where(i, l.length))
    expect(l.longest()).toBeLessThanOrEqual(24)
  })

  test('three thousand rows put on top one by one', () => {
    let first: string | null = null
    for (let i = 0; i < 3000; i++) {
      const [key = ''] = keysAt(first === null ? [] : [{ pos: first }], 0, 1)
      if (first !== null) expect(key < first).toBe(true)
      first = key
    }
    expect(first?.length).toBeLessThanOrEqual(4)
  })
})

test('a place filled from both sides in turn, which makes keys longest, keeps its order', () => {
  let [low, high] = ['a1', 'a2']
  for (let i = 0; i < 4000; i++) {
    const [key = ''] = keysAt([{ pos: low }, { pos: high }], 1, 1)
    expect(low < key && key < high).toBe(true)
    if (i % 2) low = key
    else high = key
  }
})

test('there is always room, also between keys made another way', () => {
  const l = list()
  let seed = 1
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % n
  }
  l.insert(0)
  for (let i = 0; i < 1200; i++) {
    const at = next(4) ? next(l.length + 1) : Math.min(next(3), l.length)
    const [before, after] = [at === 0 ? null : l.key(at - 1), l.key(at)]
    if (i % 3) l.insert(at, 1 + next(4))
    else l.insert(at, 1, [between(before, after)])
  }
})
