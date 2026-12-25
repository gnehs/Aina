import { expect, test } from 'bun:test'
import { createFollower, type Followed, type NamedTable, placeOf } from './embedded'

const table = (id: string, ...views: string[]): NamedTable => ({
  id,
  name: id,
  views: views.map((v) => ({ id: v, name: v, type: 'table' })),
})
const tables = [table('tbl_costs', 'view_table', 'view_month'), table('tbl_people', 'view_faces')]

test('an embed leads to the first table, to the table it names, or to the table of the view it names', () => {
  expect(placeOf(tables, '')).toEqual({ tableId: 'tbl_costs', viewId: null })
  expect(placeOf(tables, 'tbl_people')).toEqual({ tableId: 'tbl_people', viewId: null })
  expect(placeOf(tables, 'view_faces')).toEqual({ tableId: 'tbl_people', viewId: 'view_faces' })
  expect(placeOf(tables, 'view_month')).toEqual({ tableId: 'tbl_costs', viewId: 'view_month' })
})

test('a table or a view that is not there leads nowhere, and never to another one', () => {
  expect(placeOf(tables, 'tbl_gone')).toBeNull()
  expect(placeOf(tables, 'view_gone')).toBeNull()
  expect(placeOf([], '')).toBeNull()
})

/** A table whose reads get an answer while `answers` says so; `there` false: the answer is that it is gone. */
function counted(answers: () => boolean = () => true, there = true) {
  let reads = 0
  let ready = false
  const it: Followed = {
    get ready() {
      return ready
    },
    async open() {
      reads++
      ready = there && answers()
      return answers()
    },
    async sync() {
      reads++
      return answers()
    },
  }
  return { it, reads: () => reads }
}

test('a table shown in several places is read once, and again only when the clock has moved', async () => {
  const follow = createFollower()
  const { it, reads } = counted()
  await Promise.all([follow(it, 4), follow(it, 4)])
  expect(reads()).toBe(1)
  await follow(it, 4)
  expect(reads()).toBe(1)
  await Promise.all([follow(it, 5), follow(it, 5), follow(it, 5)])
  expect(reads()).toBe(2)
})

test('a reading that got no answer is asked again at the same clock', async () => {
  const follow = createFollower()
  let down = false
  const { it, reads } = counted(() => !down)
  await follow(it, 1)
  down = true
  expect(await follow(it, 2)).toBe(false)
  down = false
  expect(await follow(it, 2)).toBe(true)
  expect(reads()).toBe(3)
})

test('a first reading that got no answer is asked again at the same clock', async () => {
  const follow = createFollower()
  let down = true
  const { it, reads } = counted(() => !down)
  expect(await Promise.all([follow(it, 1), follow(it, 1)])).toEqual([false, false])
  expect(reads()).toBe(1)
  down = false
  expect(await follow(it, 1)).toBe(true)
  expect(await follow(it, 1)).toBe(true)
  expect(reads()).toBe(2)
})

test('a table that is gone has answered: it is not asked again until the clock has moved', async () => {
  const follow = createFollower()
  const { it, reads } = counted(() => true, false)
  expect(await follow(it, 1)).toBe(true)
  expect(await follow(it, 1)).toBe(true)
  expect(reads()).toBe(1)
  await follow(it, 2)
  expect(reads()).toBe(2)
})
