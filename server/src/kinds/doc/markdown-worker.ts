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
import type { Unfit } from './fit'
import { MAX_BLOCKS, tooMuch } from './limits'
import type { MarkdownJobs } from './markdown-child'
import { blockMarkdown } from './serialize'

/** The longest text allowed takes about a second; this leaves room for a slow machine. */
export const TIMEOUT_MS = 5_000
const worker = isolate<MarkdownJobs>({ entry: join(import.meta.dir, 'markdown-child.ts'), timeoutMs: TIMEOUT_MS })

/** A long report takes a few seconds; whoever brings a file in waits for it anyway. */
const importer = isolate<MarkdownJobs>({ entry: join(import.meta.dir, 'markdown-child.ts'), timeoutMs: 30_000 })

/** Below this many characters of JSON a render takes the server a few milliseconds at the very worst. */
const RENDER_HERE = 50_000

function refuse(why: FailureReason, path: string): never {
  if (why === 'busy') return fail.notAllowed(text.doc.issues.busy)
  if (why === 'unconfined') return fail.notAllowed(text.isolate.off)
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

/** The blocks of a file being brought in, and how much of each kind of thing did not fit. */
export async function adopted(
  owner: string,
  input: {
    readonly body: string
    readonly format: 'markdown' | 'html' | 'text'
    readonly images: Readonly<Record<string, string>>
  },
): Promise<{ readonly blocks: Rendered[]; readonly unfit: { readonly [K in Unfit]?: number } }> {
  const message = input.format === 'markdown' ? tooMuch(input.body) : null
  if (message) return fail.notAllowed(message)
  const r = await importer.run('adopt', owner, input)
  if (!r.ok) {
    if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
    return fail.notAllowed(r.why === 'busy' ? text.doc.issues.busy : text.imports.unreadable.docTooComplex)
  }
  if (r.value.blocks.length > MAX_BLOCKS) return fail.notAllowed(text.doc.issues.markdownTooManyBlocks(MAX_BLOCKS))
  return r.value
}
