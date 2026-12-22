/** Which addresses belong to an app, wherever Aina puts apps (docs/decisions/17). */
import { expect, test } from 'bun:test'
import { appPageAt, appRequestHeaders, isAppAddress } from './app-tab'

const own = 'http://app-x.localhost:3000/'
const path = 'https://aina.test/app/x/'

test('an address belongs to an app if it is under where the app is', () => {
  expect(isAppAddress(own, 'http://app-x.localhost:3000/_aina/me?a=1')).toBe(true)
  expect(isAppAddress(own, 'http://app-y.localhost:3000/')).toBe(false)
  expect(isAppAddress(own, 'https://app-x.localhost:3000/')).toBe(false)
  expect(isAppAddress(path, 'https://aina.test/app/x/trips?a=1')).toBe(true)
  const others = [
    '/',
    '/app/',
    '/app/x',
    '/app/xy/',
    '/app/x/../y/',
    '/app/x/%2e%2e/y/',
    '/app/x/..\\y/',
    '/api/actions/x',
  ]
  for (const other of others) expect([other, isAppAddress(path, `https://aina.test${other}`)]).toEqual([other, false])
  expect(isAppAddress(path, 'https://aina.test@evil.test/app/x/')).toBe(false)
  expect(isAppAddress(path, 'blob:https://aina.test/app/x/')).toBe(false)
})

test('only a page of the app is opened, not a part of the platform beside it', () => {
  for (const base of [own, path]) {
    expect(appPageAt(base, '/')).toBe(base)
    expect(appPageAt(base, '/trips?a=1')).toBe(`${base}trips?a=1`)
    for (const no of ['', 'trips', '@evil.test/', '/_aina/me', '/x/../_aina/me', '/x/%2e%2e/_aina/me']) {
      expect([no, appPageAt(base, no)]).toEqual([no, null])
    }
  }
  expect(appPageAt(path, '/../y/')).toBeNull()
})

test('a cookie is never told', () => {
  expect(appRequestHeaders.has('cookie')).toBe(false)
})
