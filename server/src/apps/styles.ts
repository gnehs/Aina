import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'
import {
  childrenOf,
  type Node,
  nameOf,
  noticesFor,
  type Place,
  placeOf,
  type Source,
  spelled,
  textOf,
  treeOf,
} from './syntax'

/**
 * Styles the app's own code writes in a way its page stops: `style-src` there names no inline style
 * (adapters/app-policy.ts), and nothing says so when it happens. Read from the syntax tree, so what a comment
 * or a sentence says about `style=` is not taken for one. Measured in Chromium: `el.style.x`, `el.style =`,
 * `cssText` and `adoptedStyleSheets` work, and are not looked for.
 */
type Kind = keyof typeof text.apps.build.styles

/** A tag, in text that is HTML: its attributes are stepped over whole, so a quoted value cannot pose as one. */
const styledTag =
  /<[a-z][\w:-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*?\s+style\s*=\s*["'\w#-][^<]*>/i
const styleElement = /<style\b[^<>]*>[\s\S]*?<\/style/i

/** `setAttribute('style', …)` and `createElement('style')`. */
function calls(node: Node): Kind | null {
  const callee = node.callee as Node
  const method = callee.type === 'MemberExpression' ? nameOf(callee.property) : nameOf(callee)
  const args = node.arguments as Node[]
  const says = (at: number) => textOf(args[at])?.toLowerCase() === 'style'
  if ((method === 'setAttribute' && says(0)) || (method === 'setAttributeNS' && says(1))) return 'attribute'
  if ((method === 'createElement' && says(0)) || (method === 'createElementNS' && says(1))) return 'element'
  return null
}

/** React puts what is written between tags, and most attributes, on the page as text and never as HTML. */
const shownAsText = (node: Node, parent: Node | null) =>
  (node.type === 'JSXExpressionContainer' && (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment')) ||
  (node.type === 'JSXAttribute' && nameOf(node.name) !== 'srcDoc')

function inFile(source: Source, say: (kind: Kind, at: Place) => void): void {
  if (!/style/i.test(source.content)) return
  const found = (kind: Kind, node: Node) => say(kind, placeOf(source.path, node))
  // Kept in a list and not the call stack: a long chain of `+` is deeper than that.
  const rest: { node: Node; parent: Node | null; asText: boolean }[] = [
    { node: treeOf(source), parent: null, asText: false },
  ]
  for (let next = rest.pop(); next; next = rest.pop()) {
    const { node, parent } = next
    const asText = next.asText || shownAsText(node, parent)
    if (node.type === 'JSXOpeningElement' && nameOf(node.name) === 'style') found('element', node)
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
      const kind = calls(node)
      if (kind) found(kind, node)
    }
    const said = spelled(node)
    if (said && !asText) {
      if (styledTag.test(said.text)) found('html', node)
      if (styleElement.test(said.text)) found('element', node)
    }
    // Under a string only what was put into it is left to look at.
    const below = said ? said.parts : childrenOf(node)
    // An element or a call inside `{…}` is code again, whatever it is inside.
    const still = asText && node.type !== 'CallExpression' && node.type !== 'JSXElement'
    for (let i = below.length - 1; i >= 0; i--) rest.push({ node: below[i] as Node, parent: node, asText: still })
  }
}

export const inlineStyles = (sources: readonly Source[]): BuildIssue[] =>
  noticesFor(sources, inFile, (kind) => text.apps.build.styles[kind])
