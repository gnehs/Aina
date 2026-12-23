import { createExtension } from '@blocknote/core'
import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { DocEditor } from './schema'

/** How one block is drawn: in which part of a vein it is, and how much room a note under it needs. */
export type Vein = {
  readonly fresh: boolean
  readonly first: boolean
  readonly last: boolean
  readonly room: number
}
type Veins = ReadonlyMap<string, Vein>

const key = new PluginKey<DecorationSet>('aina-veins')

function drawn(doc: Node, veins: Veins): DecorationSet {
  if (!veins.size) return DecorationSet.empty
  const marks: Decoration[] = []
  // The doc holds one group, and that one the blocks.
  doc.firstChild?.forEach((block, offset) => {
    const vein = veins.get(String(block.attrs.id))
    if (!vein) return
    const from = offset + 1
    const attrs: Record<string, string> = { 'data-vein': vein.fresh ? 'new' : '' }
    const type = String(block.firstChild?.type.name)
    if (vein.first) attrs['data-vein-first'] = type
    if (vein.last) attrs['data-vein-last'] = type
    if (vein.room) attrs.style = `margin-block-end: ${vein.room}px`
    marks.push(Decoration.node(from, from + block.nodeSize, attrs))
  })
  return DecorationSet.create(doc, marks)
}

/** Lives beside the document: nothing here is ever saved, copied or undone. */
export const veins = createExtension({
  key: 'aina-veins',
  prosemirrorPlugins: [
    new Plugin<DecorationSet>({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const next: Veins | undefined = tr.getMeta(key)
          return next ? drawn(tr.doc, next) : set.map(tr.mapping, tr.doc)
        },
      },
      props: { decorations: (state) => key.getState(state) },
    }),
  ],
})

/** Not while an input method composes: changing anything near the words would end them. */
export function drawVeins(editor: DocEditor, next: Veins): boolean {
  const view = editor.prosemirrorView
  if (!view || view.composing) return false
  view.dispatch(view.state.tr.setMeta(key, next))
  return true
}
