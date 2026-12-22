/** For tests: what the real editor makes of a block, without a screen. */
import { BlockNoteEditor, blockToNode, nodeToBlock } from '@blocknote/core'
import type { Block } from './blocks'

const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })

/** The block as the editor gives it back once it has been opened. */
export function opened(b: Block): unknown {
  const node = blockToNode(b as Parameters<typeof blockToNode>[0], editor.pmSchema)
  return nodeToBlock(node, node)
}
