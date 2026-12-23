/**
 * The picture someone has before there is one of theirs: worked out from their id, so it needs no storing,
 * stays when they change their name, and is the same in both themes and in every browser.
 */

/** FNV-1a over the UTF-8 of the id, then mixed once more: ids of one kind differ only near their end. */
export function hash(id: string): number {
  let h = 0x811c9dc5
  for (const byte of new TextEncoder().encode(id)) h = Math.imul(h ^ byte, 0x01000193)
  h ^= h >>> 15
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  return h >>> 0
}

const at = <T>(list: readonly [T, ...T[]], n: number): T => list[n % list.length] ?? list[0]

export type Leaf = { readonly x: number; readonly y: number; readonly turn: number; readonly size: number }
/** `first` and `second` say which of the two inks. `half` is one leaf in both, `dot` a circle. */
export type Arrangement = {
  readonly first: readonly Leaf[]
  readonly second: readonly Leaf[]
  readonly half?: true
  readonly dot?: { readonly x: number; readonly y: number; readonly r: number }
  /** Turned, three leaves look like a bird and five like an arrow. */
  readonly upright?: true
}

/** One leaf, from tip to tip 54 of the 64 the picture is wide, around its own middle. */
export const LEAF = 'M0-27C17-15 17 12 0 27C-17 12-17-15 0-27Z'
export const HALVES = ['M0-27C17-15 17 12 0 27Z', 'M0-27C-17-15-17 12 0 27Z'] as const

const leaf = (x: number, y: number, turn: number, size: number): Leaf => ({ x, y, turn, size })

/** How leaves stand on a stem, each inside the circle the picture is cut to (avatar-art.test.ts). */
export const ARRANGEMENTS: readonly [Arrangement, ...Arrangement[]] = [
  { first: [leaf(32, 32, 45, 1)], second: [] },
  { first: [leaf(20.5, 41, -48, 0.56)], second: [leaf(38.5, 27.5, 38, 0.76)] },
  { first: [leaf(17, 34, -42, 0.6), leaf(47, 34, 42, 0.6)], second: [leaf(32, 34, 0, 0.88)], upright: true },
  { first: [leaf(23.6, 23.6, 45, 0.76)], second: [leaf(40.4, 40.4, 45, 0.76)] },
  {
    first: [leaf(32, 17.5, 0, 0.5), leaf(32, 46.5, 0, 0.5)],
    second: [leaf(46.5, 32, 90, 0.5), leaf(17.5, 32, 90, 0.5)],
  },
  { first: [leaf(32, 32, 45, 1)], second: [], half: true },
  {
    first: [leaf(22, 45, -58, 0.46), leaf(42, 45, 58, 0.46), leaf(32, 15.5, 0, 0.4)],
    second: [leaf(22.5, 28.5, -45, 0.46), leaf(41.5, 28.5, 45, 0.46)],
    upright: true,
  },
  { first: [leaf(37, 37, 45, 0.82)], second: [], dot: { x: 20, y: 20, r: 9.5 } },
]

const GROUNDS = ['#1f6a47', '#2b5f78', '#7a4a86', '#a8502f', '#33508c', '#8a6412', '#4a5a50', '#a03e5e'] as const
const INKS: readonly [readonly [string, string], ...(readonly [string, string])[]] = [
  ['#cdee86', '#ffffff'],
  ['#ffd98a', '#fff6e0'],
  ['#a9e4d6', '#ffffff'],
  ['#ffc2ae', '#fff1ea'],
]

export type AgentArt = {
  readonly ground: string
  readonly inks: readonly [string, string]
  readonly arrangement: Arrangement
  readonly turn: number
}

export function agentArt(id: string): AgentArt {
  const h = hash(id)
  const arrangement = at(ARRANGEMENTS, h >>> 7)
  return {
    ground: at(GROUNDS, h),
    inks: at(INKS, h >>> 3),
    arrangement,
    turn: arrangement.upright ? 0 : ((h >>> 5) % 4) * 90,
  }
}

const HUES = [145, 205, 255, 300, 350, 30, 70, 105] as const
export const hueOf = (id: string): number => at(HUES, hash(id))

const graphemes = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' })

/** What a name is read by: its first letter or number, past any brackets, spaces or pictures before it. */
export function firstOf(name: string): string {
  for (const { segment } of graphemes.segment(name.normalize('NFKC')))
    if (/[\p{L}\p{N}]/u.test(segment)) return segment.toUpperCase()
  return '?'
}
