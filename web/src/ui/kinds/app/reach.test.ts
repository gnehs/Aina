import { expect, test } from 'bun:test'
import { reachRows } from './reach'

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
