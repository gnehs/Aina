import { describe, expect, test } from 'bun:test'
import { axisLabel, columnsOf, fullLabel, type Points, ranked, read, scale } from './chart-data'
import { axisNumber, formatNumber } from './format'
import { spaced } from './Plot'
import type { ChartData } from './types'

const points = (data: NonNullable<ChartData>, x: string, ...ys: string[]): Points => {
  const r = read(data, x, ys)
  if (r.missing !== null) throw new Error(r.missing)
  return r.points
}
const values = (p: Points, i = 0) => p.series[i]?.values

describe('what it reads', () => {
  test('a query, a SELECT and plain objects say the same', () => {
    const query = {
      title: '花費',
      columns: [
        { name: '類別', type: 'select' },
        { name: '金額', type: 'number' },
      ],
      rows: [
        { rowId: 'a', cells: { 類別: '餐飲', 金額: 100 } },
        { rowId: 'b', cells: { 類別: '交通', 金額: 30 } },
      ],
      total: 2,
    }
    const select = {
      columns: ['類別', '金額'],
      rows: [
        ['餐飲', 100],
        ['交通', 30],
      ],
      total: 2,
      more: false,
    }
    const plain = [
      { 類別: '餐飲', 金額: 100 },
      { 類別: '交通', 金額: 30 },
    ]
    const seen = [query, select, plain].map((d) => points(d, '類別', '金額'))
    expect(seen[0]?.keys).toEqual(['餐飲', '交通'])
    expect(values(seen[0] as Points)).toEqual([100, 30])
    expect(seen[1]).toEqual(seen[0] as Points)
    expect(seen[2]).toEqual(seen[0] as Points)
  })

  test('rows with the same key are added up, and named ones then go by size', () => {
    const p = points(
      [
        { k: '交通', n: 5 },
        { k: '餐飲', n: 40 },
        { k: '餐飲', n: 2 },
        { k: null, n: 1 },
      ],
      'k',
      'n',
    )
    expect(values(p)).toEqual([5, 42, 1])
    expect(ranked(p, 20).points.keys).toEqual(['餐飲', '交通', '（空白）'])
  })

  test('an order chosen in the query stays', () => {
    expect(
      ranked(
        points(
          [
            { k: '一', n: 1 },
            { k: '二', n: 9 },
          ],
          'k',
          'n',
        ),
        20,
      ).points.keys,
    ).toEqual(['一', '二'])
  })

  test('a link shows its name without the id', () => {
    expect(points([{ k: ['京都 (row_01ab)', '大阪 (row_02cd)'], n: 1 }], 'k', 'n').keys).toEqual(['京都、大阪'])
  })

  test('a column that is not there is named, and no rows is not a mistake', () => {
    expect(read([{ a: 1 }], 'b', ['a']).missing).toBe('b')
    expect(read({ columns: ['a'], rows: [] }, 'zz', ['a']).missing).toBeNull()
  })

  test('it knows when it was given only the first rows', () => {
    const r = read({ columns: ['a', 'n'], rows: [['x', 1]], total: 900 }, 'a', ['n'])
    expect(r.missing === null && r.partial).toEqual({ shown: 1, total: 900 })
  })

  test('dates and numbers go in order, and a row without one is left out', () => {
    const p = points(
      [
        { d: '2026-04-03', n: 3 },
        { d: null, n: 9 },
        { d: '2026-04-01', n: 1 },
      ],
      'd',
      'n',
    )
    expect(p.kind).toBe('date')
    expect(p.keys).toEqual(['2026-04-01', '2026-04-03'])
    expect(
      points(
        [
          { d: 10, n: 1 },
          { d: 9, n: 2 },
        ],
        'd',
        'n',
      ).keys,
    ).toEqual(['9', '10'])
  })

  test('a missing number is not a zero, and text is not a number', () => {
    expect(
      values(
        points(
          [
            { k: 'a', n: null },
            { k: 'b', n: '12' },
            { k: 'c', n: 0 },
          ],
          'k',
          'n',
        ),
      ),
    ).toEqual([null, null, 0])
  })
})

test('past what fits, the smallest go into one entry that keeps the sum', () => {
  const many = Array.from({ length: 1500 }, (_, i) => ({ k: `第 ${i}`, n: i }))
  const { points: p, rest } = ranked(points(many, 'k', 'n'), 20)
  expect(p.keys).toHaveLength(20)
  expect(p.keys[0]).toBe('第 1499')
  expect(rest?.count).toBe(1480)
  const drawn = (values(p) ?? []).reduce<number>((a, b) => a + (b ?? 0), 0)
  expect(drawn + (rest?.sums[0] ?? 0)).toBe((1499 * 1500) / 2)
})

describe('columns of dates', () => {
  const daily = (days: number) =>
    points(
      Array.from({ length: days }, (_, i) => ({
        d: new Date(Date.UTC(2024, 0, 31 + i)).toISOString().slice(0, 10),
        n: 1,
      })),
      'd',
      'n',
    )

  test('a day with nothing keeps its place', () => {
    const { points: p, by } = columnsOf(
      points(
        [
          { d: '2026-02-27', n: 1 },
          { d: '2026-03-02', n: 2 },
        ],
        'd',
        'n',
      ),
      50,
    )
    expect(p.keys).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'])
    expect(values(p)).toEqual([1, null, null, 2])
    expect(by).toBeNull()
  })

  test('more days than fit are added up by month, then by year', () => {
    const month = columnsOf(daily(400), 60)
    expect(month.by).toBe('month')
    expect(month.points.keys.slice(0, 3)).toEqual(['2024-01', '2024-02', '2024-03'])
    expect(values(month.points)?.slice(0, 2)).toEqual([1, 29])
    const year = columnsOf(daily(4000), 60)
    expect(year.by).toBe('year')
    expect((values(year.points) ?? []).reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(4000)
  })

  test('one day, and the hours of one day', () => {
    expect(columnsOf(daily(1), 60).points.keys).toHaveLength(1)
    const hours = points(
      [
        { d: '2026-04-01T09:30', n: 1 },
        { d: '2026-04-01T13:00', n: 2 },
      ],
      'd',
      'n',
    )
    expect(columnsOf(hours, 60).points.keys).toEqual(hours.keys)
    expect(axisLabel(hours, '2026-04-01T09:30')).toBe('09:30')
  })
})

describe('the scale', () => {
  const of = (...n: (number | null)[]) =>
    points(
      n.map((v, i) => ({ k: `${i}`, n: v })),
      'k',
      'n',
    )
  test.each([
    [
      [0, 87],
      [0, 50, 100],
    ],
    [[3], [0, 1, 2, 3]],
    [
      [-30, 50],
      [-40, -20, 0, 20, 40, 60],
    ],
    [
      [-5, -5],
      [-6, -4, -2, 0],
    ],
    [
      [0, 0],
      [0, 0.5, 1],
    ],
    [
      [0.1, 0.3],
      [0, 0.1, 0.2, 0.3],
    ],
  ])('%p', (n, ticks) => {
    expect(scale(of(...n), true).ticks).toEqual(ticks)
  })
  test('a line far from zero does not have to reach it, bars always do', () => {
    expect(scale(of(31.2, 31.9), false).low).toBeGreaterThan(30)
    expect(scale(of(31.2, 31.9), true).low).toBe(0)
  })
})

test('numbers and dates are written the way they are in Taiwan', () => {
  expect(formatNumber(1234567)).toBe('1,234,567')
  expect(formatNumber(-3200, 'money')).toBe('-$3,200')
  expect(formatNumber(31.456, 'money')).toBe('$31.46')
  expect(formatNumber(45, 'percent')).toBe('45%')
  expect(axisNumber(20_000, 'money')).toBe('$2萬')
  expect(axisNumber(2_000, 'number')).toBe('2,000')
  const p = points(
    [
      { d: '2026-04-01', n: 1 },
      { d: '2026-05-01', n: 1 },
    ],
    'd',
    'n',
  )
  expect(fullLabel(p, '2026-04-01')).toBe('2026年4月1日')
  expect(['2026', '2026-04', '2026-04-01 09:30'].map((key) => fullLabel(p, key))).toEqual([
    '2026年',
    '2026年4月',
    '2026年4月1日 09:30',
  ])
  expect(axisLabel(p, '2026-04-01')).toBe('4/1')
  expect(axisLabel(p, '2026-04')).toBe('4月')
})

describe('labels under a chart', () => {
  const at = (...xs: number[]) => xs.map((x) => ({ x, half: 10, said: String(x) }))
  test('are evenly spaced when some of them have no room', () => {
    const months = at(...Array.from({ length: 12 }, (_, i) => 10 + i * 30))
    expect(spaced(months)).toEqual(months.filter((_, i) => i % 2 === 0))
  })
  test('fall where they can when the dates come in clumps', () => {
    expect(spaced(at(10, 12, 14, 16, 300)).map((l) => l.x)).toEqual([10, 300])
  })
})
