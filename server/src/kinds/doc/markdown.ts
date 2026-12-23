/**
 * Doc blocks from Markdown, on the server (decision 15-1): BlockNote's parser, given a document to work with.
 *
 * `parseMarkdown` runs only in the child process (markdown-worker.ts): there is text it needs minutes
 * for. BlockNote's core functions are synchronous; only `@blocknote/server-util` wraps them in promises
 * (and loads React to do it), so it is not used.
 */
import { BlockNoteEditor } from '@blocknote/core'
import { text } from '../../core/text'
import { type BlockIssue, checkBlock, type DocBlock } from './blocks'
import { ainaShape, lossOf, parsedPlainly } from './parsing'
import { blockMarkdown, documentMarkdown } from './serialize'

/**
 * BlockNote's default schema. Aina's is narrower (15-1), but its narrowing is enforced by
 * `checkBlock` on everything parsed here, and BlockNote's spec types do not compile under the
 * server's `exactOptionalPropertyTypes`. Building the narrow schema here would only move refusals
 * from "Markdown cannot hold this" (said to the agent) to a silent drop (BlockNote's habit).
 * Every link is accepted while parsing for the same reason: `isSafeHref` refuses unsafe ones with
 * an explanation, where BlockNote's allowlist drops the link and keeps its text without a word.
 */
const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })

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

export * from './parsing'
export * from './serialize'

/**
 * A file's or an agent's Markdown as BlockNote reads it, in Aina's terms but otherwise its own shape:
 * colours, merged cells, unsafe links and all.
 */
export function readLoosely(body: string, format: 'markdown' | 'html'): unknown[] {
  const parsed = withDom(() =>
    format === 'html' ? editor.tryParseHTMLToBlocks(body) : editor.tryParseMarkdownToBlocks(body),
  )
  return JSON.parse(JSON.stringify(ainaShape(parsed)))
}

export type Parsed = { ok: true; blocks: DocBlock[] } | { ok: false; issues: BlockIssue[] }

/**
 * Markdown into blocks, each checked like a block a person sent. Ids are fresh; the caller decides
 * which old ids to keep. Shapes Markdown can hold but Aina does not (an image at a `javascript:`
 * address) come back as issues, and so does anything the parser would leave out: never quietly dropped.
 */
export function parseMarkdown(markdown: string): Parsed {
  const blocks: DocBlock[] = []
  const issues: BlockIssue[] = []
  // Through JSON, as the editor's blocks arrive: BlockNote leaves `content: undefined` and the like on
  // its objects, which a strict schema would read as keys Markdown cannot hold.
  const plain = parsedPlainly(markdown, (md) => readLoosely(md, 'markdown'))
  for (const [i, raw] of plain.entries()) {
    const r = checkBlock(raw)
    if (r.ok) blocks.push(r.block)
    else issues.push(...r.issues.map((x) => ({ path: x.path ? `${i}.${x.path}` : `${i}`, message: x.message })))
  }
  if (issues.length) return { ok: false, issues }
  const written = documentMarkdown(
    blocks.map((block) => ({ block, md: blockMarkdown(block) })),
    () => null,
  )
  const lost = lossOf(markdown, written.markdown, blocks)
  return lost
    ? { ok: false, issues: [{ path: '', message: text.doc.issues[lost.why](lost.near) }] }
    : { ok: true, blocks }
}
