import { expect, test } from 'bun:test'
import { reachMatters, reachRows } from './reach'
import type { Connections } from './store'

test('each address the versions name is listed once with what holds of it, and a closed one stays listed', () => {
  const app = { reach: { open: ['https://tiles.example.com'], closed: ['https://old.example.com'] } }
  const live = { sites: ['tiles.example.com', 'never.example.com'], connects: [], opens: [] }
  const newest = {
    sites: ['tiles.example.com'],
    connects: [{ name: 'immich', url: 'http://192.168.1.20:2283', write: false, key: null }],
    opens: ['http://192.168.1.20:2283'],
  }
  expect(reachRows(app, [null, live, newest]).map((r) => [r.address, r.reach])).toEqual([
    ['https://tiles.example.com', 'open'],
    ['https://never.example.com', 'off'],
    ['http://192.168.1.20:2283', 'new'],
    ['https://old.example.com', 'closed'],
  ])
})

test('an address that going live opens and a key that is missing wait for someone, each under its own name', () => {
  const rows = [
    { address: 'https://tiles.example.com', reach: 'open' },
    { address: 'https://new.example.com', reach: 'new' },
    { address: 'https://off.example.com', reach: 'off' },
  ] as const
  const photos = {
    name: 'photos',
    url: 'https://tiles.example.com',
    reach: 'open',
    key: { of: 'each' },
    login: null,
    yourKey: 'none',
    sharedKey: null,
  }
  const read = (over: object) => ({ connections: [{ ...photos, ...over }], kept: [] }) as unknown as Connections

  expect(reachMatters(rows, null, true)).toEqual(['new https://new.example.com'])
  // Only the owner opens an address.
  expect(reachMatters(rows, null, false)).toEqual([])
  expect(reachMatters(rows, read({}), false)).toEqual(['none photos https://tiles.example.com'])
  expect(reachMatters(rows, read({ yourKey: 'stale' }), false)).toEqual(['stale photos https://tiles.example.com'])
  expect(reachMatters(rows, read({ yourKey: 'set' }), false)).toEqual([])
})
