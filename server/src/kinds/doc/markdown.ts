/**
 * Markdown from doc blocks and back, on the server (decision 15-1). Each block's own content goes
 * through BlockNote; list nesting, numbering and the embed line are ours, because BlockNote's own
 * exporter pulls a list item's paragraphs and code out of the list and renumbers what follows.
 *
 * Everything here is synchronous: a write action runs inside one synchronous transaction, and the
 * agent's edits are parsed and placed inside it. BlockNote's core functions are synchronous; only
 * `@blocknote/server-util` wraps them in promises (and loads React to do it), so it is not used.
 */
import { BlockNoteEditor } from '@blocknote/core'
import {
  type BlockIssue,
  checkBlock,
  type DocBlock,
  embedUrl,
  isListItem,
  type ListItem,
  parseEmbedUrl,
} from './blocks'

/**
 * BlockNote's default schema. Aina's is narrower (15-1), but its narrowing is enforced by
 * `checkBlock` on everything parsed here, and BlockNote's spec types do not compile under the
 * server's `exactOptionalPropertyTypes`. Building the narrow schema here would only move refusals
 * from "Markdown cannot hold this" (said to the agent) to a silent drop (BlockNote's habit).
 * Every link is accepted while parsing for the same reason: `isSafeHref` refuses unsafe ones with
 * an explanation, where BlockNote's allowlist drops the link and keeps its text without a word.
 */
const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })
type BnBlock = ReturnType<typeof editor.tryParseMarkdownToBlocks>[number]

/**
 * jsdom ships no types, and @types/jsdom adds the DOM library to every file of the server. This is
 * the one piece of it used: a window whose document BlockNote's parser can reach.
 */
const { JSDOM }: { JSDOM: new () => { window: { document: object } } } = require('jsdom')
const window = new JSDOM().window

/**
 * BlockNote's parser reaches for the global `document`. It is set for the length of one synchronous
 * call and taken away again, so nothing else in the server ever sees a browser-like global: libraries
 * that test `typeof window` keep taking their server paths.
 */
function withDom<T>(fn: () => T): T {
  const g = globalThis as { document?: unknown; window?: unknown }
  const had = { document: g.document, window: g.window }
  g.document = window.document
  g.window = window
  try {
    return fn()
  } finally {
    if (had.document === undefined) delete g.document
    else g.document = had.document
    if (had.window === undefined) delete g.window
    else g.window = had.window
  }
}

function bnMarkdown(block: Exclude<DocBlock | ListItem['children'][number], { type: 'embed' }>): string {
  // Stored tables say "no width" with null, as BlockNote's JSON does; its types only know undefined.
  const own =
    block.type === 'table'
      ? { ...block, content: { ...block.content, columnWidths: block.content.columnWidths.map(() => undefined) } }
      : block
  // A copy: BlockNote fills in default props on the objects it is given (a heading gains
  // `isToggleable: false`), which would then be stored.
  const rendered = withDom(() => editor.blocksToMarkdownLossy([structuredClone({ ...own, children: [] })]))
  return rendered.replace(/\n+$/, '')
}

/** Characters in a node's title that would end the embed line's alt text or start other inline syntax. */
const escapeAlt = (s: string) => s.replace(/\s+/g, ' ').replace(/[\\[\]`<]/g, (c) => `\\${c}`)

const embedMarkdown = (block: Extract<DocBlock, { type: 'embed' }>, title: string) =>
  `![${escapeAlt(title)}](${embedUrl(block.props)})`

/**
 * The title of a node this reader can see, or null when it has none: hidden, deleted or never there,
 * without saying which.
 */
export type TitleOf = (nodeId: string) => string | null

/** A block's stored Markdown as one reader sees it: an embed gets its node's title now, if they may know it. */
export const readerMarkdown = (block: DocBlock, md: string, titleOf: TitleOf) =>
  block.type === 'embed' ? embedMarkdown(block, titleOf(block.props.target) ?? '') : md

function renderSelf(block: DocBlock | ListItem['children'][number]): string {
  if (block.type === 'embed') return embedMarkdown(block, '')
  const self = bnMarkdown(block)
  // BlockNote writes an empty todo as `* [ ]`, which reads back as a bullet whose text is "[ ]".
  return block.type === 'checkListItem' && /^\* \[[ x]\]$/.test(self) ? `${self} ` : self
}

const indent = (s: string, width: number) =>
  s
    .split('\n')
    .map((line) => (line ? ' '.repeat(width) + line : line))
    .join('\n')

type AnyBlock = DocBlock | ListItem['children'][number]

/** One block with its children, numbered `number` when it is a numbered list item. */
export function renderBlock(block: AnyBlock, number: number): string {
  let self = renderSelf(block)
  if (block.type === 'numberedListItem') self = self.replace(/^\d+\. /, `${number}. `)
  if (!isListItem(block) || block.children.length === 0) return self
  const children = renderSiblings(block.children).markdown
  const width = block.type === 'numberedListItem' ? `${number}. `.length : 2
  const gap = block.children.every(isListItem) ? '\n' : '\n\n'
  return `${self}${gap}${indent(children, width)}`
}

/** The number a numbered item shows: its own start, one past the item before it, or 1. */
const numberOf = (block: AnyBlock, prev: { type: string; number: number } | null) =>
  block.type === 'numberedListItem'
    ? (block.props.start ?? (prev?.type === 'numberedListItem' ? prev.number + 1 : 1))
    : 0

/** The number a block's stored Markdown was rendered with, before it knows its neighbours. */
export const ownNumber = (block: DocBlock) => (block.type === 'numberedListItem' ? (block.props.start ?? 1) : 0)

/** Blocks of the same list kind sit one line apart; anything else is a paragraph break. */
function separator(prev: AnyBlock, next: AnyBlock): string {
  const tight =
    isListItem(prev) && isListItem(next) && (prev.type === 'numberedListItem') === (next.type === 'numberedListItem')
  const loose = [prev, next].some((b) => isListItem(b) && b.children.some((c) => !isListItem(c)))
  return tight && !loose ? '\n' : '\n\n'
}

export type Span = { readonly id: string; readonly start: number; readonly end: number }

/**
 * Siblings joined into one Markdown text, with where each one sits in it. `known` gives a block's
 * Markdown already rendered with `ownNumber`, so a long document is assembled without BlockNote.
 */
function renderSiblings(blocks: readonly AnyBlock[], known?: (block: AnyBlock) => string | undefined) {
  let markdown = ''
  const spans: Span[] = []
  let prev: AnyBlock | null = null
  let prevNumber: { type: string; number: number } | null = null
  for (const block of blocks) {
    const number = numberOf(block, prevNumber)
    prevNumber = { type: block.type, number }
    const stored = known?.(block)
    const own = block.type === 'numberedListItem' ? (block.props.start ?? 1) : 0
    const rendered =
      stored === undefined
        ? renderBlock(block, number)
        : number === own
          ? stored
          : block.type === 'numberedListItem' && block.children.length === 0
            ? stored.replace(/^\d+\. /, `${number}. `)
            : renderBlock(block, number)
    if (!rendered) {
      spans.push({ id: block.id, start: markdown.length, end: markdown.length })
      continue
    }
    if (prev) markdown += separator(prev, block)
    spans.push({ id: block.id, start: markdown.length, end: markdown.length + rendered.length })
    markdown += rendered
    prev = block
  }
  return { markdown, spans }
}

/** A whole document as one reader sees it. `md` is each block's stored Markdown, rendered by `blockMarkdown`. */
export function documentMarkdown(
  blocks: readonly { block: DocBlock; md: string }[],
  titleOf: TitleOf,
): { markdown: string; spans: Span[] } {
  const md = new Map(blocks.map((b) => [b.block, readerMarkdown(b.block, b.md, titleOf)]))
  const { markdown, spans } = renderSiblings(
    blocks.map((b) => b.block),
    (b) => md.get(b as DocBlock),
  )
  return { markdown: markdown ? `${markdown}\n` : '', spans }
}

/** The Markdown stored with a block: the block alone, numbered as if nothing came before it. */
export const blockMarkdown = (block: DocBlock) => renderBlock(block, ownNumber(block))

/**
 * BlockNote's blocks in Aina's terms: `![t](aina://sheet/x)` is an embed, not an image (15-1 section 3),
 * and a heading that cannot fold carries no `isToggleable` (the editor's schema has no such prop).
 */
function ainaShape(blocks: readonly BnBlock[]): unknown[] {
  return blocks.map((b) => {
    if (b.type === 'image') {
      const embed = parseEmbedUrl(b.props.url)
      if (embed) return { id: b.id, type: 'embed', props: embed, children: [] }
    }
    if (b.type === 'heading' && b.props.isToggleable === false) {
      const { isToggleable: _, ...props } = b.props
      return { ...b, props, children: ainaShape(b.children) }
    }
    return { ...b, children: ainaShape(b.children) }
  })
}

export type Parsed = { ok: true; blocks: DocBlock[] } | { ok: false; issues: BlockIssue[] }

/**
 * Markdown into blocks, each checked like a block a person sent. Ids are fresh; the caller decides
 * which old ids to keep. Shapes Markdown can hold but Aina does not (an image at a `javascript:`
 * address, an empty `[]()` link) come back as issues, never quietly dropped.
 */
export function parseMarkdown(markdown: string): Parsed {
  const parsed = withDom(() => editor.tryParseMarkdownToBlocks(markdown))
  const blocks: DocBlock[] = []
  const issues: BlockIssue[] = []
  // Through JSON, as the editor's blocks arrive: BlockNote leaves `content: undefined` and the like on
  // its objects, which a strict schema would read as keys Markdown cannot hold.
  const plain: unknown[] = JSON.parse(JSON.stringify(ainaShape(parsed)))
  for (const [i, raw] of plain.entries()) {
    const r = checkBlock(raw)
    if (r.ok) blocks.push(r.block)
    else issues.push(...r.issues.map((x) => ({ path: x.path ? `${i}.${x.path}` : `${i}`, message: x.message })))
  }
  return issues.length ? { ok: false, issues } : { ok: true, blocks }
}
