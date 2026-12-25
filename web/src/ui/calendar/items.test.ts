import { expect, test } from 'bun:test'
import { type Column, emptyConfig, type View } from '../../../../server/src/kinds/database/model'
import type { NodeId, ProjectId } from '../../domain'
import {
  type Answered,
  databasesOf,
  daysOf,
  firstSpan,
  type Item,
  isWidest,
  itemId,
  itemsOf,
  listRange,
  monthRange,
  type Opened,
  projectGroups,
  widen,
} from './items'

const node = (id: string) => id as NodeId
const source = (nodeId: string, tableId: string, title = nodeId) => ({
  nodeId: node(nodeId),
  tableId,
  title,
  table: '資料表',
  views: [],
})
const columns: Column[] = [
  { id: 'name', name: '名稱', type: 'text', options: [] },
  { id: 'day', name: '日期', type: 'date', options: [] },
]
const views: View[] = [{ id: 'v', name: '月曆', type: 'calendar', config: { ...emptyConfig, date: 'day' } }]
const table = (...rows: [string, string, string][]): Opened => ({
  columns,
  views,
  rows: rows.map(([id, name, day]) => ({ id, pos: id, cells: { name, day } })),
})
const event = (tableId: string, rowId: string, start: string, end?: string) => ({
  tableId,
  rowId,
  column: 'day',
  title: rowId,
  start,
  ...(end && { end, endColumn: 'end' }),
})
const answered: Answered[] = [
  {
    projectId: 'prj_1' as ProjectId,
    sources: [source('a', 't1'), source('b', 't2')],
    events: [event('t1', 'r1', '2026-04-03'), event('t2', 'r2', '2026-04-02', '2026-04-04')],
  },
]
const april = { from: '2026-04-01', to: '2026-05-01' }
const said = (items: readonly Item[]) => items.map((i) => [i.title, i.start, i.end])

test('the answer says what is on, from every table, in order of start', () => {
  expect(said(itemsOf(answered, new Map(), new Map(), april))).toEqual([
    ['r2', '2026-04-02', '2026-04-04'],
    ['r1', '2026-04-03', undefined],
  ])
})

test('an opened table speaks for itself: what the answer has of it is not looked at', () => {
  const opened = new Map([['t1', table(['r3', '新的', '2026-04-01'], ['r1', '改過', '2026-04-09'])]])
  expect(said(itemsOf(answered, opened, new Map(), april))).toEqual([
    ['新的', '2026-04-01', undefined],
    ['r2', '2026-04-02', '2026-04-04'],
    ['改過', '2026-04-09', undefined],
  ])
  // Deleted there, it is gone here though the answer still has it.
  expect(said(itemsOf(answered, new Map([['t1', table()]]), new Map(), april))).toEqual([
    ['r2', '2026-04-02', '2026-04-04'],
  ])
})

test('a dragged item stays where it was put while its table is being read', () => {
  const held = new Map([[itemId('t2', 'r2', 'day'), { to: { start: '2026-04-10', end: '2026-04-12' } }]])
  expect(said(itemsOf(answered, new Map(), held, april))).toEqual([
    ['r1', '2026-04-03', undefined],
    ['r2', '2026-04-10', '2026-04-12'],
  ])
})

test('each database has a color, by its place in the tree, however the sources are listed', () => {
  const tree = [
    { id: node('folder'), parentId: null },
    { id: node('b'), parentId: node('folder') },
    { id: node('a'), parentId: null },
  ]
  const sources = [source('a', 't1'), source('b', 't2'), source('b', 't3')]
  expect(databasesOf(sources, tree).map((d) => [d.title, d.color])).toEqual([
    ['b', 'blue'],
    ['a', 'green'],
  ])
  expect(databasesOf([...sources].reverse(), tree)).toEqual(databasesOf(sources, tree))
  const many = Array.from({ length: 11 }, (_, i) => source(`n${String(i).padStart(2, '0')}`, `t${i}`))
  const colors = databasesOf(many, []).map((d) => d.color)
  expect(colors).not.toContain('gray')
  expect(colors[9]).toBe(colors[0])
})

test('a month reads every cell of itself and of the months beside it', () => {
  // March 2026 begins on a Sunday, May ends on a Sunday.
  expect(monthRange('2026-04-01')).toEqual({ from: '2026-02-23', to: '2026-06-01' })
})

test('a list opens a month at a time either way and stops at 400 days', () => {
  expect(listRange('2026-04-01', firstSpan)).toEqual({ from: '2026-04-01', to: '2026-05-01' })
  expect(listRange('2026-04-01', widen(firstSpan, 'back'))).toEqual({ from: '2026-03-02', to: '2026-05-01' })
  let span = firstSpan
  while (!isWidest(span)) span = widen(span, span.back < 90 ? 'back' : 'ahead')
  expect(span.back + span.ahead).toBe(400)
  expect(widen(span, 'ahead')).toEqual(span)
})

const item = (title: string, start: string, end?: string) => ({ id: title, title, start, ...(end && { end }) }) as Item
const grouped = (items: Item[], range: { from: string; to: string }, today = '2026-04-05') =>
  daysOf(items, range, today).map((d) => [d.day, d.entries.map((e) => [e.item.title, e.until])])

test('the list has a group for each day with something, and each thing once, where it starts', () => {
  const items = [
    item('早就開始', '2026-03-01', '2026-04-09'),
    item('今天', '2026-04-05'),
    item('三天', '2026-04-07', '2026-04-09'),
    item('太遠', '2026-05-09'),
    item('過去了', '2026-04-01'),
  ]
  expect(grouped(items, { from: '2026-04-05', to: '2026-05-05' })).toEqual([
    [
      '2026-04-05',
      [
        ['早就開始', '2026-04-09'],
        ['今天', null],
      ],
    ],
    ['2026-04-07', [['三天', '2026-04-09']]],
  ])
  // Opened back far enough to have its first day, it moves there and is not on today as well.
  expect(grouped(items, { from: '2026-03-01', to: '2026-05-05' })).toEqual([
    ['2026-03-01', [['早就開始', '2026-04-09']]],
    ['2026-04-01', [['過去了', null]]],
    ['2026-04-05', [['今天', null]]],
    ['2026-04-07', [['三天', '2026-04-09']]],
  ])
})

test('opened back, what began before the first day and still goes on stays on today', () => {
  const items = [item('長住', '2026-02-01', '2026-04-20'), item('過去了', '2026-04-01')]
  expect(grouped(items, { from: '2026-03-06', to: '2026-05-05' })).toEqual([
    ['2026-04-01', [['過去了', null]]],
    ['2026-04-05', [['長住', '2026-04-20']]],
  ])
})

test('something that ended before today and started before the list does is on the first day', () => {
  expect(grouped([item('舊的', '2026-02-01', '2026-03-20')], { from: '2026-03-06', to: '2026-05-05' })).toEqual([
    ['2026-03-06', [['舊的', '2026-03-20']]],
  ])
})

test('a project keeps its color as others come, and whatever order they are listed in', () => {
  const [first, second, third] = ['prj_1', 'prj_2', 'prj_3'] as ProjectId[]
  const names = new Map([first, second, third].map((id) => [id as ProjectId, id as string]))
  const colored = (...ids: (ProjectId | undefined)[]) =>
    projectGroups(
      ids.map((projectId) => ({ projectId: projectId as ProjectId })),
      names,
    ).map((g) => [g.key, g.color])
  const two = colored(first, second)
  expect(new Set(two.map(([, color]) => color)).size).toBe(2)
  expect(colored(second, first, second)).toEqual(two)
  expect(colored(third, second, first).slice(0, 2)).toEqual(two)
})
