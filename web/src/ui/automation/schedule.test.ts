import { expect, test } from 'bun:test'
import { cronOf, readSchedule, scheduleText } from './schedule'

test('a picked schedule and its cron expression turn into each other', () => {
  for (const [cron, preset] of [
    ['0 * * * *', 'hourly'],
    ['5 9 * * *', 'daily'],
    ['30 18 * * 1-5', 'weekdays'],
    ['0 7 * * 0', 'weekly'],
    ['15 * * * *', 'custom'],
    ['*/10 9-17 * * 1,3', 'custom'],
    ['0 9 1 * *', 'custom'],
  ] as const) {
    const read = readSchedule(cron)
    expect([cron, read.preset, cronOf(read)]).toEqual([cron, preset, cron])
  }
})

test('a schedule is said in words, and names a time zone that is not here', () => {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  expect(scheduleText('5 9 * * *', here)).toBe('每天 09:05')
  expect(scheduleText('0 7 * * 0', here)).toBe('每週日 07:00')
  expect(scheduleText('*/10 * * * *', here)).toBe('*/10 * * * *')
  const other = here === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo'
  expect(scheduleText('0 * * * *', other)).toBe(`每小時（${other}）`)
})
