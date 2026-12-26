import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createPlaces, keptAddress, placesPolicy, suggest } from './places'

const day = 86_400_000
const start = Date.UTC(2026, 0, 1)

/** One left with something to write would write it into a folder that is gone. */
const opened: ReturnType<typeof createPlaces>[] = []
afterEach(() => {
  for (const p of opened.splice(0)) p.clear()
  setSystemTime()
  cleanupTempDirs()
})

function open(dir = tempDir('aina-places')) {
  const paths = { history: join(dir, 'history.json'), sites: join(dir, 'sites.json') }
  const places = createPlaces(paths, (path, content) => writeFileSync(path, content))
  opened.push(places)
  return { places, paths, dir }
}
const urls = (p: ReturnType<typeof createPlaces>, find = '') => p.history(find, null).items.map((v) => v.url)
const tops = (p: ReturnType<typeof createPlaces>) => p.sites().sites.map((s) => s.url)

describe('browsing history', () => {
  test('one line for one address, the latest first, and still there when opened again', () => {
    const { places, dir } = open()
    places.visit('https://a.test/', '甲', null)
    places.visit('https://b.test/', '乙', null)
    places.visit('https://a.test/', '甲的新名字', null)
    places.flush()
    const again = open(dir).places
    expect(again.history('', null).items.map((v) => [v.url, v.title])).toEqual([
      ['https://a.test/', '甲的新名字'],
      ['https://b.test/', '乙'],
    ])
    again.forget('https://a.test/')
    expect(urls(again)).toEqual(['https://b.test/'])
    again.forget(null)
    expect(again.sites()).toEqual({ sites: [], visited: false })
  })

  test('is found by title, by address and by what an encoded address says', () => {
    const { places } = open()
    places.visit('https://a.test/menu', 'Coffee MENU', null)
    places.visit(`https://b.test/${encodeURIComponent('咖啡')}`, '', null)
    expect(urls(places, 'menu')).toEqual(['https://a.test/menu'])
    expect(urls(places, ' B.TEST ')).toHaveLength(1)
    expect(urls(places, '咖啡')).toHaveLength(1)
    expect(urls(places, '沒有')).toEqual([])
  })

  test('comes a part at a time without missing or repeating one', () => {
    const { places } = open()
    const n = placesPolicy.page + 3
    for (let i = 0; i < n; i++) places.visit(`https://a.test/${i}`, '', null)
    const first = places.history('', null)
    const rest = places.history('', first.next)
    expect(rest.next).toBeNull()
    expect(new Set([...first.items, ...rest.items].map((v) => v.url)).size).toBe(n)
  })

  test('keeps no more than its limit, and nothing older than 90 days', () => {
    const { places, paths } = open()
    setSystemTime(new Date(start))
    places.visit('https://old.test/', '', null)
    setSystemTime(new Date(start + 91 * day))
    expect(urls(places)).toEqual([])
    for (let i = 0; i <= placesPolicy.visits; i++) places.visit(`https://a.test/${i}`, '', null)
    places.flush()
    const kept = JSON.parse(readFileSync(paths.history, 'utf8')) as { url: string }[]
    expect([kept.length, kept[0]?.url]).toEqual([placesPolicy.visits, 'https://a.test/1'])
  })

  test('takes a new name only just after the page was come to', () => {
    const { places } = open()
    setSystemTime(new Date(start))
    places.visit('https://a.test/', '舊', null)
    places.name('https://a.test/', '新')
    setSystemTime(new Date(start + placesPolicy.namingMs + 1_000))
    places.name('https://a.test/', '(3) 通知')
    expect(places.history('', null).items[0]?.title).toBe('新')
  })

  test('a file that is broken or of another shape holds nothing, and does not stop anything', () => {
    for (const content of [
      '{',
      '"words"',
      '[null, 3, {"url":"javascript:alert(1)","title":"x","at":1,"times":1}]',
      '{"pinned":7}',
    ]) {
      const { dir, paths } = open()
      writeFileSync(paths.history, content)
      writeFileSync(paths.sites, content)
      const { places } = open(dir)
      expect(places.sites()).toEqual({ sites: [], visited: false })
      places.visit('https://a.test/', '甲', null)
      expect(urls(places)).toEqual(['https://a.test/'])
    }
  })

  test('what was not written yet does not come back after clearing', async () => {
    const { places, paths } = open()
    places.visit('https://a.test/', '甲', null)
    places.pin('https://a.test/')
    places.clear()
    await Bun.sleep(placesPolicy.writeMs + 200)
    places.flush()
    expect([paths.history, paths.sites].map((p) => Bun.file(p).size)).toEqual([0, 0])
  })

  test('writes by itself a moment later', async () => {
    const { places, dir } = open()
    places.visit('https://a.test/', '甲', null)
    await Bun.sleep(placesPolicy.writeMs + 200)
    expect(urls(open(dir).places)).toEqual(['https://a.test/'])
  })
})

describe('the sites of a new tab', () => {
  test('those been to most come first, the pages of a site together, and old visits weigh less', () => {
    const { places } = open()
    setSystemTime(new Date(start))
    for (let i = 0; i < 5; i++) {
      places.visit('https://long-ago.test/', '很久以前', null)
      places.visit('https://long-ago.test/x', '', null)
    }
    setSystemTime(new Date(start + 80 * day))
    for (const page of ['a', 'b', 'c']) places.visit(`https://many.test/${page}`, page, null)
    places.visit('https://once.test/deep', '一次', null)
    places.visit('https://once.test/', '一次的首頁', null)
    expect(places.sites().sites.map((s) => [s.url, s.title])).toEqual([
      ['https://many.test/c', 'c'],
      ['https://once.test/', '一次的首頁'],
      ['https://long-ago.test/', '很久以前'],
    ])
  })

  test('the person’s own are first, eight at most, and a removed one stays away until added again', () => {
    const { places, dir } = open()
    places.visit('https://a.test/', '甲', null)
    places.visit('https://a.test/', '甲', null)
    places.visit('https://b.test/', '乙', null)
    places.pin('https://b.test/')
    expect(places.sites().sites.map((s) => [s.url, s.pinned])).toEqual([
      ['https://b.test/', true],
      ['https://a.test/', false],
    ])
    places.unpin('https://b.test/')
    expect(tops(places)).toEqual(['https://a.test/', 'https://b.test/'])
    places.remove('https://www.a.test/anywhere')
    places.visit('https://a.test/', '甲', null)
    places.flush()
    const again = open(dir).places
    expect(tops(again)).toEqual(['https://b.test/'])
    again.pin('https://a.test/')
    expect(tops(again)).toEqual(['https://a.test/', 'https://b.test/'])

    for (let i = 0; i < placesPolicy.pinned + 2; i++) again.pin(`https://p${i}.test/`)
    expect(again.sites().sites).toHaveLength(placesPolicy.shown)
    expect(again.sites().sites.every((s) => s.pinned)).toBe(true)
  })
})

test('only web addresses are written down, without names and passwords, and whole or not at all', () => {
  expect(keptAddress('https://me:pw@a.test/x?y=1#z')).toBe('https://a.test/x?y=1#z')
  expect(keptAddress('https://a.test/?q=s3cret', (s) => s.replace('s3cret', 'hidden'))).toBe('https://a.test/?q=hidden')
  for (const no of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'about:blank', 'words', '']) {
    expect(keptAddress(no)).toBeNull()
  }
  expect(keptAddress(`https://a.test/${'x'.repeat(placesPolicy.url)}`)).toBeNull()
})

describe('suggestions for what is typed', () => {
  type Seen = Parameters<typeof suggest>[0] extends Iterable<infer E> ? E : never
  const seen = (url: string, title: string, { times = 1, ago = 0 } = {}): Seen => ({
    url,
    title,
    times,
    at: start - ago * day,
    icon: null,
  })
  const found = (visits: Seen[], typed: string, pinned: Parameters<typeof suggest>[1] = []) =>
    suggest(visits, pinned, typed, start).map((s) => s.url)

  test('the site’s name first, then the start of a word, then anywhere', () => {
    const inside = seen('https://a.test/', 'digit', { times: 50 })
    const word = seen('https://b.test/', 'My git notes', { times: 20 })
    const path = seen('https://c.test/x/gitbook', '丙', { times: 10 })
    const name = seen('https://www.github.com/', '丁')
    expect(found([inside, word, path, name], 'GIT')).toEqual([name.url, word.url, path.url, inside.url])
  })

  test('among equals the one been to more, and lately', () => {
    const often = seen('https://a.test/news', '甲', { times: 3 })
    const once = seen('https://b.test/news', '乙', { ago: 1 })
    const longAgo = seen('https://c.test/news', '丙', { times: 8, ago: 60 })
    expect(found([once, longAgo, often], 'news')).toEqual([often.url, once.url, longAgo.url])
  })

  test('every word typed has to be there', () => {
    const both = seen('https://shop.test/lamps', '橡木立燈')
    const one = seen('https://shop.test/chairs', '橡木椅')
    expect(found([both, one], 'shop　立燈')).toEqual([both.url])
  })

  test('an address written in Chinese is found by it', () => {
    const lamp = seen(new URL('https://shop.test/商品/橡木').href, '')
    expect(found([lamp], '商品')).toEqual([lamp.url])
  })

  test('what the person added is found without ever having been there, and once when they have', () => {
    const own = { url: 'https://recipes.test/', title: '食譜', icon: null }
    expect(found([], '食譜', [own])).toEqual([own.url])
    expect(found([seen(own.url, '家常食譜')], 'recipes', [own])).toEqual([own.url])
  })

  test('six at most, and nothing for nothing typed', () => {
    const many = Array.from({ length: 9 }, (_, i) => seen(`https://a.test/${i}`, '頁'))
    expect(found(many, '頁')).toHaveLength(6)
    expect(found(many, '')).toEqual([])
    expect(found(many, ' 　 ')).toEqual([])
  })
})
