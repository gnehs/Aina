/**
 * Whatever the editor can make is saved and read back as Markdown the same (decision 47). Blocks go
 * through the real editor, `coerce`, the server's checks, and the server's own Markdown both ways.
 */
import { describe, expect, test } from 'bun:test'
import { parseBlock } from '../../../../../server/src/kinds/doc/blocks'
import { blockMarkdown, parseMarkdown } from '../../../../../server/src/kinds/doc/markdown'
import { type Block, coerce, normalize } from './blocks'
import { opened } from './testing'

const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const t = (text: string, styles: object = {}) => ({ type: 'text', text, styles })
let n = 0
const block = (type: string, content?: unknown, props: object = {}, children: Block[] = []): Block => ({
  id: `b${n++}`,
  type,
  props: { ...plain, ...props },
  ...(content === undefined ? {} : { content }),
  children,
})
const p = (...content: unknown[]) => block('paragraph', content)
const item = (words: string, children: Block[] = [], type = 'bulletListItem') =>
  block(type, [t(words)], type === 'checkListItem' ? { checked: true } : {}, children)
const cell = (words: string, props: object = {}) => ({
  type: 'tableCell',
  content: words ? [t(words)] : [],
  props: { colspan: 1, rowspan: 1, ...plain, ...props },
})
const table = (rows: unknown[][], content: object = {}): Block => ({
  id: `b${n++}`,
  type: 'table',
  props: { textColor: 'default' },
  content: {
    type: 'tableContent',
    columnWidths: (rows[0] ?? []).map(() => null),
    headerRows: 1,
    rows: rows.map((cells) => ({ cells })),
    ...content,
  },
  children: [],
})
const grid = [
  [cell('日期'), cell('地點')],
  [cell('1/12'), cell('京都')],
]

const stripped = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stripped)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => k !== 'id')
            .map(([k, x]) => [k, stripped(x)]),
        )
      : v

/** What the editor holds, tidied as it is before a save, then saved: each block the server takes. */
function saved(blocks: Block[]) {
  return coerce(blocks.map((b) => normalize(opened(b)))).map((b) => {
    const r = parseBlock(JSON.stringify(b))
    if (!r.ok) throw new Error(`the server refuses ${JSON.stringify(b)}: ${r.issues[0]?.message}`)
    return r.block
  })
}

function readBack(blocks: Block[]) {
  const stored = saved(blocks)
  const again = stored.flatMap((b) => {
    const r = parseMarkdown(blockMarkdown(b))
    if (!r.ok) throw new Error(`its Markdown is refused: ${blockMarkdown(b)} ${r.issues[0]?.message}`)
    return r.blocks
  })
  return { stored: stripped(stored), again: stripped(again) }
}

const kept: Record<string, Block> = {
  paragraph: p(t('粗', { bold: true }), t(' '), t('斜', { italic: true }), t(' '), t('刪', { strike: true })),
  inlineCode: p(t('a`b', { code: true })),
  angles: p(t('List<int> <T> <!-- c --> <br>')),
  syntax: p(t('# x 1. y - z > q | a | ~~s~~ `c` **b** [l](u) \\ _a_')),
  breaks: p(t('a\n\nb\n')),
  link: p({ type: 'link', href: 'https://a.b/(x)_y', content: [t('連')] }),
  heading: block('heading', [t('C #')], { level: 3 }),
  quote: { ...block('quote', [t('a\nb')]), props: { textColor: 'default', backgroundColor: 'default' } },
  code: { ...block('codeBlock', [t('  <a>\n\n  b')]), props: { language: 'ts' } },
  divider: { ...block('divider'), props: {} },
  nested: item('a', [p(t('x')), item('b', [item('c')], 'checkListItem')]),
  numbered: block('numberedListItem', [t('七')], { start: 7 }),
  emptyTodo: block('checkListItem', [], { checked: false }),
  table: table(grid),
  tableOfOneRow: table([[cell('a'), cell('b')]]),
  tableWithoutHeader: table(grid, { headerRows: undefined }),
  tableWithBreaks: table([[cell('a\nb'), cell('|x|')]]),
}

/** Things the editor could do that are not saved: put right before the save, never refused by it. */
const tidied: Record<string, Block[]> = {
  columnWidths: [table(grid, { columnWidths: [200, null] })],
  headerColumn: [table(grid, { headerCols: 1 })],
  mergedCells: [table([[cell('併', { colspan: 2, rowspan: 2 })], []], { columnWidths: [null, null] })],
  colours: [block('paragraph', [t('紅')], { textColor: 'red', textAlignment: 'center' })],
  headingUnderAnItem: [item('a', [block('heading', [t('h')], { level: 2 }), p(t('after'))])],
  tableUnderAnItem: [item('a', [table(grid)])],
  blocksUnderAParagraph: [block('paragraph', [t('a')], {}, [p(t('b'))])],
  eightLevels: [[...'7654321'].reduce((under, words) => item(words, [under]), item('8'))],
}

describe('what the editor can make is read back from its Markdown as it was', () => {
  for (const [name, b] of Object.entries(kept)) {
    test(name, () => {
      const { stored, again } = readBack([b])
      expect(again).toEqual(stored)
    })
  }
  for (const [name, blocks] of Object.entries(tidied)) {
    test(`${name} is put right before the save`, () => {
      const { stored, again } = readBack(blocks)
      expect(again).toEqual(stored)
    })
  }
  test('putting it right keeps every word', () => {
    const words = (v: unknown) => [...JSON.stringify(v).matchAll(/"text":"([^"]*)"/g)].map((m) => m[1])
    for (const blocks of Object.values(tidied)) expect(words(saved(blocks))).toEqual(words(blocks))
  })
})
