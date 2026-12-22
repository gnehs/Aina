import { describe, expect, test } from 'bun:test'
import { readOpenHost, readSite, siteCovers } from './reach'

describe('an address an admin opens', () => {
  test.each([
    ['192.168.1.20', '192.168.1.20'],
    [' 192.168.1.0/24 ', '192.168.1.0/24'],
    ['10.0.0.0/8', '10.0.0.0/8'],
    ['fd12::/16', 'fd12::/16'],
    ['NAS', 'nas'],
    ['nas.home.arpa.', 'nas.home.arpa'],
    ['書.lan', 'xn--rov.lan'],
  ])('%s', (raw, host) => expect(readOpenHost(raw)).toEqual({ host }))
  test.each([
    ['8.8.8.8', 'public'],
    ['2606:4700::/32', 'public'],
    ['127.0.0.1', 'never'],
    ['localhost', 'never'],
    ['a.localhost', 'never'],
    ['169.254.169.254', 'never'],
    ['0.0.0.0/0', 'never'],
    ['192.0.0.0/4', 'never'],
    ['::1', 'never'],
    ['http://nas/', 'not_a_host'],
    ['nas:80', 'not_a_host'],
    ['1.2.3', 'not_a_host'],
    ['999.1.1.1', 'not_a_host'],
    ['*.lan', 'not_a_host'],
    ['a b', 'not_a_host'],
  ] as const)('not %s', (raw, problem) => expect(readOpenHost(raw)).toEqual({ problem }))
})

describe('a site a project allows', () => {
  test.each([
    ['github.com', 'github.com'],
    ['https://GitHub.com/gnehs', 'github.com'],
    ['*.pypi.org', '*.pypi.org'],
    ['example.com:8443', 'example.com:8443'],
    ['example.com:443', 'example.com'],
  ])('%s', (raw, site) => expect(readSite(raw)).toBe(site))
  test.each(['', '*', '*.com', 'nas', '192.168.1.1', '1.1.1.1', '[::1]', 'a..b', 'a.b:0', 'a.b:99999', 'a.*.b'])(
    'not %s',
    (raw) => expect(readSite(raw)).toBeNull(),
  )
  test('covers the names it says, on the web’s ports', () => {
    expect(siteCovers('github.com', { host: 'github.com', port: 443 })).toBe(true)
    expect(siteCovers('github.com', { host: 'api.github.com', port: 443 })).toBe(false)
    expect(siteCovers('github.com', { host: 'github.com', port: 22 })).toBe(false)
    expect(siteCovers('*.pypi.org', { host: 'a.b.pypi.org', port: 80 })).toBe(true)
    expect(siteCovers('*.pypi.org', { host: 'pypi.org', port: 443 })).toBe(false)
    expect(siteCovers('*.pypi.org', { host: 'evilpypi.org', port: 443 })).toBe(false)
    expect(siteCovers('a.test:8443', { host: 'a.test', port: 443 })).toBe(false)
  })
})
