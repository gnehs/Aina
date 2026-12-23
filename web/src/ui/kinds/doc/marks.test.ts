import { expect, test } from 'bun:test'
import type { Change } from '../../../domain'
import { type AgentChange, agentChange, runsIn, unexplained } from './marks'
import type { Versions } from './session'

const NODE = 'nd_1'
const row = (id: string, before: string | null, after: string | null) => ({
  table: '_aina_doc_blocks',
  key: [NODE, id],
  node: null,
  before: before === null ? null : { content: before },
  after: after === null ? null : { content: after },
})
const change = (rev: number, rows: Change['rows'], by: 'agent' | 'human' = 'agent') =>
  ({
    ...{ id: `ch_${rev}`, rev, at: '2026-12-23T10:00:00Z', reason: '因為', rows },
    actor: by === 'agent' ? { kind: 'agent', name: 'Momo' } : { kind: 'human', name: '小安' },
  }) as Change
const by = (...changes: Change[]) =>
  new Map<number, AgentChange | null>(changes.map((c) => [c.rev, agentChange(c, NODE)]))
const versions = (blocks: [string, number][], own: number[] = []): Versions => ({
  ...{ basis: Math.max(...blocks.map(([, rev]) => rev)), own: new Set(own) },
  blocks: blocks.map(([id, rev]) => ({ id, rev })),
})

test('neighbours from one change are one run, and what stands between them starts another', () => {
  const known = by(change(5, [row('a', null, '1'), row('b', '1', '2'), row('d', null, '1')]))
  const doc = versions([
    ['a', 5],
    ['b', 5],
    ['c', 2],
    ['d', 5],
  ])
  const runs = runsIn(doc, known).map(({ ids, nth, of }) => ({ ids, nth, of }))
  expect(runs).toEqual([
    { ids: ['a', 'b'], nth: 1, of: 2 },
    { ids: ['d'], nth: 2, of: 2 },
  ])
})

test('a person’s change, a block that was only moved, and one nothing is known of are not marked', () => {
  const known = by(change(6, [row('a', '1', '2')], 'human'), change(5, [row('b', '1', '1')]))
  const doc = versions([
    ['a', 6],
    ['b', 5],
    ['c', 3],
  ])
  expect(runsIn(doc, known)).toEqual([])
})

test('the history is asked once per version, the newest first, and never about what was typed here', () => {
  const doc = versions(
    [
      ['a', 4],
      ['b', 9],
      ['c', 9],
      ['d', 8],
      ['e', 7],
      ['f', 2],
    ],
    [8],
  )
  expect(unexplained(doc, new Map([[7, null]])).map((a) => a.rev)).toEqual([9, 4, 2])
})
