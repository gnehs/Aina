/** What styles.ts and own-parts.ts share to read an app's source and to say what they found in it. */
import { type ParserPlugin, parse } from '@babel/parser'
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'

export type Source = { readonly path: string; readonly content: string }
export type Place = { readonly path: string; readonly line: number; readonly column: number }
export type Node = { readonly type: string; readonly [key: string]: unknown }

export const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && 'type' in v
export const childrenOf = (node: Node): Node[] =>
  Object.entries(node).flatMap(([key, value]) =>
    key.endsWith('Comments') ? [] : (Array.isArray(value) ? value : [value]).filter(isNode),
  )
export const nameOf = (node: unknown): string | null =>
  !isNode(node) ? null : node.type === 'Identifier' || node.type === 'JSXIdentifier' ? (node.name as string) : null

/** What a string, a template or strings added together spell, with `0` where a value goes. null: none of these. */
export function spelled(node: Node): { text: string; parts: Node[] } | null {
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
export const textOf = (node: unknown) => (isNode(node) ? (spelled(node)?.text ?? null) : null)

function pluginsFor(path: string): ParserPlugin[] {
  if (/\.tsx$/i.test(path)) return ['typescript', 'jsx', 'decorators']
  if (/\.ts$/i.test(path)) return ['typescript', 'decorators']
  return ['jsx', 'decorators']
}
/** The syntax tree of a script, as far as it can be read. */
export const treeOf = ({ path, content }: Source): Node =>
  parse(content, { sourceType: 'module', errorRecovery: true, plugins: pluginsFor(path) }).program as unknown as Node

export const placeOf = (path: string, node: Node): Place => {
  const { line, column } = (node.loc as { start: { line: number; column: number } }).start
  return { path, line, column: column + 1 }
}

/** Places named after the first one of a kind. */
const named = 5

/** One notice for each kind, at the first place it is found, naming a few of the others. */
export function noticesFor<Kind extends string>(
  sources: readonly Source[],
  read: (source: Source, found: (kind: Kind, at: Place) => void) => void,
  message: (kind: Kind) => string,
): BuildIssue[] {
  const all = new Map<Kind, Place[]>()
  const found = (kind: Kind, at: Place) => {
    const list = all.get(kind)
    if (list) list.push(at)
    else all.set(kind, [at])
  }
  for (const source of sources.toSorted((a, b) => (a.path < b.path ? -1 : 1))) {
    try {
      read(source, found)
    } catch {
      // What this cannot read only goes unmentioned. Whether it can be built is found out by building it.
    }
  }
  return [...all].flatMap(([kind, places]) => {
    const [first, ...others] = places
    if (!first) return []
    const elsewhere = others.slice(0, named).map((p) => `${p.path}:${p.line}`)
    const also = others.length ? text.apps.build.alsoAt(others.length, elsewhere) : ''
    const line = sources.find((s) => s.path === first.path)?.content.split('\n')[first.line - 1]
    return [
      {
        file: first.path,
        line: first.line,
        column: first.column,
        message: `${message(kind)}${also}`,
        source: line?.trim().slice(0, 200) ?? null,
      },
    ]
  })
}
