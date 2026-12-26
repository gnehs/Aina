import { expect, test } from 'bun:test'
import { addressOf, destination } from './address'

test('an address goes there and anything else is searched for', () => {
  const to = {
    'https://a.tw/x?y=1': 'https://a.tw/x?y=1',
    'example.com': 'https://example.com',
    ' example.com/a b ': 'https://example.com/a b',
    'sub.example.com:8443/x': 'https://sub.example.com:8443/x',
    '台灣.tw': 'https://台灣.tw',
    'localhost:5173/a': 'http://localhost:5173/a',
    '192.168.1.5:8080': 'http://192.168.1.5:8080',
    'nas:5000': 'http://nas:5000',
    'nas/photos': 'http://nas/photos',
  }
  for (const [typed, url] of Object.entries(to)) expect(destination(typed)).toBe(url)
  for (const words of ['京都 天氣', 'aina', '3.14', 'what is example.com', 'C++ 教學', 'site:example.com 貓']) {
    expect(destination(words)).toBe(`https://www.google.com/search?q=${encodeURIComponent(words)}`)
  }
})

test('only what reads as a web address is one', () => {
  expect([addressOf('example.com'), addressOf(' http://nas:8080/x ')]).toEqual([
    'https://example.com',
    'http://nas:8080/x',
  ])
  for (const no of ['兩個 字', 'javascript://alert', 'file:///etc/passwd', '']) expect(addressOf(no)).toBeNull()
})
