import { expect, test } from 'bun:test'
import { pasted, pieces } from './input'

test('a paste cannot end itself early or interrupt the shell', () => {
  expect(pasted('harmless\x1b[201~\rtouch PWNED\r')).toBe('harmless[201~\rtouch PWNED\r')
  expect(pasted('a\x03\x04\x9b201~b\x7f')).toBe('a201~b')
  expect(pasted('一\t二\r\n三\n😀')).toBe('一\t二\r\n三\n😀')
})

test('long input goes in pieces, all of it and in order', () => {
  const all = Array.from({ length: 20_000 }, (_, i) => `${i} 展😀`).join('\n')
  const sent = pieces(all)
  expect(sent.length).toBeGreaterThan(5)
  expect(sent.join('')).toBe(all)
  // Each is whole text by itself: the server turns each into bytes on its own.
  expect(Buffer.concat(sent.map((p) => Buffer.from(p))).toString()).toBe(all)
  expect(Math.max(...sent.map((p) => JSON.stringify(p).length))).toBeLessThan(100_000)
})

test('a character of two halves is not cut', () => {
  expect(pieces('a😀😀b', 2)).toEqual(['a', '😀', '😀', 'b'])
  expect(pieces('ls\r')).toEqual(['ls\r'])
  expect(pieces('')).toEqual([])
})
