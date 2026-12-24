import { afterAll, expect, test } from 'bun:test'
import { addDays } from '@ui-sdk/core/date'
import { daysOf, localDay, within } from './day'

const zone = process.env.TZ
afterAll(() => {
  process.env.TZ = zone
})

const zones = ['America/Los_Angeles', 'Asia/Taipei', 'UTC']

test('today is the day on the wall clock, however near midnight and wherever the machine is', () => {
  for (const tz of zones) {
    process.env.TZ = tz
    for (const hour of [0, 23]) expect(localDay(new Date(2026, 11, 31, hour, 30))).toBe('2026-12-31')
  }
})

test('the day after a month end, a leap day, a new year and a clock change is the next one', () => {
  for (const tz of zones) {
    process.env.TZ = tz
    for (const [day, next] of [
      ['2026-04-30', '2026-05-01'],
      ['2026-02-28', '2026-03-01'],
      ['2028-02-28', '2028-02-29'],
      ['2026-12-31', '2027-01-01'],
      ['2026-03-07', '2026-03-08'],
      ['2026-03-08', '2026-03-09'],
      ['2026-11-01', '2026-11-02'],
    ] as const)
      expect(addDays(day, 1)).toBe(next)
  }
})

test('a pick is kept within min and max, with or without a time', () => {
  expect(within('2026-04-01', '2026-04-10', '2026-05-20')).toBe('2026-04-10')
  expect(within('2026-05-21', '2026-04-10', '2026-05-20')).toBe('2026-05-20')
  expect(within('2026-04-10T09:00', '2026-04-10T10:30')).toBe('2026-04-10T10:30')
  expect(within('2026-04-10T09:00')).toBe('2026-04-10T09:00')
})

test('a date strip fills the days of a short span and lists only the given days of a long one', () => {
  expect(daysOf(['2026-04-02T09:00', undefined, '2026-03-30', '2026-03-30', '待定'])).toEqual([
    '2026-03-30',
    '2026-03-31',
    '2026-04-01',
    '2026-04-02',
  ])
  expect(daysOf(['2026-01-01', '2026-06-30'])).toEqual(['2026-01-01', '2026-06-30'])
})
