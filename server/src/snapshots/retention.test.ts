import { expect, test } from 'bun:test'
import { type RetentionInput, retentionDrops } from './retention'

const now = new Date('2026-12-21T12:00:00Z')
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString()
const auto = (id: string, h: number): RetentionInput => ({ id, at: hoursAgo(h), kind: 'auto' })
const manual = (id: string, h: number): RetentionInput => ({ id, at: hoursAgo(h), kind: 'manual' })

test('every auto point from the last 2 days is kept', () => {
  const points = Array.from({ length: 47 }, (_, i) => auto(`a${i}`, i + 0.5))
  expect(retentionDrops(points, now)).toEqual([])
})

test('between 2 and 30 days only the newest auto point of each day survives', () => {
  // Hours before 12-21 12:00Z: 60 is 12-19, 75/80/84 are 12-18, 100/105 are 12-17.
  const points = [
    auto('d19', 60),
    auto('d18-a', 75),
    auto('d18-b', 80),
    auto('d18-c', 84),
    auto('d17-a', 100),
    auto('d17-b', 105),
  ]
  expect(retentionDrops(points, now).sort()).toEqual(['d17-b', 'd18-b', 'd18-c'])
})

test('auto points older than 30 days are deleted; manual points never are', () => {
  const points = [auto('old', 31 * 24), manual('pinned', 400 * 24), manual('recent', 1), auto('day29', 29 * 24)]
  expect(retentionDrops(points, now)).toEqual(['old'])
})

test('the day boundary follows the time zone the caller passes', () => {
  // 50h and 62h ago: 12-19 10:00Z and 12-18 22:00Z. In UTC+8 both are 12-19.
  const points = [auto('a', 50), auto('b', 62)]
  const taipei = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10)
  expect(retentionDrops(points, now)).toEqual([])
  expect(retentionDrops(points, now, taipei)).toEqual(['b'])
})

test('two auto points from the same millisecond: the later id is the one kept, whatever order they come in', () => {
  const a = auto('rp_01A', 72)
  const b = auto('rp_01B', 72)
  expect(retentionDrops([a, b], now)).toEqual(['rp_01A'])
  expect(retentionDrops([b, a], now)).toEqual(['rp_01A'])
})

test('a point that is held on to is kept beside the one its day keeps, not in its place', () => {
  const day = [auto('newest', 75), auto('held', 80), auto('other', 84), auto('old', 31 * 24)]
  expect(retentionDrops(day, now, undefined, new Set(['held', 'old'])).sort()).toEqual(['other'])
  // Being the newest of its day already, it changes nothing for the others.
  expect(retentionDrops(day, now, undefined, new Set(['newest'])).sort()).toEqual(['held', 'old', 'other'])
})
