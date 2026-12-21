import { createExtension } from '@blocknote/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Placeholders without a `<style>` element. BlockNote's own placeholder extension writes its rules into
 * an inline `<style>`, which the page's CSP (`style-src 'self'`, no nonce) blocks. This one marks the
 * empty block the same way and puts the rules in a constructed style sheet, which CSP does not govern.
 */
const key = new PluginKey('aina-placeholder')

/** Rules for each block type's placeholder text, and the one shown in any empty, focused block. */
function sheetFor(placeholders: Readonly<Record<string, string>>, fallback: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet()
  const at = (extra: string) =>
    `.doc-editor .bn-block-content${extra}:has(.ProseMirror-trailingBreak:only-child)::after`
  sheet.insertRule(`${at('[data-is-empty-and-focused]')} { content: ${JSON.stringify(fallback)}; }`)
  sheet.insertRule(`${at('[data-is-only-empty-block]')} { content: ${JSON.stringify(fallback)}; }`)
  for (const [type, label] of Object.entries(placeholders)) {
    sheet.insertRule(
      `${at(`[data-content-type="${type}"][data-is-empty-and-focused]`)} { content: ${JSON.stringify(label)}; }`,
    )
  }
  return sheet
}

let installed: CSSStyleSheet | null = null

export function placeholders(byType: Readonly<Record<string, string>>, fallback: string) {
  if (!installed) {
    installed = sheetFor(byType, fallback)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, installed]
  }
  return createExtension({
    key: 'aina-placeholder',
    prosemirrorPlugins: [
      new Plugin({
        key,
        props: {
          decorations: (state) => {
            const { doc, selection } = state
            if (!selection.empty || selection.$from.parent.type.spec.code) return null
            const marks: Decoration[] = []
            if (doc.content.size === 6) marks.push(Decoration.node(2, 4, { 'data-is-only-empty-block': 'true' }))
            const anchor = selection.$anchor
            if (anchor.parent.content.size === 0) {
              const at = anchor.before()
              marks.push(Decoration.node(at, at + anchor.parent.nodeSize, { 'data-is-empty-and-focused': 'true' }))
            }
            return DecorationSet.create(doc, marks)
          },
        },
      }),
    ],
  })
}
