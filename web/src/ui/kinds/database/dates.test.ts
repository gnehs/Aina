import { expect, test } from 'bun:test'
import { dayNumber, dayOf, dragDates, endDrawn, monthFrom, opensOn, weekdayOf, weeksOf } from './dates'

test('a day survives being a number, in any year that can be stored', () => {
  for (const day of ['0001-01-01', '0099-12-31', '1969-12-31', '2024-02-29', '2026-04-01', '9999-12-31']) {
    expect(dayOf(dayNumber(day))).toBe(day)
  }
  expect(weekdayOf(dayNumber('2026-04-01'))).toBe(3)
  expect(weekdayOf(dayNumber('1969-12-28'))).toBe(7)
})

test('a month is whole weeks from Monday on, and months step over years', () => {
  const april = weeksOf('2026-04-01')
  expect([april.length, april[0]?.[0], april.at(-1)?.at(-1)]).toEqual([5, '2026-03-30', '2026-05-03'])
  expect(weeksOf('2027-02-01').length).toBe(4)
  expect(weeksOf('9999-12-01').length).toBeGreaterThan(3)
  expect([monthFrom('2026-12-15', 1), monthFrom('2026-01-31', -1), monthFrom('0001-01-01', -1)]).toEqual([
    '2027-01-01',
    '2025-12-01',
    '0001-01-01',
  ])
})

test('dragging moves the dates and leaves the times; an end stops at the start', () => {
  const trip = { start: '2026-04-01T09:30', end: '2026-04-03' }
  expect(dragDates(trip, 'whole', 30)).toEqual({ start: '2026-05-01T09:30', end: '2026-05-03' })
  expect(dragDates(trip, 'end', -9)).toEqual({ start: '2026-04-01T09:30', end: '2026-04-01' })
  expect(dragDates(trip, 'start', 9)).toEqual({ start: '2026-04-03T09:30', end: '2026-04-03' })
  expect(dragDates({ start: '2026-04-01T09:30', end: null }, 'end', 2)).toEqual({
    start: '2026-04-01T09:30',
    end: '2026-04-03',
  })
  expect(dragDates({ start: '2026-04-01', end: null }, 'whole', -1)).toEqual({ start: '2026-03-31', end: null })
})

test('an end before the start is not drawn, and dragging does not take it away', () => {
  const slip = { start: '2026-04-05', end: '2026-04-01T18:00' }
  expect([endDrawn(slip), endDrawn({ start: '2026-04-05T10:00', end: '2026-04-05' })]).toEqual([null, '2026-04-05'])
  expect(dragDates(slip, 'whole', 1)).toEqual({ start: '2026-04-06', end: '2026-04-01T18:00' })
  expect(dragDates(slip, 'start', -2)).toEqual({ start: '2026-04-03', end: '2026-04-01T18:00' })
  expect(dragDates(slip, 'end', 2)).toEqual({ start: '2026-04-05', end: '2026-04-07T18:00' })
})

test('a timeline opens on today while one of its rows is on the screen then, and where the first begins otherwise', () => {
  const now = dayNumber('2026-12-25')
  const opens = (...rows: [string, string?][]) =>
    dayOf(
      opensOn(
        rows.map(([start, end = null]) => ({ start, end })),
        now,
        7.5,
        21.5,
      ),
    )
  expect(opens(['2026-12-01'], ['2026-12-10'])).toBe('2026-12-01')
  expect(opens(['2027-02-01'], ['2027-02-10'])).toBe('2027-02-01')
  expect(opens(['2026-12-01'], ['2026-12-18'])).toBe('2026-12-25')
  expect(opens(['2026-12-17'])).toBe('2026-12-17')
  expect(opens(['2026-12-01', '2026-12-18'])).toBe('2026-12-25')
  expect(opens(['2027-01-14'])).toBe('2026-12-25')
  expect(opens(['2027-01-15'])).toBe('2027-01-15')
  expect(opens()).toBe('2026-12-25')
})
