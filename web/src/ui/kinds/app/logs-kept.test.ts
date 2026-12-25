import { expect, test } from 'bun:test'
import { keepOpened } from './logs-kept'

const ids = (runs: { runId: number }[]) => runs.map((r) => r.runId)

test('a run that is open stays below the newer ones that pushed it out, and no other old one does', () => {
  const before = [{ runId: 3 }, { runId: 2 }, { runId: 1 }]
  const read = [{ runId: 5 }, { runId: 4 }, { runId: 3 }]
  expect(ids(keepOpened(before, read, new Set([1]), false))).toEqual([5, 4, 3, 1])
  expect(ids(keepOpened(before, read, new Set([3]), false))).toEqual([5, 4, 3])
})

test('looking at what failed only, an open run that did not fail goes', () => {
  const before = [{ runId: 2, error: 'threw' }, { runId: 1 }]
  expect(ids(keepOpened(before, [], new Set([1, 2]), true))).toEqual([2])
})
