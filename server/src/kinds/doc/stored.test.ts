import { expect, test } from 'bun:test'
import { blockMarkdown } from './serialize'
import { storedBlock } from './stored'

const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const paragraph = (id: string, text: string) =>
  JSON.stringify({ id, type: 'paragraph', props, content: [{ type: 'text', text, styles: {} }], children: [] })

test('a stored block is its text, its Markdown and every id in it', () => {
  const item = (id: string, children: unknown[]) => ({
    ...{ id, type: 'bulletListItem', props, content: [{ type: 'text', text: id, styles: { bold: true } }], children },
  })
  const stored = storedBlock(JSON.stringify(item('a', [item('b', [item('c', [])])])))
  expect(stored?.ids).toEqual(['a', 'b', 'c'])
  expect(stored?.md).toBe('* **a**\n  * **b**\n    * **c**')
})

test('another text under the same id is another block, however often the first was read', () => {
  for (const words of ['嵐山', '清水寺', '嵐山']) expect(storedBlock(paragraph('a', words))?.md).toBe(words)
})

test('what does not hold up is refused each time', () => {
  for (let i = 0; i < 2; i++) {
    expect(storedBlock('{')).toBeNull()
    expect(storedBlock(paragraph('not an id', '嵐山'))).toBeNull()
  }
})

test('no reader can change what the next one gets', () => {
  const block = storedBlock(paragraph('a', '鴨川'))?.block
  if (block?.type !== 'paragraph') throw new Error('no paragraph')
  expect(() => block.content.push({ type: 'text', text: '！', styles: {} })).toThrow()
  expect(storedBlock(paragraph('a', '鴨川'))?.md).toBe('鴨川')
})

test('reading more than is kept still gives each block as it is', () => {
  const long = '字'.repeat(50_000)
  const text = (i: number) => paragraph(`b${i}`, `${i} ${long}`)
  for (let round = 0; round < 2; round++)
    for (let i = 0; i < 100; i++) {
      const stored = storedBlock(text(i))
      expect(stored?.ids).toEqual([`b${i}`])
      if (stored) expect(stored.md).toBe(blockMarkdown(stored.block))
    }
})
