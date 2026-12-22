import { expect, test } from 'bun:test'
import { appSitesFor } from './sites'

const aina = ['https://aina.example.com']

test('an address names an app and back, preview and live apart', () => {
  for (const pattern of [
    'https://{app}.apps.example.com',
    'https://{app}-app.example.com/',
    'http://{app}.nas.test:8080',
  ]) {
    const sites = appSitesFor(pattern, aina, 3000)
    for (const place of [
      { label: 'trip-map-k3f9x2', preview: false },
      { label: 'trip-map-k3f9x2', preview: true },
    ]) {
      const origin = sites?.origin(place) ?? ''
      expect(new URL(origin).origin).toBe(origin)
      expect(sites?.placeOf(new URL(origin).host)).toEqual(place)
      expect(sites?.placeOf(new URL(origin).host.toUpperCase())).toEqual(place)
    }
  }
})

test('nothing but one label at that place is an app, and Aina itself never is', () => {
  const sites = appSitesFor('https://{app}.example.com', aina, 3000)
  for (const host of [
    'aina.example.com',
    'example.com',
    'a.b.example.com',
    'x.example.com.evil.test',
    'xexample.com',
    'x.example.com:444',
    '.example.com',
    'x_y.example.com',
  ]) {
    expect([host, sites?.placeOf(host) ?? null]).toEqual([host, null])
  }
})

test('a pattern that would not keep apps apart is refused at start', () => {
  for (const pattern of [
    'https://apps.example.com',
    'https://apps.example.com/{app}',
    'https://{app}',
    'https://{app}.{app}.example.com',
    'https://a.{app}.example.com',
    'https://{app}@evil.test',
    'ftp://{app}.example.com',
    'javascript:{app}',
  ]) {
    expect(() => appSitesFor(pattern, aina, 3000), pattern).toThrow('AINA_APP_ORIGIN')
  }
})

test('unset, apps open on this machine only; anywhere else they have no address', () => {
  expect(appSitesFor(null, ['http://localhost:3000'], 3000)?.origin({ label: 'x', preview: false })).toBe(
    'http://x.localhost:3000',
  )
  expect(appSitesFor(null, ['http://192.168.1.10:3000'], 3000)).toBeNull()
  expect(appSitesFor(null, ['http://localhost:3000', 'https://aina.example.com'], 3000)).toBeNull()
})
