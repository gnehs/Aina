import { expect, test } from 'bun:test'
import { readDate } from '../../../../../server/src/kinds/database/model'
import { inYear } from './dates'

const read = (typed: string) => readDate(inYear(typed, 2026))

test.each([
  ['4/1', '2026-04-01'],
  ['4-1', '2026-04-01'],
  ['12.31', '2026-12-31'],
  ['４月２日', '2026-04-02'],
  ['4/1 9:30', '2026-04-01T09:30'],
  ['4月1日 09:30', '2026-04-01T09:30'],
])('%s without a year is a day in the year given', (typed, date) => expect(read(typed)).toBe(date))

test.each([
  ['2025-04-01', '2025-04-01'],
  ['2025年4月1日', '2025-04-01'],
])('%s keeps the year it has', (typed, date) => expect(read(typed)).toBe(date))

test.each(['過幾天', '13/1', '2/30', '4/1/25', '25-4-1', '9:30', '4'])('%s is still not a date', (typed) =>
  expect(read(typed)).toBeNull(),
)
