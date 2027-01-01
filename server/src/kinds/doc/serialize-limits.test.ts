/**
 * A block whose JSON stays inside the limit must not serialize to far more Markdown than that, and must not
 * take time that grows with the square of its size. Both are denial-of-service paths a writer could hit:
 * the Markdown is stored and cached, and serialization runs on every write in the main process.
 */
import { describe, expect, test } from 'bun:test'
import { checkBlock, type DocBlock } from './blocks'
import { blockMarkdown } from './serialize'

const cell = (text: string) => ({
  type: 'tableCell' as const,
  content: [{ type: 'text' as const, text, styles: {} }],
  props: {
    colspan: 1 as const,
    rowspan: 1 as const,
    textColor: 'default' as const,
    backgroundColor: 'default' as const,
    textAlignment: 'left' as const,
  },
})

const tableBlock = (rows: string[]): DocBlock =>
  ({
    id: 'tbl0',
    type: 'table',
    props: { textColor: 'default' },
    content: { type: 'tableContent', columnWidths: [null], rows: rows.map((r) => ({ cells: [cell(r)] })) },
    children: [],
  }) as DocBlock

const linkParagraph = (label: string): DocBlock =>
  ({
    id: 'par0',
    type: 'paragraph',
    props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
    content: [{ type: 'link', href: 'https://a.b', content: [{ type: 'text', text: label, styles: {} }] }],
    children: [],
  }) as DocBlock

describe('table serialization is not amplified by one wide cell', () => {
  test('a long cell prints once, not padded across every row', () => {
    const wide = 'x'.repeat(30_000)
    const block = tableBlock([wide, ...Array.from({ length: 300 }, (_, i) => `r${i}`)])
    expect(checkBlock(block).ok).toBe(true) // within MAX_BLOCK_JSON (~88 KB of JSON)
    const md = blockMarkdown(block)
    // Before the cap this was ~9 MB (300 rows each padded to 30k).
    expect(md.length).toBeLessThan(200_000)
    expect(md).toContain(wide)
  })

  test('a normal table still lines its columns up', () => {
    const lines = blockMarkdown(tableBlock(['a', 'bb'])).split('\n')
    const width = lines[0]?.length ?? 0
    expect(width).toBeGreaterThan(0)
    for (const line of lines) expect(line.length).toBe(width)
  })
})

describe('a link label full of newlines does not stall serialization', () => {
  test('tens of thousands of trailing newlines serialize in linear time', () => {
    const block = linkParagraph(`${'\n'.repeat(45_000)}a`)
    expect(checkBlock(block).ok).toBe(true) // within MAX_BLOCK_JSON (~90 KB of JSON)
    const start = performance.now()
    const md = blockMarkdown(block)
    const ms = performance.now() - start
    expect(md).toContain('https://a.b')
    // The quadratic `/\n*$/` scan took ~0.7 s for this size; the linear walk is sub-millisecond.
    expect(ms).toBeLessThan(250)
  })
})
