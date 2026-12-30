import { expect, test } from 'bun:test'
import type { Column, ColumnType } from '../../../../../server/src/kinds/database/model'
import { type Answer, answersOf, missingIn, questionsOf, readAnswers, touched } from './answers'

const col = (id: string, type: ColumnType, more: Partial<Column> = {}): Column => ({
  ...{ id: `col_${id}`, name: id, type, options: [] },
  ...more,
})
const name = col('name', 'text')
const price = col('price', 'number')
const day = col('day', 'date')
const site = col('site', 'url')
const tags = col('tags', 'multi', { options: [{ id: 'opt_a', name: '寺社', color: 'blue' }] })
const columns = [name, price, day, site, tags]
const typed = (...all: [Column, string][]) =>
  new Map(all.map(([column, raw]): [string, Answer] => [column.id, { column, raw }]))

test('what was typed is read as each column reads it, and what was left blank is left out', () => {
  const answers = typed([name, '清水寺'], [price, '1,200'], [day, '2026-04-01T09:30'], [site, ' '])
  expect(readAnswers(answers, columns)).toEqual({
    cells: [
      { column: name, value: '清水寺' },
      { column: price, value: 1200 },
      { column: day, value: '2026-04-01T09:30' },
    ],
    wrong: new Set(),
  })
})

test('every answer that does not fit is named, not only the first', () => {
  const { wrong } = readAnswers(typed([name, '清水寺'], [price, '很多'], [site, '不是網址']), columns)
  expect([...wrong]).toEqual([price.id, site.id])
})

test('a column another table fills, or whose table is out of reach, is not asked for', () => {
  const inverse = col('from', 'relation', { inverseOf: { column: 'col_x', name: 'x' } })
  const unseen = col('unseen', 'relation', { to: null })
  expect(questionsOf([name, inverse, unseen, tags])).toEqual([name, tags])
})

test('an answer to a column that has gone or become a list of options is handed on, not dropped', () => {
  const was = typed([name, '清水寺'], [price, '1200'])
  const now = [name, { ...price, type: 'select' as const }]
  expect(readAnswers(was, now).cells).toContainEqual({ column: price, value: 1200 })
  expect(readAnswers(was, [name]).cells).toContainEqual({ column: price, value: 1200 })
})

test('typed text is read as what its column has become', () => {
  const { wrong } = readAnswers(typed([name, '很多']), [{ ...name, type: 'number' }])
  expect([...wrong]).toEqual([name.id])
})

test('a required column is missing until something is in it, or on its way there', () => {
  const must = { required: true } as const
  const [title, photo] = [{ ...name, ...must }, col('photo', 'file', must)]
  const unseen = col('unseen', 'relation', { to: null, ...must })
  const all = [title, photo, price, unseen]
  expect(missingIn(new Map(), all)).toEqual([title.id, photo.id])
  expect(missingIn(typed([title, '  ']), all, new Set([photo.id]))).toEqual([title.id])
  const chosen: Answer = { column: photo, value: ['fl_1'] }
  expect(missingIn(new Map([...typed([title, '清水寺']), [photo.id, chosen]]), all)).toEqual([])
})

test('only what differs from what the form began with counts as filled in', () => {
  const start = answersOf([{ column: day, value: '2026-04-01' }])
  expect(touched(start, start)).toBe(false)
  expect(touched(new Map([...start, ...typed([name, '  '])]), start)).toBe(false)
  expect(touched(new Map([...start, [tags.id, { column: tags, value: [] }]]), start)).toBe(false)
  expect(touched(new Map([...start, ...typed([name, '清水寺'])]), start)).toBe(true)
  expect(touched(new Map([...start, ...typed([day, ''])]), start)).toBe(true)
})
