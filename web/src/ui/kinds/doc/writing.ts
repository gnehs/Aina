import { createExtension } from '@blocknote/core'
import type { ResolvedPos } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/** Where the top-level block around `at` starts. The doc holds one group, and that one the blocks. */
const topAt = (at: ResolvedPos) => (at.depth > 1 ? at.before(2) : at.pos)

/**
 * Marks the blocks the cursor and the other end of the selection are in, for doc.css to draw wherever they are.
 * The browser first draws a new block it may leave out with its next frame, and what is typed before that,
 * right after Enter, is lost.
 */
export const writing = createExtension({
  key: 'aina-writing',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('aina-writing'),
      props: {
        decorations: ({ doc, selection }) => {
          const marks = [...new Set([topAt(selection.$anchor), topAt(selection.$head)])].flatMap((at) => {
            const block = doc.nodeAt(at)
            return block ? [Decoration.node(at, at + block.nodeSize, { 'data-writing': '' })] : []
          })
          return DecorationSet.create(doc, marks)
        },
      },
    }),
  ],
})
