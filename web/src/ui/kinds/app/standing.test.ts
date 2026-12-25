import { expect, test } from 'bun:test'
import { linkedRequest, requestIn, standingOf, waitingIn } from './standing'

const none = {
  live: null,
  building: false,
  untouched: false,
  latest: null,
  access: { level: 'private' },
  versions: [],
} as const
const built = { ...none, latest: { ok: true }, versions: [{ published: false }] } as const

test('a developer is told what is missing before the app can show', () => {
  expect(standingOf({ ...none, building: true }, true)).toBe('building')
  expect(standingOf({ ...none, latest: { ok: false } }, true)).toBe('failed')
  expect(standingOf(none, true)).toBe('empty')
  expect(standingOf({ ...built, untouched: true }, true)).toBe('template')
  expect(standingOf(built, true)).toBe('ready')
  expect(standingOf({ ...built, building: true }, true)).toBe('building')
  expect(standingOf({ ...built, latest: { ok: false } }, true)).toBe('failed')
  expect(standingOf({ ...built, versions: [{ published: true }] }, true)).toBe('takenDown')
})

test('everyone else learns only whether it is open to them and live', () => {
  expect(standingOf({ ...none, building: true }, false)).toBe('closed')
  expect(standingOf({ ...built, access: { level: 'members' } }, false)).toBe('notLive')
  const takenDown = { ...built, access: { level: 'members' }, versions: [{ published: true }] } as const
  expect(standingOf(takenDown, false)).toBe('takenDown')
})

test('only the newest request waits, and a version put live since then answers it', () => {
  const requested = { note: '好了', by: '小幫手', at: '2026-01-01T00:00:00Z' }
  const asked = (number: number) => ({ number, requested, published: false })
  const quiet = (number: number) => ({ number, requested: null, published: false })
  const waiting = (...versions: { number: number; requested: typeof requested | null; published: boolean }[]) =>
    requestIn({ versions })?.number

  expect(waiting(asked(3), asked(2), quiet(1))).toBe(3)
  expect(waiting(quiet(3), asked(2), quiet(1))).toBe(2)
  expect(waiting(asked(3), { ...quiet(2), published: true }, asked(1))).toBe(3)
  expect(waiting({ ...asked(3), published: true }, asked(2))).toBeUndefined()
  expect(waiting(quiet(4), { ...quiet(3), published: true }, asked(2))).toBeUndefined()
})

test('a handed-out address says what became of the request it names', () => {
  const asked = { at: '', note: '', by: '' }
  const v = (number: number, more: 'asked' | 'published' | null = null) => ({
    number,
    requested: more === 'asked' ? asked : null,
    published: more === 'published',
  })
  const owner = { archived: false, owner: true }
  const of = (versions: ReturnType<typeof v>[], live: number | null = null) => ({
    live: live === null ? null : { number: live },
    versions,
  })
  expect(linkedRequest(of([v(2), v(1, 'asked')]), 1, owner)).toBeNull()
  expect(linkedRequest(of([v(2, 'asked'), v(1, 'asked')]), 1, owner)).toEqual({ state: 'replaced', by: 2 })
  expect(linkedRequest(of([v(1, 'published')], 1), 1, owner)).toEqual({ state: 'live' })
  expect(linkedRequest(of([v(2, 'published'), v(1)], 2), 1, owner)).toEqual({ state: 'passed', by: 2 })
  expect(linkedRequest(of([v(1, 'published')]), 1, owner)).toEqual({ state: 'wasLive' })
  expect(linkedRequest(of([v(1)]), 1, owner)).toEqual({ state: 'gone' })
  expect(linkedRequest(of([v(3, 'asked')]), 999, owner)).toEqual({ state: 'unknown', by: 3 })
  expect(linkedRequest(of([v(1)], 1), 999, owner)).toEqual({ state: 'unknown', by: null })
  expect(linkedRequest(of([]), 1, { archived: false, owner: false })).toEqual({ state: 'notOwner' })
  expect(linkedRequest(of([v(1, 'asked')]), 1, { archived: true, owner: false })).toEqual({ state: 'archived' })
})

test('what waits is the newest version built since the live one, and the one asked for', () => {
  const requested = { note: '好了', by: '小幫手', at: '2026-01-01T00:00:00Z' }
  const v = (number: number, state: 'live' | 'was' | 'built' | 'asked') => ({
    number,
    live: state === 'live',
    published: state === 'live' || state === 'was',
    requested: state === 'asked' ? requested : null,
  })
  const waits = (live: number | null, ...versions: ReturnType<typeof v>[]) =>
    waitingIn({ live: live === null ? null : { number: live }, versions }).map((x) => x.number)

  expect(waits(null, v(2, 'built'), v(1, 'built'))).toEqual([2])
  expect(waits(2, v(4, 'built'), v(3, 'built'), v(2, 'live'), v(1, 'built'))).toEqual([4])
  expect(waits(2, v(4, 'built'), v(3, 'asked'), v(2, 'live'))).toEqual([4, 3])
  expect(waits(1, v(2, 'asked'), v(1, 'live'))).toEqual([2])
  expect(waits(3, v(3, 'live'), v(2, 'built'))).toEqual([])
  // Taken down: what was left behind before the last one that was live does not wait again.
  expect(waits(null, v(3, 'was'), v(2, 'built'))).toEqual([])
  expect(waits(null, v(4, 'built'), v(3, 'was'), v(2, 'built'))).toEqual([4])
})
