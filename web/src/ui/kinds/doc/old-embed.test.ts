/** A doc may still hold the line that showed a sheet. It names a node that is not there, and stays as it is. */
import { expect, test } from 'bun:test'
import { parseBlock } from '../../../../../server/src/kinds/doc/blocks'
import type { Block } from './blocks'
import { blocksOf, edited, fromBlocks, textOf } from './source'
import { codec } from './testing'

test('words typed beside it leave it the very same block, and the server still takes it', () => {
  const old: Block = { id: 'old', type: 'embed', props: { kind: 'sheet', target: 'nd_gone', view: '' }, children: [] }
  const words: Block = {
    id: 'words',
    type: 'paragraph',
    props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
    content: [{ type: 'text', text: '預算', styles: {} }],
    children: [],
  }
  const source = fromBlocks([old, words], codec)
  expect(textOf(source)).toStartWith('![](aina://sheet/nd_gone)')
  const now = blocksOf(edited(source, textOf(source).replace('預算', '預算表'), codec))
  expect(now[0]).toBe(old)
  expect(parseBlock(JSON.stringify(now[0])).ok).toBe(true)
})
