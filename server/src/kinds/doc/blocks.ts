/** Checking a doc block against its shape (shape.ts), and what a refusal is told as. */
import type { z } from '../../core/schema'
import { text } from '../../core/text'
import { type DocBlock, DocBlockSchema, type Inline, type ListChild, type ListItem, MAX_BLOCK_JSON } from './shape'
import { LIST_TYPES } from './syntax'

export * from './shape'
export * from './syntax'
export const isListItem = (b: { type: string }): b is ListItem => LIST_TYPES.has(b.type)

/** Every id in the block and its children, which must not repeat. */
export function idsOf(block: DocBlock | ListChild, out: string[] = []): string[] {
  out.push(block.id)
  if ('children' in block) for (const c of block.children) idsOf(c as DocBlock | ListChild, out)
  return out
}

export type BlockIssue = { readonly path: string; readonly message: string }

/**
 * A block from its stored or sent JSON text, or the reasons it is refused. The JSON that is stored is
 * the parsed value re-serialized, so key order is the schema's and equal blocks are equal strings.
 */
export function parseBlock(
  json: string,
): { ok: true; block: DocBlock; json: string } | { ok: false; issues: BlockIssue[] } {
  if (json.length > MAX_BLOCK_JSON)
    return { ok: false, issues: [{ path: '', message: text.doc.issues.blockTooBig(MAX_BLOCK_JSON) }] }
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return { ok: false, issues: [{ path: '', message: text.doc.issues.notJson }] }
  }
  return checkBlock(raw)
}

export function checkBlock(
  raw: unknown,
): { ok: true; block: DocBlock; json: string } | { ok: false; issues: BlockIssue[] } {
  const r = DocBlockSchema.safeParse(raw)
  if (!r.success) return { ok: false, issues: blockIssues(r.error.issues) }
  const all = idsOf(r.data)
  if (new Set(all).size !== all.length)
    return { ok: false, issues: [{ path: 'id', message: text.doc.issues.duplicateId }] }
  const json = JSON.stringify(r.data)
  if (json.length > MAX_BLOCK_JSON)
    return { ok: false, issues: [{ path: '', message: text.doc.issues.blockTooBig(MAX_BLOCK_JSON) }] }
  return { ok: true, block: r.data, json }
}

/** What to tell the sender. An unknown `type` is said of the block, not of its `type` field. */
const blockIssues = (issues: readonly z.core.$ZodIssue[]): BlockIssue[] =>
  issues.slice(0, 20).map((i) => {
    const unknown = i.code === 'invalid_union'
    const path = unknown ? i.path.slice(0, -1) : i.path
    return { path: path.map(String).join('.'), message: unknown ? text.doc.issues.unknownType : describeIssue(i) }
  })

function describeIssue(i: z.core.$ZodIssue): string {
  const said = (text.doc.issues as Record<string, unknown>)[i.message]
  if (typeof said === 'string') return said
  switch (i.code) {
    case 'invalid_value':
      return text.doc.issues.notMarkdown(text.joins.list(i.values.map(String)))
    case 'unrecognized_keys':
      return text.doc.issues.unknownKeys(text.joins.list(i.keys))
    case 'too_big':
      return text.doc.issues.notAllowedHere
    default:
      return text.doc.issues.badValue
  }
}

/** The words in a block and its children, for search and short previews. */
export function plainTextOf(block: DocBlock | ListChild): string {
  const parts: string[] = []
  const inline = (content: Inline) => {
    for (const c of content) {
      if (c.type === 'text') parts.push(c.text)
      else for (const t of c.content) parts.push(t.text)
    }
  }
  const walk = (b: DocBlock | ListChild) => {
    switch (b.type) {
      case 'table':
        for (const row of b.content.rows) for (const cell of row.cells) inline(cell.content)
        break
      case 'image':
        parts.push(b.props.name, b.props.caption)
        break
      case 'embed':
      case 'divider':
        break
      case 'codeBlock':
        for (const t of b.content) parts.push(t.text)
        break
      default:
        inline(b.content)
    }
    if ('children' in b) for (const c of b.children) walk(c as ListChild)
  }
  walk(block)
  return parts.filter(Boolean).join(' ')
}
