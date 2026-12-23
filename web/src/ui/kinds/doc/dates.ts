import { createExtension } from '@blocknote/core'
import { Plugin } from '@tiptap/pm/state'
import { MAX_START } from '../../../../../server/src/kinds/doc/syntax'

/**
 * `20261224. ` at the start of a line stays those words. BlockNote makes a list that starts at that number
 * of it, which no doc may hold (blocks.ts, `dated`). Put back as it is typed, the cursor stays in its line.
 */
export const dates = createExtension({
  key: 'aina-dates',
  prosemirrorPlugins: [
    new Plugin({
      appendTransaction(transactions, _, { doc, schema, tr }) {
        const { numberedListItem, paragraph } = schema.nodes
        if (!numberedListItem || !paragraph || !transactions.some((t) => t.docChanged)) return null
        doc.descendants((node, pos) => {
          const start = Number(node.attrs.start)
          if (node.type !== numberedListItem || !(start > MAX_START)) return
          const at = tr.mapping.map(pos)
          tr.setNodeMarkup(at, paragraph).insertText(`${start}. `, at + 1)
        })
        return tr.docChanged ? tr : null
      },
    }),
  ],
})
