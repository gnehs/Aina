import { afterAll, expect, test } from 'bun:test'
import { codeInAddress, goToConnect, isConnectPage } from './connect'

/** As much of a browser as going to an address touches. */
const at = { pathname: '/connect' }
const before = { location: globalThis.location, history: globalThis.history }
afterAll(() => Object.assign(globalThis, before))
Object.assign(globalThis, {
  location: at,
  history: { pushState: (_: unknown, __: string, to: string) => Object.assign(at, { pathname: to }) },
})

test('the address alone says which request: /connect none, and a typed code goes to its own', () => {
  expect(codeInAddress()).toBeNull()
  goToConnect(' wdjb mjht ')
  expect(at.pathname).toBe('/connect/WDJB-MJHT')
  expect(codeInAddress()).toBe('WDJB-MJHT')
  expect(['/connect', '/connect/WDJB-MJHT', '/connect.md', '/connections'].map(isConnectPage)).toEqual([
    true,
    true,
    false,
    false,
  ])
})
