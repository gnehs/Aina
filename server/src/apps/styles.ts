import { type ParserPlugin, parse } from '@babel/parser'
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'

/**
 * Styles the app's own code writes in a way its page stops: `style-src` there names no inline style
 * (adapters/app-policy.ts), and nothing says so when it happens. Read from the syntax tree, so what a comment
 * or a sentence says about `style=` is not taken for one. Measured in Chromium: `el.style.x`, `el.style =`,
 * `cssText` and `adoptedStyleSheets` work, and are not looked for.
 */
export type StyleSource = { readonly path: string; readonly content: string }

type Kind = keyof typeof text.apps.build.styles
type Found = { readonly path: string; readonly line: number; readonly column: number }

/** A tag, in text that is HTML: its attributes are stepped over whole, so a quoted value cannot pose as one. */
const styledTag =
  /<[a-z][\w:-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*?\s+style\s*=\s*["'\w#-][^<]*>/i
const styleElement = /<style\b[^<>]*>[\s\S]*?<\/style/i

type Node = { readonly type: string; readonly [key: string]: unknown }
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && 'type' in v
const childrenOf = (node: Node): Node[] =>
  Object.entries(node).flatMap(([key, value]) =>
    key.endsWith('Comments') ? [] : (Array.isArray(value) ? value : [value]).filter(isNode),
  )

/** What a string, a template or strings added together spell, with `0` where a value goes. null: none of these. */
function spelled(node: Node): { text: string; parts: Node[] } | null {
  if (node.type === 'StringLiteral') return { text: node.value as string, parts: [] }
  if (node.type === 'TemplateLiteral') {
    const quasis = node.quasis as { value: { cooked: string | null; raw: string } }[]
    return { text: quasis.map((q) => q.value.cooked ?? q.value.raw).join('0'), parts: node.expressions as Node[] }
  }
  if (node.type !== 'BinaryExpression' || node.operator !== '+') return null
  let out = ''
  let written = false
  const parts: Node[] = []
  const rest = [node]
  for (let next = rest.pop(); next; next = rest.pop()) {
    if (next.type === 'BinaryExpression' && next.operator === '+') {
      rest.push(next.right as Node, next.left as Node)
      continue
    }
    const piece = spelled(next)
    written ||= piece !== null
    out += piece?.text ?? '0'
    parts.push(...(piece ? piece.parts : [next]))
  }
  return written ? { text: out, parts } : null
}

const textOf = (node: unknown) => (isNode(node) ? (spelled(node)?.text ?? null) : null)
const nameOf = (node: unknown): string | null =>
  !isNode(node) ? null : node.type === 'Identifier' || node.type === 'JSXIdentifier' ? (node.name as string) : null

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

function pluginsFor(path: string): ParserPlugin[] {
  if (/\.tsx$/i.test(path)) return ['typescript', 'jsx', 'decorators']
  if (/\.ts$/i.test(path)) return ['typescript', 'decorators']
  return ['jsx', 'decorators']
}

function inFile({ path, content }: StyleSource, say: (kind: Kind, at: Found) => void): void {
  const tree = parse(content, { sourceType: 'module', errorRecovery: true, plugins: pluginsFor(path) })
  const found = (kind: Kind, node: Node) => {
    const { line, column } = (node.loc as { start: { line: number; column: number } }).start
    say(kind, { path, line, column: column + 1 })
  }
  // Kept in a list and not the call stack: a long chain of `+` is deeper than that.
  const rest: { node: Node; parent: Node | null; asText: boolean }[] = [
    { node: tree.program as unknown as Node, parent: null, asText: false },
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

/** Places named after the first one of a kind. */
const named = 5

/** One notice for each way of writing, at the first place it is written, naming a few of the others. */
export function inlineStyles(sources: readonly StyleSource[]): BuildIssue[] {
  const found = new Map<Kind, Found[]>()
  const say = (kind: Kind, at: Found) => {
    const list = found.get(kind)
    if (list) list.push(at)
    else found.set(kind, [at])
  }
  for (const source of sources.toSorted((a, b) => (a.path < b.path ? -1 : 1))) {
    if (!/style/i.test(source.content)) continue
    try {
      inFile(source, say)
    } catch {
      // It was built, so it is not broken: what this cannot read only goes unmentioned.
    }
  }
  return [...found].flatMap(([kind, places]) => {
    const [first, ...others] = places
    if (!first) return []
    const t = text.apps.build
    const elsewhere = others.slice(0, named).map((p) => `${p.path}:${p.line}`)
    const also = others.length ? t.alsoAt(others.length, elsewhere) : ''
    const source = sources.find((s) => s.path === first.path)?.content.split('\n')[first.line - 1]
    return [
      {
        file: first.path,
        line: first.line,
        column: first.column,
        message: `${t.styles[kind]}${also}`,
        source: source?.trim().slice(0, 200) ?? null,
      },
    ]
  })
}
