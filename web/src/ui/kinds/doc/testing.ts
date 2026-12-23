/** For tests: what the real editor makes of a block, without a screen, and the server's parser for the page's. */
import { BlockNoteEditor, blockToNode, nodeToBlock } from '@blocknote/core'
import { blockMarkdown, readLoosely } from '../../../../../server/src/kinds/doc/markdown'
import type { Block } from './blocks'
import type { Codec } from './source'

export const codec: Codec = {
  markdownOf: (b) => blockMarkdown(b as Parameters<typeof blockMarkdown>[0]),
  parse: (md) => readLoosely(md, 'markdown'),
  titleOf: () => null,
}

const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })

/** The block as the editor gives it back once it has been opened. */
export function opened(b: Block): unknown {
  const node = blockToNode(b as Parameters<typeof blockToNode>[0], editor.pmSchema)
  return nodeToBlock(node, node)
}
