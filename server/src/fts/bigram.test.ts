import { expect, test } from 'bun:test'
import { tokens } from './bigram'

const cjk = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]'
const run = new RegExp(`(?<cjk>${cjk}+)|(?:(?!${cjk})[\\p{L}\\p{N}])+`, 'gu')
/** What `tokens` promises, said again the short and slow way. */
function expected(input: string): string[] {
  const s = input.normalize('NFKC').toLowerCase()
  return [...s.matchAll(run)].flatMap((m) => {
    const chars = [...m[0]]
    if (!m.groups?.cjk || chars.length === 1) return [m[0]]
    return chars.slice(1).map((c, i) => `${chars[i]}${c}`)
  })
}

test('runs of Chinese, Japanese and Korean become pairs, and other words stay whole', () => {
  expect(tokens('東京飯店 Hotel第3天、京')).toEqual(['東京', '京飯', '飯店', 'hotel', '第', '3', '天', '京'])
  expect(tokens('ＡＢＣ１２ ﾎﾃﾙ')).toEqual(['abc12', 'ホテ', 'テル'])
  expect(tokens('𠮷野家𠮷')).toEqual(['𠮷野', '野家', '家𠮷'])
  expect(tokens(' 、')).toEqual([])
})

test('every character is told apart the same way, alone, beside its own kind and beside another', () => {
  for (let code = 0; code < 0x110000; code++) {
    // Beyond these planes nothing is assigned but tags and private use.
    if (code === 0x40000) code = 0xe0000
    if (code === 0xe0200) break
    const c = String.fromCodePoint(code)
    const s = `a${c}京${c}${c}b`
    const got = tokens(s)
    if (got.join('\n') !== expected(s).join('\n'))
      expect([code.toString(16), got]).toEqual([code.toString(16), expected(s)])
  }
})

test('texts mixed of everything, broken halves of characters included, come out the same', () => {
  let seed = 11
  const upTo = (n: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % n
  }
  const from = [
    [0x20, 0x5f],
    [0x300, 0x70],
    [0x1100, 0x100],
    [0x3041, 0xc0],
    [0x3099, 2],
    [0x4e00, 0x5000],
    [0xac00, 11172],
    [0xd800, 0x800],
    [0xff00, 0xf0],
    [0x20000, 0x3000],
  ] as const
  for (let i = 0; i < 20_000; i++) {
    const s = Array.from({ length: upTo(14) }, () => {
      const [first, many] = from[upTo(from.length)] ?? [0, 1]
      return String.fromCodePoint(first + upTo(many))
    }).join('')
    expect(tokens(s)).toEqual(expected(s))
  }
})
