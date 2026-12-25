import { expect, test } from 'bun:test'
import { weeksOf } from './dates'
import { type CalendarItem, type DayLayout, itemsOn, layoutMonth, nearestTo } from './month-layout'

const item = (id: string, start: string, end?: string): CalendarItem => ({
  id,
  title: id,
  start,
  end,
  movable: true,
})
/** May 2026 begins on a Friday: its first week is April 27 to May 3, its second May 4 to 10. */
const weeks = weeksOf('2026-05-01')
const lay = (items: CalendarItem[], room = 9) => {
  const days = layoutMonth(weeks, items, room).flat()
  return (date: string) => days.find((d) => d.day === date) as DayLayout
}
const slots = (day: DayLayout) => day.slots.map((s) => s && `${s.item.id}×${s.days}`)

test('what overlaps takes its own layer, and a free layer is used again', () => {
  const on = lay([
    item('a', '2026-05-04', '2026-05-06'),
    item('b', '2026-05-05', '2026-05-08'),
    item('c', '2026-05-07', '2026-05-08'),
    item('d', '2026-05-08'),
  ])
  expect(slots(on('2026-05-04'))).toEqual(['a×3'])
  expect(slots(on('2026-05-05'))).toEqual([null, 'b×4'])
  expect(slots(on('2026-05-07'))).toEqual(['c×2', null])
  expect(slots(on('2026-05-08'))).toEqual([null, null, 'd×1'])
  expect(on('2026-05-05').all.map((x) => x.id)).toEqual(['a', 'b'])
})

test('a bar breaks where the week does, and says which ends go on', () => {
  const on = lay([item('a', '2026-05-09', '2026-05-19')])
  const piece = (date: string) => on(date).slots[0]
  expect(piece('2026-05-09')).toMatchObject({ days: 2, before: false, after: true, lead: true })
  expect(piece('2026-05-11')).toMatchObject({ days: 7, before: true, after: true, lead: false })
  expect(piece('2026-05-18')).toMatchObject({ days: 2, before: true, after: false, lead: false })
})

test('a bar from another month is on the days of this grid that it covers', () => {
  const on = lay([item('a', '2026-04-01', '2026-04-28'), item('b', '2026-05-30', '2026-07-01')])
  expect(on('2026-04-27').slots[0]).toMatchObject({ days: 2, before: true, after: false, lead: true })
  expect(on('2026-05-30').slots[0]).toMatchObject({ days: 2, before: false, after: true })
  expect(on('2026-04-29').all).toEqual([])
})

test('on the same day what lasts longer is above, then what starts earlier in the day, all day first', () => {
  const on = lay([
    item('late', '2026-05-04T15:00'),
    item('early', '2026-05-04T09:00'),
    item('day', '2026-05-04'),
    item('two', '2026-05-04', '2026-05-05'),
    item('three', '2026-05-04', '2026-05-06'),
    item('slip', '2026-05-04T08:00', '2026-05-01'),
  ])
  expect(on('2026-05-04').all.map((x) => x.id)).toEqual(['three', 'two', 'day', 'slip', 'early', 'late'])
})

test('a day with more than fits keeps a layer to say how many, bars through it counted', () => {
  const on = lay(
    [
      item('a', '2026-05-04', '2026-05-08'),
      item('b', '2026-05-05', '2026-05-07'),
      item('c', '2026-05-06'),
      item('d', '2026-05-06'),
    ],
    2,
  )
  expect(slots(on('2026-05-06'))).toEqual([null])
  expect(on('2026-05-06').more).toBe(3)
  expect(on('2026-05-06').all.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd'])
  // b is hidden whole, so the days it runs through say so too.
  expect(on('2026-05-05')).toMatchObject({ more: 1 })
  expect(on('2026-05-07')).toMatchObject({ more: 1 })
  expect(on('2026-05-08')).toMatchObject({ more: 0 })
})

test('exactly what fits is all shown', () => {
  const on = lay([item('a', '2026-05-04'), item('b', '2026-05-04')], 2)
  expect(slots(on('2026-05-04'))).toEqual(['a×1', 'b×1'])
  expect(on('2026-05-04').more).toBe(0)
})

test('a bar hidden in its first week is met by keyboard where it is first shown', () => {
  const on = lay(
    [
      item('x', '2026-05-07', '2026-05-09'),
      item('y', '2026-05-07', '2026-05-09'),
      item('z', '2026-05-08', '2026-05-12'),
    ],
    3,
  )
  expect(on('2026-05-08').more).toBe(0)
  const tight = lay(
    [
      item('x', '2026-05-07', '2026-05-09'),
      item('y', '2026-05-07', '2026-05-09'),
      item('z', '2026-05-08', '2026-05-12'),
    ],
    2,
  )
  expect(tight('2026-05-11').slots[0]).toMatchObject({ lead: true, before: true })
})

test('what is on a day: bars through it first, then by time, and nothing on a day without any', () => {
  const items = [
    item('late', '2026-05-12T15:00'),
    item('early', '2026-05-12T09:00'),
    item('trip', '2026-04-20', '2026-05-12'),
    item('next', '2026-05-13'),
  ]
  expect(itemsOn('2026-05-12', items).map((x) => x.id)).toEqual(['trip', 'early', 'late'])
  expect(itemsOn('2026-05-14', items)).toEqual([])
})

test('the nearest month with something counts every month a bar passes through', () => {
  const trip = [item('a', '2026-03-30', '2026-06-02')]
  expect(nearestTo(trip, '2026-05-01')).toBeNull()
  expect(nearestTo(trip, '2026-08-01')).toBe('2026-06-02')
  expect(nearestTo(trip, '2026-01-01')).toBe('2026-03-30')
})
