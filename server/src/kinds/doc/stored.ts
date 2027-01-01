/**
 * Stored blocks, read once. Reading a doc, and each step of a write to it, needs every block of it checked and
 * as Markdown, and between two of them hardly any has changed. Both follow from the stored text alone, so they
 * are kept by that text and nothing ever has to be thrown out because something was written.
 */
import { type DocBlock, idsOf, parseBlock } from './blocks'
import { blockMarkdown } from './serialize'

export type StoredBlock = {
  /** Frozen: whoever reads the same text gets the same one. */
  readonly block: DocBlock
  readonly md: string
  /** Of the block and all in it. */
  readonly ids: readonly string[]
}

/** Characters held in each half: the longest docs there are, twice. */
const half = 2_000_000
let fresh = new Map<string, StoredBlock>()
let older = new Map<string, StoredBlock>()
let chars = 0

function keep(content: string, stored: StoredBlock): void {
  if (chars > half) {
    older = fresh
    fresh = new Map()
    chars = 0
  }
  fresh.set(content, stored)
  // Count the Markdown too, not just the source: a block's `md` can be several times its `content`, so
  // measuring by `content` alone would let the cache hold far more than `half` characters of real memory.
  chars += content.length + stored.md.length
}

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  Object.freeze(value)
  for (const v of Object.values(value)) freeze(v)
}

/** The block of a row's `content`, or null when it does not hold up. */
export function storedBlock(content: string): StoredBlock | null {
  const known = fresh.get(content)
  if (known) return known
  const before = older.get(content)
  if (before) {
    keep(content, before)
    return before
  }
  const r = parseBlock(content)
  if (!r.ok) return null
  freeze(r.block)
  const stored = { block: r.block, md: blockMarkdown(r.block), ids: idsOf(r.block) }
  keep(content, stored)
  return stored
}
