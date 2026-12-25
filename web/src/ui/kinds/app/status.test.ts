import { describe, expect, test } from 'bun:test'
import { reachNeed, versionsNeed } from './status'
import type { Connection, Connections } from './store'

const key = (state: 'none' | 'stale' | 'set') =>
  ({ name: 'api', url: 'https://api.example', reach: 'open', key: { of: 'project' }, sharedKey: state }) as Connection
const login = (state: 'none' | 'stale') =>
  ({ name: 'mail', url: 'https://mail.example', reach: 'open', login: { of: 'project', state } }) as Connection
const of = (...connections: Connection[]) => ({ connections, kept: [] }) as unknown as Connections
const fresh = [{ address: 'https://new.example', reach: 'new' as const }]

describe('what the connections row asks for', () => {
  test('what is missing and what no longer counts, for keys and for items', () => {
    expect(reachNeed([], of(key('none')), true)).toBe('pasteKey')
    expect(reachNeed([], of(key('stale')), true)).toBe('pasteAgain')
    expect(reachNeed([], of(login('none')), true)).toBe('chooseItem')
    expect(reachNeed([], of(login('stale')), true)).toBe('chooseAgain')
  })

  test('the first thing to give comes before a new address', () => {
    expect(reachNeed(fresh, of(key('set'), login('none'), key('stale')), true)).toBe('chooseItem')
    expect(reachNeed(fresh, of(key('set')), true)).toBe('newAddress')
    expect(reachNeed(fresh, null, true)).toBe('newAddress')
  })

  test('only the owner hears of a new address, and nobody of what is in order', () => {
    expect(reachNeed(fresh, of(key('set')), false)).toBeNull()
    expect(reachNeed([], of(key('set')), true)).toBeNull()
  })
})

const version = (number: number, over: { published?: boolean; live?: boolean; requested?: boolean } = {}) => ({
  number,
  published: over.published ?? false,
  live: over.live ?? false,
  requested: over.requested ? { by: 'Agent', note: '' } : null,
})
type Built = Parameters<typeof versionsNeed>[0]
const app = (over: Partial<Record<'building' | 'ok', boolean>> & { versions: ReturnType<typeof version>[] }) =>
  ({
    live: over.versions.find((v) => v.live) ?? null,
    building: over.building ?? false,
    latest: { ok: over.ok ?? true },
    versions: over.versions,
  }) as unknown as Built

describe('what the versions row says', () => {
  const live = version(2, { live: true, published: true })

  test('building comes before failed, and failed before a version that waits', () => {
    const versions = [version(3), live]
    expect(versionsNeed(app({ building: true, ok: false, versions }))).toEqual({ state: 'building' })
    expect(versionsNeed(app({ ok: false, versions }))).toEqual({ state: 'failed' })
    expect(versionsNeed(app({ versions }))).toEqual({ state: 'waiting', number: 3 })
  })

  test('the version an agent asks for is named before a newer one', () => {
    const versions = [version(4), version(3, { requested: true }), live]
    expect(versionsNeed(app({ versions }))).toEqual({ state: 'waiting', number: 3 })
  })

  test('nothing waits when the newest is live', () => {
    expect(versionsNeed(app({ versions: [live, version(1, { published: true })] }))).toBeNull()
  })
})
