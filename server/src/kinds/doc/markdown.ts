/**
 * Markdown from doc blocks and back, on the server (decision 15-1). Each block's own content goes
 * through BlockNote; list nesting, numbering and the embed line are ours, because BlockNote's own
 * exporter pulls a list item's paragraphs and code out of the list and renumbers what follows.
 *
 * `parseMarkdown` runs only in the child process (markdown-worker.ts): there is text it needs minutes
 * for. Rendering grows with the size of the block and nothing else, and reading a doc does not render at
 * all. BlockNote's core functions are synchronous; only `@blocknote/server-util` wraps them in promises
 * (and loads React to do it), so it is not used.
 */
import { BlockNoteEditor } from '@blocknote/core'
import {
  type BlockIssue,
  checkBlock,
  type DocBlock,
  embedUrl,
  escapeAlt,
  imageMarkdown,
  isListItem,
  type ListItem,
  parseEmbedUrl,
  parseFileUrl,
  parseImageSource,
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

function renderSelf(block: DocBlock | ListItem['children'][number]): string {
  if (block.type === 'embed') return embedMarkdown(block, '')
  // BlockNote would write a caption as HTML and drop the sizes.
  if (block.type === 'image' && parseFileUrl(block.props.url)) return imageMarkdown(block.props)
  const self = bnMarkdown(block)
  // A marker alone reads back as that text ("*"). An item keeps its place with a space after it; a
  // heading has no such form, so an empty one shows nothing, like an empty paragraph.
  if (block.type === 'heading') return /^#+$/.test(self) ? '' : self
  return /^(\* \[[ x]\]|\*|\d+\.)$/.test(self) ? `${self} ` : self
}

const indent = (s: string, width: number) =>
  s
    .split('\n')
    .map((line) => (line ? ' '.repeat(width) + line : line))
    .join('\n')

type AnyBlock = DocBlock | ListItem['children'][number]

/** The Markdown stored with a block: the block alone with its children, numbered as if nothing came before it. */
export function blockMarkdown(block: AnyBlock): string {
  const number = numberOf(block, null)
  let self = renderSelf(block)
  if (block.type === 'numberedListItem') self = renumbered(self, number)
  if (!isListItem(block)) return self
  // Children that show nothing must not show in how the others are spaced either: read back, they are gone.
  const own = new Map(block.children.map((c) => [c, blockMarkdown(c)]))
  const shown = block.children.filter((c) => own.get(c))
  if (shown.length === 0) return self
  const children = renderSiblings(shown, (c) => own.get(c) ?? '').markdown
  const width = block.type === 'numberedListItem' ? `${number}. `.length : 2
  const gap = shown.every(isListItem) ? '\n' : '\n\n'
  return `${self}${gap}${indent(children, width)}`
}

/**
 * The number a numbered item shows: one past the item before it, or its own `start` at the head of a
 * list. The editor counts the same way, and Markdown has no other: "1." then "5." is one list of two.
 */
const numberOf = (block: AnyBlock, prev: { type: string; number: number } | null) => {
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
    isListItem(prev) && isListItem(next) && (prev.type === 'numberedListItem') === (next.type === 'numberedListItem')
  return tight && !markdown.some((md) => md.includes('\n\n')) ? '\n' : '\n\n'
}

export type Span = { readonly id: string; readonly start: number; readonly end: number }

/**
 * Siblings joined into one Markdown text, with where each one sits in it. `markdownOf` gives a block's
 * own Markdown under any number, so a long document is assembled without BlockNote.
 */
function renderSiblings<B extends AnyBlock>(blocks: readonly B[], markdownOf: (block: B) => string) {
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
export function documentMarkdown(
  blocks: readonly { block: DocBlock; md: string }[],
  titleOf: TitleOf,
): { markdown: string; spans: Span[] } {
  const md = new Map(blocks.map((b) => [b.block, readerMarkdown(b.block, b.md, titleOf)]))
  const { markdown, spans } = renderSiblings(
    blocks.map((b) => b.block),
    (b) => md.get(b) ?? '',
  )
  return { markdown: markdown ? `${markdown}\n` : '', spans }
}

/**
 * BlockNote's blocks in Aina's terms: `![t](aina://sheet/x)` is an embed, not an image (15-1 section 3),
 * and a heading that cannot fold carries no `isToggleable` (the editor's schema has no such prop).
 */
function ainaShape(blocks: readonly BnBlock[]): unknown[] {
  return blocks.map((b) => {
    if (b.type === 'image') {
      const embed = parseEmbedUrl(b.props.url)
      if (embed) return { id: b.id, type: 'embed', props: embed, children: [] }
      const stored = parseImageSource(b.props.url)
      if (stored) return { ...b, props: { ...b.props, ...stored }, children: ainaShape(b.children) }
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

/**
 * A file's text as BlockNote reads it, in its own shape: colours, merged cells, unsafe links and all.
 * fit.ts makes blocks of it that a doc can hold, and says what did not fit.
 */
export function readLoosely(body: string, format: 'markdown' | 'html'): unknown[] {
  const parsed = withDom(() =>
    format === 'html' ? editor.tryParseHTMLToBlocks(body) : editor.tryParseMarkdownToBlocks(body),
  )
  return JSON.parse(JSON.stringify(ainaShape(parsed)))
}
