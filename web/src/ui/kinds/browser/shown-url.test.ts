import { expect, test } from 'bun:test'
import { hostOf, shownLink, shownUrl } from './shown-url'

const short = (url: string) => {
  const { host, rest } = shownUrl(url)
  return host + rest
}

test('an address is short, and an unencrypted one is told apart', () => {
  expect(shownUrl('https://www.example.com/')).toEqual({ connection: 'secure', host: 'example.com', rest: '' })
  expect(shownUrl('http://example.com:8080/a?b=1#c')).toEqual({
    connection: 'open',
    host: 'example.com:8080',
    rest: '/a?b=1#c',
  })
  expect(short('https://www.tw/')).toBe('www.tw')
  expect(shownUrl('data:text/html,hi').connection).toBe('none')
  expect(shownUrl('').connection).toBe('none')
})

test('words in the path are read out, and nothing that could disturb the line', () => {
  expect(short('https://zh.wikipedia.org/wiki/%E5%8F%B0%E7%81%A3')).toBe('zh.wikipedia.org/wiki/台灣')
  // A space, a slash, the mark that turns text around, a Cyrillic letter, half a letter.
  for (const kept of ['%20', '%2F', '%E2%80%AE', '%D0%B0', '%E5%8F']) {
    expect(short(`https://a.test/x${kept}`)).toBe(`a.test/x${kept}`)
  }
})

test('no site passes for another', () => {
  expect(shownUrl('https://bank.example@evil.test/').host).toBe('evil.test')
  expect(shownLink('https://bank.example:x@evil.test/a')).toBe('https://evil.test/a')
  // The first letter is Cyrillic.
  expect(shownUrl('https://аpple.com/').host).toBe('xn--pple-43d.com')
  expect(hostOf('https://www.example.com/a')).toBe('example.com')
  expect(hostOf('javascript:alert(1)')).toBe('')
  expect(shownLink('javascript:alert(1)')).toBe('javascript:alert(1)')
})
