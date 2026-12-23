import { expect, test } from 'bun:test'
import { standingOf } from './standing'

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
