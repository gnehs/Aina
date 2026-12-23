/** The Markdown editor's parser and serializer: the server's own code, with BlockNote on this page to parse. */
import { BlockNoteEditor } from '@blocknote/core'
import { ainaShape } from '../../../../../server/src/kinds/doc/parsing'
import { blockMarkdown } from '../../../../../server/src/kinds/doc/serialize'
import { nodeById } from '../../../state/workspace'
import type { Codec } from './source'

export function browserCodec(): Codec {
  // Every link is read, so that an unsafe one is seen and kept as words instead of being dropped.
  const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })
  // A block is exported once however often the text around it changes.
  const made = new WeakMap<object, string>()
  return {
    markdownOf(block) {
      let md = made.get(block)
      if (md === undefined) {
        md = blockMarkdown(block as Parameters<typeof blockMarkdown>[0])
        made.set(block, md)
      }
      return md
    },
    // Read by the parser's DOMParser, which runs nothing and loads nothing.
    parse: (markdown) => JSON.parse(JSON.stringify(ainaShape(editor.tryParseMarkdownToBlocks(markdown)))),
    titleOf: (nodeId) => nodeById(nodeId)?.title ?? null,
  }
}
