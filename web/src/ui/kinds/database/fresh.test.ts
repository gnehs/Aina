import { expect, test } from 'bun:test'
import { type Agent, marksOf } from './fresh'

const momo: Agent = {
  kind: 'agent',
  agentId: 'ag_momo',
  name: 'Momo',
  onBehalfOf: { userId: 'u_ann', name: '小安' },
}
const ann = { kind: 'human' } as const

const change = (
  at: string,
  actor: typeof momo | typeof ann,
  rows: readonly [id: string, isNew: boolean][],
  node = 'nd_1',
) => ({
  at,
  actor,
  rows: rows.map(([id, isNew]) => ({ table: '_aina_db_rows', key: [node, id], before: isNew ? null : {} })),
})

test('rows an agent touched last are marked, and one it both added and filled in counts as added', () => {
  const marks = marksOf(
    [
      change('5', ann, [['c', false]]),
      change('4', momo, [['a', false]]),
      change('3', momo, [
        ['a', true],
        ['b', false],
        ['c', false],
      ]),
      change('2', momo, [['other', true]], 'nd_2'),
      change('1', momo, [['old', true]]),
    ],
    'nd_1',
    '1',
  )
  expect([...marks].map(([id, m]) => [id, m.by.name, m.added])).toEqual([
    ['a', 'Momo', true],
    ['b', 'Momo', false],
  ])
})
