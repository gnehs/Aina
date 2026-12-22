/**
 * Markdown to blocks and back, away from the server (isolate/pool.ts). BlockNote is no parser for
 * hostile input: some text takes it seconds or minutes, and some overflows its stack. In a child
 * process that costs whoever sent it their own edit, and nobody else anything.
 */
import { join } from 'node:path'
import { fail } from '../../core/errors'
import { text } from '../../core/text'
import { type FailureReason, isolate } from '../../isolate/pool'
import type { DocBlock } from './blocks'
import type { Rendered } from './document'
import { tooMuch } from './limits'
import { blockMarkdown } from './markdown'
import type { MarkdownJobs } from './markdown-child'

/** The longest text allowed takes about a second; this leaves room for a slow machine. */
export const TIMEOUT_MS = 5_000
const worker = isolate<MarkdownJobs>({ entry: join(import.meta.dir, 'markdown-child.ts'), timeoutMs: TIMEOUT_MS })

/** Below this many characters of JSON a render takes the server a few milliseconds at the very worst. */
const RENDER_HERE = 50_000

function refuse(why: FailureReason, path: string): never {
  if (why === 'busy') return fail.notAllowed(text.doc.issues.busy)
  return fail.invalid([{ path, message: text.doc.issues.markdownTooComplex }])
}

/** Blocks from an agent's Markdown for `owner`, or the edit refused with what to change. */
export async function parsed(owner: string, markdown: string, path: string): Promise<Rendered[]> {
  if (markdown.trim() === '') return []
  const message = tooMuch(markdown)
  if (message) return fail.invalid([{ path, message }])
  const r = await worker.run('parse', owner, markdown)
  if (!r.ok) return refuse(r.why, path)
  if (r.value.ok) return r.value.blocks
  return fail.invalid(r.value.issues.map((i) => ({ path: i.path ? `${path}.${i.path}` : path, message: i.message })))
}

/** Blocks a person's editor sent, each with its Markdown. `chars` is how long their JSON is together. */
export async function rendered(
  owner: string,
  blocks: readonly DocBlock[],
  chars: number,
  path: string,
): Promise<Rendered[]> {
  if (chars <= RENDER_HERE) return blocks.map((block) => ({ block, md: blockMarkdown(block) }))
  const r = await worker.run('render', owner, [...blocks])
  if (!r.ok) return refuse(r.why, path)
  return blocks.map((block, i) => ({ block, md: r.value[i] ?? '' }))
}
