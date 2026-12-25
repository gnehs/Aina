import { expect, test } from 'bun:test'
import { eventsOf } from './events'
import { type Cells, type Column, emptyConfig, type View, type ViewConfig, type ViewType } from './model'

const column = (id: string, name: string, type: Column['type']): Column => ({ id, name, type, options: [] })
const columns = [
  column('name', '名稱', 'text'),
  column('start', '入住', 'date'),
  column('end', '退房', 'date'),
  column('due', '付款期限', 'date'),
  column('paid', '已付', 'bool'),
]
const view = (type: ViewType, config: Partial<ViewConfig> = {}): View => ({
  id: type,
  name: type,
  type,
  config: { ...emptyConfig, date: 'start', ...config },
})
const row = (id: string, cells: Cells) => ({ id, cells: { name: id, ...cells } })
const april = { from: '2026-04-01', to: '2026-05-01' }
const paid = { filters: [{ column: 'paid', op: 'not_empty' as const }] }
const unpaid = { filters: [{ column: 'paid', op: 'empty' as const }] }

/** Each event as `row start~end`, which is what the rules are about. */
const listed = (...given: Parameters<typeof eventsOf>) =>
  eventsOf(...given).map((e) => `${e.title} ${e.start}${e.end ? `~${e.end}` : ''}`)

test('a row on two views by one date column is there once, and lasts as the view that has an end says', () => {
  const rows = [row('飯店', { start: '2026-04-03', end: '2026-04-05' })]
  const views = [view('calendar'), view('timeline', { end: 'end' })]
  expect(eventsOf(rows, columns, views, april)).toEqual([
    { rowId: '飯店', column: 'start', title: '飯店', start: '2026-04-03', end: '2026-04-05', endColumn: 'end' },
  ])
  // A table is no calendar, and a calendar view has no end even where one was written into its settings.
  expect(listed(rows, columns, [view('table')], april)).toEqual([])
  expect(listed(rows, columns, [view('calendar', { end: 'end' })], april)).toEqual(['飯店 2026-04-03'])
})

test('two date columns make two events, and one that is not by the first dated view is named by its column', () => {
  const rows = [row('住宿', { start: '2026-05-10', due: '2026-04-20' })]
  const [stay, due] = [view('calendar'), { ...view('calendar', { date: 'due' }), id: 'view_due' }]
  const labels = (views: View[], range = { ...april, to: '2026-06-01' }) =>
    eventsOf(rows, columns, views, range).map((e) => [e.start, e.label])
  expect(labels([view('table'), stay, due])).toEqual([
    ['2026-04-20', '付款期限'],
    ['2026-05-10', undefined],
  ])
  expect(labels([due, stay])).toEqual([
    ['2026-04-20', undefined],
    ['2026-05-10', '入住'],
  ])
  // Whatever else is in the range, and for a table with the one column nothing is named.
  expect(labels([stay, due], april)).toEqual([['2026-04-20', '付款期限']])
  expect(labels([due], april)).toEqual([['2026-04-20', undefined]])
})

test('a row is there when any view by the column shows it, and only a view that shows it says when it ends', () => {
  const rows = [
    row('訂了', { start: '2026-04-02', end: '2026-04-09', paid: true }),
    row('沒訂', { start: '2026-04-03', end: '2026-04-09' }),
  ]
  const views = [view('calendar', unpaid), view('timeline', { end: 'end', ...paid })]
  expect(listed(rows, columns, views, april)).toEqual(['訂了 2026-04-02~2026-04-09', '沒訂 2026-04-03'])
})

test('of several ends the latest counts, a whole day after any time on it', () => {
  const rows = [row('展覽', { start: '2026-04-01', end: '2026-04-08T18:00', due: '2026-04-08' })]
  const views = [view('timeline', { end: 'end' }), { ...view('timeline', { end: 'due' }), id: 'view_b' }]
  for (const order of [views, views.toReversed()])
    expect(eventsOf(rows, columns, order, april)).toMatchObject([{ end: '2026-04-08', endColumn: 'due' }])
})

test('an end counts from the day of the start on, and one on an earlier day or missing is left out', () => {
  const rows = [
    row('a', { start: '2026-04-05', end: '2026-04-04' }),
    row('b', { start: '2026-04-05' }),
    row('c', { start: '2026-04-05', end: '2026-04-05' }),
    row('d', { start: '2026-04-05', end: '2026-04-05T18:00' }),
    row('e', { start: '2026-04-05T10:00', end: '2026-04-05' }),
    row('f', { start: '2026-04-05T10:00', end: '2026-04-05T11:00' }),
    row('g', { start: '2026-04-05T10:00', end: '2026-04-05T09:00' }),
    row('h', { end: '2026-04-05' }),
  ]
  expect(listed(rows, columns, [view('timeline', { end: 'end' })], april)).toEqual([
    'a 2026-04-05',
    'b 2026-04-05',
    'c 2026-04-05~2026-04-05',
    'd 2026-04-05~2026-04-05T18:00',
    'e 2026-04-05T10:00~2026-04-05',
    'f 2026-04-05T10:00~2026-04-05T11:00',
    'g 2026-04-05T10:00~2026-04-05T09:00',
  ])
})

test('a view that ends rows by the column they start by says nothing of when they end', () => {
  const rows = [row('一日遊', { start: '2026-04-05', end: '2026-04-05' })]
  const itself = view('timeline', { end: 'start' })
  expect(listed(rows, columns, [itself], april)).toEqual(['一日遊 2026-04-05'])
  const views = [itself, { ...view('timeline', { end: 'end' }), id: 'view_b' }]
  expect(eventsOf(rows, columns, views, april)).toMatchObject([{ end: '2026-04-05', endColumn: 'end' }])
})

test('what touches the range is in it: the first day, the last day of what began before, and not the day of `to`', () => {
  const rows = [
    row('跨進來', { start: '2026-03-28', end: '2026-04-01' }),
    row('整個蓋住', { start: '2026-03-01', end: '2026-06-01' }),
    row('早就結束', { start: '2026-03-28', end: '2026-03-31' }),
    row('第一天', { start: '2026-04-01T00:00' }),
    row('最後一天晚上', { start: '2026-04-30T23:59' }),
    row('下個月', { start: '2026-05-01' }),
  ]
  expect(listed(rows, columns, [view('timeline', { end: 'end' })], april).map((e) => e.split(' ')[0])).toEqual([
    '整個蓋住',
    '跨進來',
    '第一天',
    '最後一天晚上',
  ])
})

test('in order of start, a whole day before the times on it, then by name', () => {
  const rows = [
    row('晚餐', { start: '2026-04-02T18:00' }),
    row('B 第二天', { start: '2026-04-02' }),
    row('午餐', { start: '2026-04-02T12:00' }),
    row('A 第二天', { start: '2026-04-02' }),
    row('第一天深夜', { start: '2026-04-01T23:00' }),
  ]
  expect(eventsOf(rows, columns, [view('calendar')], april).map((e) => e.title)).toEqual([
    '第一天深夜',
    'A 第二天',
    'B 第二天',
    '午餐',
    '晚餐',
  ])
})
