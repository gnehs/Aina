import { expect, test } from 'bun:test'
import { keepPlaces, keyOf, noticeOf, type Refused } from './blocked'

const at = (second: number) => new Date(second * 1000).toISOString()
const refused = (host: string, second: number, count = 1): Refused => ({
  ...{ host, port: 443, why: 'not_listed', count, at: at(second) },
})
const hosts = (all: readonly Refused[]) => all.map((b) => b.host)
const none = new Set<string>()

test('a row stays where it is when others come, come again or are dropped by the server', () => {
  let shown = keepPlaces([], [refused('b.com', 2), refused('a.com', 1)])
  expect(hosts(shown)).toEqual(['a.com', 'b.com'])
  shown = keepPlaces(shown, [refused('a.com', 4, 2), refused('evil.com', 3), refused('b.com', 2)])
  expect(hosts(shown)).toEqual(['a.com', 'b.com', 'evil.com'])
  expect(shown[0]?.count).toBe(2)
  shown = keepPlaces(shown, [refused('c.com', 5)])
  expect(hosts(shown)).toEqual(['a.com', 'b.com', 'evil.com', 'c.com'])
})

test('the notice stays about the same site until that one is dealt with', () => {
  const first = [refused('github.com', 1)]
  const seen = noticeOf(first, [], none, null)
  expect(seen?.about.host).toBe('github.com')
  const key = seen && keyOf(seen.about)
  // A command goes on to many others: the server no longer even keeps the first.
  const flood = Array.from({ length: 30 }, (_, i) => refused(`evil${i}.com`, 10 + i)).reverse()
  const blocked = keepPlaces(first, flood)
  const later = noticeOf(blocked, [], none, key)
  expect([later?.about.host, later?.waiting.length]).toEqual(['github.com', 31])
  // Allowed, in whatever way.
  expect(noticeOf(blocked, ['github.com'], none, key)?.about.host).toBe('evil29.com')
  expect(noticeOf(keepPlaces([], [refused('api.example.com', 1)]), ['*.example.com'], none, null)).toBeNull()
  // Put aside, and trying again does not bring it back in the place of another.
  const aside = new Set([keyOf(refused('github.com', 0))])
  expect(
    noticeOf(keepPlaces(blocked, [refused('github.com', 99)]), [], aside, 'evil3.com:443:not_listed'),
  ).toMatchObject({
    about: { host: 'evil3.com' },
  })
})
