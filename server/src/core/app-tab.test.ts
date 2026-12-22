/** Which addresses belong to an app, wherever Aina puts apps (docs/decisions/17). */
import { expect, test } from 'bun:test'
import { appPageAt, appRequestHeaders, isAppAddress, isNextOf } from './app-tab'

const path = 'https://aina.test/app/x/'
const preview = 'https://aina.test/app/x/preview/3/'

test('an address belongs to an app if it is under where the app is', () => {
  expect(isAppAddress(path, 'https://aina.test/app/x/_aina/me?a=1')).toBe(true)
  expect(isAppAddress(path, 'http://aina.test/app/x/')).toBe(false)
  expect(isAppAddress(path, 'https://aina.test:3000/app/x/')).toBe(false)
  expect(isAppAddress(path, 'https://aina.test/app/x/trips?a=1')).toBe(true)
  expect(isAppAddress(preview, 'https://aina.test/app/x/preview/3/trips')).toBe(true)
  // What the problem page is dressed with.
  expect(isAppAddress(path, 'https://aina.test/app/_aina/page.css')).toBe(true)
  const others = [
    '/',
    '/app/',
    '/open-app',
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

test('the live version and each preview are places of their own, though one lies under the other', () => {
  const at = (path: string) => `https://aina.test/app/x/${path}`
  for (const [base, url] of [
    [path, at('preview/3/')],
    [path, at('preview/3')],
    [path, at('preview/3/_aina/me')],
    [path, at('x/../preview/3/')],
    [preview, at('')],
    [preview, at('_aina/me')],
    [preview, at('preview/4/')],
    [preview, at('preview/33/')],
  ] as const) {
    expect([base, url, isAppAddress(base, url)]).toEqual([base, url, false])
  }
  expect(appPageAt(path, '/preview/3/')).toBeNull()
  expect(appPageAt(preview, '/../4/')).toBeNull()
})

test('a tab goes on to another preview of its app, and to nothing else', () => {
  const next = (from: string, to: string) => isNextOf(`https://aina.test/app/${from}`, `https://aina.test/app/${to}`)
  expect([next('x/preview/3/', 'x/preview/4/'), next('x/', 'x/')]).toEqual([true, true])
  expect([next('x/', 'x/preview/4/'), next('x/preview/3/', 'x/'), next('x/', 'y/')]).toEqual([false, false, false])
  expect(next('x/preview/3/', 'y/preview/3/')).toBe(false)
  expect(isNextOf(path, 'https://other.test/app/x/')).toBe(false)
})

test('only a page of the app is opened, not a part of the platform beside it', () => {
  for (const base of [path, preview]) {
    expect(appPageAt(base, '/')).toBe(base)
    expect(appPageAt(base, '/trips?a=1')).toBe(`${base}trips?a=1`)
    for (const no of ['', 'trips', '@evil.test/', '/_aina/me', '/x/../_aina/me', '/x/%2e%2e/_aina/me']) {
      expect([no, appPageAt(base, no)]).toEqual([no, null])
    }
  }
  expect(appPageAt(path, '/../y/')).toBeNull()
  expect(appPageAt(path, '/../_aina/frame.js')).toBeNull()
})

test('a cookie is never told', () => {
  expect(appRequestHeaders.has('cookie')).toBe(false)
})
