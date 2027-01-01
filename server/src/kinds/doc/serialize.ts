/**
 * Markdown from doc blocks (decisions 15-1 and 47), the same on the server and in the browser's Markdown
 * editor. It is ours and not BlockNote's exporter, which leaves out what its own parser needs to read the
 * words back: where an address ends, a backslash before a sign, a sign beside an emphasis.
 */
import { inlineMarkdown } from './inline'
import type { DocBlock, ListItem } from './shape'
import { embedUrl, escapeAlt, imageMarkdown, LIST_TYPES, parseFileUrl, webImageMarkdown } from './syntax'

export type AnyBlock = DocBlock | ListItem['children'][number]

/** A block and its own Markdown, which are stored together. */
export type Rendered = { readonly block: DocBlock; readonly md: string }

const isItem = (b: AnyBlock): b is ListItem => LIST_TYPES.has(b.type)

/**
 * The widest a column is padded to line it up. Alignment is only cosmetic, so one very long cell must not
 * pad every other row to its length: that turns a 100 KB block into megabytes of Markdown. A longer cell
 * still prints in full, it just stops widening the rest of its column.
 */
const MAX_TABLE_WIDTH = 200

const embedMarkdown = (block: Extract<DocBlock, { type: 'embed' }>, title: string) =>
  `![${escapeAlt(title)}](${embedUrl(block.props)})`

/**
 * The title of a node this reader can see, or null when it has none: hidden, deleted or never there,
 * without saying which.
 */
export type TitleOf = (nodeId: string, part: string) => string | null

/** A block's stored Markdown as one reader sees it: an embed gets its node's title now, if they may know it. */
export const readerMarkdown = (block: DocBlock, md: string, titleOf: TitleOf) =>
  block.type === 'embed' ? embedMarkdown(block, titleOf(block.props.target, block.props.view) ?? '') : md

const indent = (s: string, width: number) =>
  s
    .split('\n')
    .map((line) => (line ? ' '.repeat(width) + line : line))
    .join('\n')

/** A block's own Markdown, without its children. A marker alone keeps a space, or it would read back as that text. */
function ownMarkdown(block: AnyBlock): string {
  switch (block.type) {
    case 'embed':
      return embedMarkdown(block, '')
    case 'image':
      return parseFileUrl(block.props.url) ? imageMarkdown(block.props) : webImageMarkdown(block.props)
    case 'divider':
      return '***'
    case 'codeBlock': {
      const code = block.content.map((t) => t.text).join('')
      const marks = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map(([run]) => run.length + 1)))
      return [marks + block.props.language, ...(code ? [code] : []), marks].join('\n')
    }
    case 'table':
      return tableMarkdown(block.content)
    case 'heading': {
      // One without words has no form that reads back: it shows nothing, like an empty paragraph.
      const words = inlineMarkdown(block.content, 'line')
        .trim()
        .replace(/(^|[ \t])(?=#+[ \t]*$)/, '$1\\')
      return words && `${'#'.repeat(block.props.level)} ${words}`
    }
    case 'quote':
      return inlineMarkdown(block.content, 'lines').replace(/^/gm, '> ').trimEnd()
    case 'paragraph':
      return inlineMarkdown(block.content, 'lines').trim()
    default: {
      const marker = block.type === 'numberedListItem' ? '1.' : '*'
      const box = block.type === 'checkListItem' ? (block.props.checked ? ' [x]' : ' [ ]') : ''
      return `${marker}${box} ${inlineMarkdown(block.content, 'line').trim()}`
    }
  }
}

function tableMarkdown({ rows, headerRows }: Extract<DocBlock, { type: 'table' }>['content']): string {
  const cells = rows.map((r) => r.cells.map((c) => inlineMarkdown(c.content, 'cell').trim()))
  const widths = Array.from({ length: Math.max(...cells.map((r) => r.length)) }, (_, i) =>
    Math.min(MAX_TABLE_WIDTH, Math.max(10, ...cells.map((r) => r[i]?.length ?? 0))),
  )
  const line = (row: readonly string[]) => `|${widths.map((w, i) => ` ${(row[i] ?? '').padEnd(w)} `).join('|')}|`
  const [head, body] = headerRows ? [cells[0] ?? [], cells.slice(1)] : [[], cells]
  return [line(head), line(widths.map((w) => '-'.repeat(w))), ...body.map(line)].join('\n')
}

/** The Markdown stored with a block: the block alone with its children, numbered as if nothing came before it. */
export function blockMarkdown(block: AnyBlock): string {
  const number = numberOf(block, null)
  let self = ownMarkdown(block)
  if (block.type === 'numberedListItem') self = renumbered(self, number)
  if (!isItem(block)) return self
  // Children that show nothing must not show in how the others are spaced either: read back, they are gone.
  const own = new Map(block.children.map((c) => [c, blockMarkdown(c)]))
  const shown = block.children.filter((c) => own.get(c))
  const [first] = shown
  if (!first) return self
  const children = renderSiblings(shown, (c) => own.get(c) ?? '').markdown
  const width = block.type === 'numberedListItem' ? `${number}. `.length : 2
  const gap = shown.every(isItem) ? '\n' : '\n\n'
  // An empty item would take the words of what is under it as its own; ainaShape takes the break out again.
  if (!isItem(first) && /^(?:\*|\d+\.)(?: \[[ x]\])? $/.test(self)) self += '<br>'
  return `${self}${gap}${indent(children, width)}`
}

/**
 * The number a numbered item shows: one past the item before it, or its own `start` at the head of a
 * list. The editor counts the same way, and Markdown has no other: "1." then "5." is one list of two.
 */
export const numberOf = (block: AnyBlock, prev: { type: string; number: number } | null) => {
  if (block.type !== 'numberedListItem') return 0
  return prev?.type === 'numberedListItem' ? prev.number + 1 : (block.props.start ?? 1)
}

/**
 * A numbered item's Markdown with another number on it. What is inside the item is indented by the
 * width of the number, so it moves when the width changes.
 */
export function renumbered(md: string, number: number): string {
  const was = /^\d+/.exec(md)?.[0] ?? ''
  const now = String(number)
  const [first = '', ...rest] = md.split('\n')
  const by = now.length - was.length
  const moved = rest.map((line) => (!line || by === 0 ? line : by > 0 ? ' '.repeat(by) + line : line.slice(-by)))
  return [now + first.slice(was.length), ...moved].join('\n')
}

/** Items of the same list kind sit one line apart unless one has a break inside; anything else is a paragraph break. */
function separator(prev: AnyBlock, next: AnyBlock, markdown: readonly string[]): string {
  const tight =
    isItem(prev) && isItem(next) && (prev.type === 'numberedListItem') === (next.type === 'numberedListItem')
  return tight && !markdown.some((md) => md.includes('\n\n')) ? '\n' : '\n\n'
}

export type Span = { readonly id: string; readonly start: number; readonly end: number }

/**
 * Siblings joined into one Markdown text, with where each one sits in it. `markdownOf` gives a block's
 * own Markdown under any number, so a long document is assembled without BlockNote.
 */
export function renderSiblings<B extends AnyBlock>(blocks: readonly B[], markdownOf: (block: B) => string) {
  let markdown = ''
  const spans: Span[] = []
  let prev: { block: AnyBlock; rendered: string } | null = null
  let prevNumber: { type: string; number: number } | null = null
  for (const block of blocks) {
    const number = numberOf(block, prevNumber)
    prevNumber = { type: block.type, number }
    const own = markdownOf(block)
    const rendered = block.type === 'numberedListItem' ? renumbered(own, number) : own
    if (!rendered) {
      spans.push({ id: block.id, start: markdown.length, end: markdown.length })
      continue
    }
    if (prev) markdown += separator(prev.block, block, [prev.rendered, rendered])
    spans.push({ id: block.id, start: markdown.length, end: markdown.length + rendered.length })
    markdown += rendered
    prev = { block, rendered }
  }
  return { markdown, spans }
}

/** A whole document as one reader sees it. `md` is each block's stored Markdown, rendered by `blockMarkdown`. */
export function documentMarkdown(blocks: readonly Rendered[], titleOf: TitleOf): { markdown: string; spans: Span[] } {
  const md = new Map(blocks.map((b) => [b.block, readerMarkdown(b.block, b.md, titleOf)]))
  const { markdown, spans } = renderSiblings(
    blocks.map((b) => b.block),
    (b) => md.get(b) ?? '',
  )
  return { markdown: markdown ? `${markdown}\n` : '', spans }
}
