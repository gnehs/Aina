import { afterAll, expect, test } from 'bun:test'
import type { NodeId, ProjectId } from '../domain'
import { recallPages, rememberPage } from './lastView'

const kept = new Map<string, string>()
const before = globalThis.localStorage
globalThis.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
} as Storage
afterAll(() => {
  globalThis.localStorage = before
})

test('pages kept before they had a time are still read, and one opened again gets one and comes first', () => {
  const [project, a, b] = ['prj_a' as ProjectId, 'nd_a' as NodeId, 'nd_b' as NodeId]
  kept.set('aina-recent-ann', JSON.stringify([[project, a], [project, b], 'junk', [project]]))
  expect(recallPages('ann')).toEqual([
    [project, a],
    [project, b],
  ])
  const before = Date.now()
  rememberPage('ann', project, b)
  const [first, second] = recallPages('ann')
  expect(first?.slice(0, 2)).toEqual([project, b])
  expect(first?.[2]).toBeGreaterThanOrEqual(before)
  expect(second).toEqual([project, a])
})
