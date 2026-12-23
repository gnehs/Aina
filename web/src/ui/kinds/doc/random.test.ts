/**
 * Random docs in the Markdown editor (decision 47), the same ones each run: one letter typed changes that
 * block by that letter and no other, saved and read again nothing more changes, and a cursor stays in its
 * words while someone else changes, adds, removes or moves a block.
 */
import { expect, test } from 'bun:test'
import { type Block, coerce, normalize, stable } from './blocks'
import { blockAt, blocksOf, edited, folded, fromBlocks, read, textOf } from './source'
import { codec, opened } from './testing'

const DOCS = 400

function random(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const below = (n: number) => Math.floor(next() * n)
  const pick = <T>(from: readonly T[]) => from[below(from.length)] as T
  const some = <T>(most: number, make: () => T) => Array.from({ length: 1 + below(most) }, make)
  return { next, below, pick, some }
}
type Random = ReturnType<typeof random>

const WORDS =
  `京都 抹茶 hello World List<int> a<b <b> <br> </u> <!--c--> \` \`\` \\ \\\` a_b_c 2*3*4 * ** ~ ~~ | [x] ]( (y) # - 1.
20261224. > ! &amp; — ✓ 👍 ，說明 。 「引號」 = + $x$ {a} " ' <https <a@b.c http: www \n`.split(/[ \n]/)
const ADDRESSES = [
  'https://a.b/x',
  'https://a.b/x_y*z*',
  'https://a.b/(p)_q',
  'https://a.b/京都?a=1&b=2',
  'https://a.b/x_(y)',
  'https://a.b/x.',
  'https://例え.jp/路?a=1|b',
  'mailto:x@y.z',
  '#top',
]
const LOOKS = [
  {},
  {},
  {},
  { bold: true },
  { italic: true },
  { strike: true },
  { bold: true, italic: true },
  { code: true },
]
const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }

function randomDoc({ next, below, pick, some }: Random): Block[] {
  let ids = 0
  const words = () =>
    some(4, () => pick([...WORDS, '\n']))
      .join(pick(['', ' ']))
      .trim() || '字'
  const run = (text: string, styles: object = {}) => ({ type: 'text', text, styles })
  const inline = () =>
    some(4, () => {
      const href = pick(ADDRESSES)
      if (next() < 0.2) return { type: 'link', href, content: [run(href)] }
      if (next() < 0.15) return { type: 'link', href, content: [run(words())] }
      if (next() < 0.1) return run(pick(['\\ ', ' ', '京都\\ ']), pick(LOOKS))
      const styles = pick(LOOKS)
      return run('code' in styles ? words().replace(/\n/g, ' ').trim() || '字' : words(), styles)
    })
  const block = (type: string, content: unknown, props: object = plain, children: Block[] = []) => ({
    id: `b${ids++}`,
    type,
    props,
    content,
    children,
  })
  const code = () => block('codeBlock', [run(some(3, words).join('\n'))], { language: 'ts' })
  const item = (depth: number): Block => {
    const type = pick(['bulletListItem', 'bulletListItem', 'numberedListItem', 'checkListItem'])
    const under = () => pick([() => item(depth + 1), () => item(depth + 1), () => block('paragraph', inline()), code])()
    const props = { ...plain, ...(type === 'checkListItem' ? { checked: next() < 0.5 } : {}) }
    return block(type, inline(), props, depth < 4 && next() < 0.3 ? some(3, under) : [])
  }
  const table = () => {
    const width = 1 + below(3)
    const cell = () => ({ type: 'tableCell', content: inline(), props: { ...plain, colspan: 1, rowspan: 1 } })
    const rows = some(3, () => ({ cells: Array.from({ length: width }, cell) }))
    const columnWidths = Array(width).fill(null)
    return block('table', { type: 'tableContent', columnWidths, headerRows: 1, rows }, { textColor: 'default' })
  }
  const make = () =>
    pick([
      () => block('paragraph', inline()),
      () => block('heading', inline(), { ...plain, level: 1 + below(6) }),
      () => block('quote', inline(), { textColor: 'default', backgroundColor: 'default' }),
      () => item(1),
      () => item(1),
      code,
      table,
    ])()
  return [...coerce(some(6, make).map((b) => normalize(opened(b))))]
}

/** The letter typed: no word above has it, and Markdown has no use for it. */
const TYPED = '鱻'
const typedAt = (text: string, at: number) => text.slice(0, at) + TYPED + text.slice(at)

/** What a block says, without the letter and the spaces a rewritten one loses at its ends. */
const says = (b: Block | undefined) =>
  stable({ ...b, id: '' })
    .replaceAll(TYPED, '')
    .replace(/"id":"[^"]*",|\\n|\s/g, '')
    .replace(/\{"styles":\{[^}]*\},"text":"","type":"text"\},?/g, '')
    .replaceAll(',]', ']')

/** Places inside a word: not in an address's scheme, a tag, an entity or a fence. */
const placesIn = (text: string) =>
  [...text.matchAll(/(?<=[京抹說A-Za-z])(?=[都茶明a-z])/g)]
    .map((m) => m.index)
    .filter((at) => {
      const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at)
      return !/^\s*`{3,}/.test(line) && !/(?:<\/?|&)\w*$/.test(line) && !/^\w*(?::|\.a)/.test(text.slice(at))
    })

test('one letter typed is one letter changed, and a cursor stays in its words', () => {
  for (let seed = 0; seed < DOCS; seed++) {
    const r = random(seed)
    const doc = randomDoc(r)
    const source = fromBlocks(doc, codec)
    const text = textOf(source)
    const places = placesIn(text)
    if (!places.length) continue
    const at = r.pick(places)
    const id = blockAt(source, at, codec)
    const where = `doc ${seed} at ${at}`

    const now = edited(source, typedAt(text, at), codec)
    expect(
      now.pieces.map((p) => p.literal),
      where,
    ).toEqual(now.pieces.map(() => null))
    const blocks = blocksOf(now)
    expect(
      blocks.map((b) => (b.id === id ? says(b) : b)),
      where,
    ).toEqual(doc.map((b) => (b.id === id ? says(b) : b)))

    const saved = codec.markdownOf(blocks.find((b) => b.id === id) as Block)
    const again = read(saved, codec).blocks.map(codec.markdownOf)
    expect(again, where).toEqual([saved])

    const others = doc.filter((b) => b.id !== id)
    if (!others.length) continue
    const other = r.pick(others)
    const theirs: Block = {
      ...other,
      type: 'paragraph',
      props: plain,
      content: [{ type: 'text', text: '別人', styles: {} }],
    }
    const without = doc.filter((b) => b !== other)
    const next = r.pick([
      () => doc.map((b) => (b === other ? { ...theirs, children: [] } : b)),
      () => without,
      () => without.toSpliced(r.below(without.length + 1), 0, other),
      () => doc.toSpliced(r.below(doc.length + 1), 0, { ...theirs, id: 'new', children: [] }),
    ])()
    const { source: after, moved } = folded(source, next, codec)
    expect(blocksOf(after), where).toEqual(next)
    const to = moved(at)
    expect(blockAt(after, to, codec), where).toBe(id)
    const more = blocksOf(edited(after, typedAt(textOf(after), to), codec))
    expect(
      more.map((b) => (b.id === id ? says(b) : b)),
      where,
    ).toEqual(next.map((b) => (b.id === id ? says(b) : b)))
  }
})
