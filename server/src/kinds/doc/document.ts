/**
 * A document as rows: reading it in order, writing blocks with their stored Markdown, and placing a
 * run of blocks between two neighbours. Locators here register what they read with `tx.depend`, so
 * a block that changed since the caller's basis rejects a write that found its place through it.
 */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import type { Stamped } from '../../core/table'
import { text } from '../../core/text'
import { type DocBlock, parseBlock } from './blocks'
import { blockMarkdown } from './markdown'
import { keysBetween } from './positions'
import { type BlockRow, docBlocksTable } from './tables'

/** A block and its own Markdown, which are stored together. */
export type Rendered = { readonly block: DocBlock; readonly md: string }
export type Stored<R extends BlockRow = BlockRow> = { readonly row: R; readonly block: DocBlock }

/** The node, which must be a doc this caller can see. Any other kind is refused as if it were missing. */
export function docNode(view: ReadView, nodeId: NodeId): NodeRow {
  const node = view.node(nodeId)
  if (node.kind !== 'doc') fail.invalid([{ path: 'nodeId', message: text.doc.issues.notADoc }])
  return node
}

const byPosition = (a: Stored, b: Stored) =>
  a.row.pos < b.row.pos ? -1 : a.row.pos > b.row.pos ? 1 : a.row.block_id < b.row.block_id ? -1 : 1

/** Every top-level block of the doc, in order. Rows the committer accepted always parse. */
export function loadDoc(view: ReadView, nodeId: NodeId): Stored<Stamped<BlockRow>>[] {
  return view
    .list(docBlocksTable, { node_id: nodeId })
    .map((row) => {
      const parsed = parseBlock(row.content)
      if (!parsed.ok) throw new Error(`doc ${nodeId}: block ${row.block_id} does not parse`)
      return { row, block: parsed.block }
    })
    .sort(byPosition)
}

export const rendered = (block: DocBlock): Rendered => ({ block, md: blockMarkdown(block) })
export const renderedOf = (s: Stored): Rendered => ({ block: s.block, md: s.row.md })

export function putBlock(tx: WriteTx, nodeId: NodeId, { block, md }: Rendered, pos: string): Stored {
  const row = { node_id: nodeId, block_id: block.id, pos, content: JSON.stringify(block), md }
  tx.put(docBlocksTable, row)
  return { row, block }
}

const keyOf = (nodeId: NodeId, blockId: string) => ({ node_id: nodeId, block_id: blockId })

export function dependOn(tx: WriteTx, nodeId: NodeId, blocks: readonly Stored[]): void {
  for (const s of blocks) tx.depend(docBlocksTable, keyOf(nodeId, s.row.block_id))
}

/** Longest run of strictly increasing positions, by index; those blocks keep their rows' `pos`. */
function increasing(positions: readonly (string | null)[]): Set<number> {
  const tails: number[] = []
  const prev = new Map<number, number>()
  positions.forEach((p, i) => {
    if (p === null) return
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const t = tails[mid]
      if (t !== undefined && (positions[t] ?? '') < p) lo = mid + 1
      else hi = mid
    }
    const before = tails[lo - 1]
    if (before !== undefined) prev.set(i, before)
    tails[lo] = i
  })
  const keep = new Set<number>()
  let cur = tails.at(-1)
  while (cur !== undefined) {
    keep.add(cur)
    cur = prev.get(cur)
  }
  return keep
}

/**
 * Positions for blocks that must end up in this order strictly between `lower` and `upper` (which
 * must differ). Blocks already between them in the right relative order keep their positions, so
 * replacing one paragraph in place moves nothing; the rest get keys spread evenly in the gaps.
 */
export function place(oldPositions: readonly (string | null)[], lower: string | null, upper: string | null): string[] {
  const eligible = oldPositions.map((p) =>
    p !== null && (lower === null || p > lower) && (upper === null || p < upper) ? p : null,
  )
  const keep = increasing(eligible)
  const out: string[] = []
  let gapStart = 0
  let bound = lower
  const flush = (end: number, next: string | null) => {
    out.push(...keysBetween(bound, next, end - gapStart))
  }
  oldPositions.forEach((_, i) => {
    const p = eligible[i]
    if (!keep.has(i) || p === null || p === undefined) return
    flush(i, p)
    out.push(p)
    gapStart = i + 1
    bound = p
  })
  flush(oldPositions.length, upper)
  return out
}

export type Region = { readonly start: number; readonly end: number }

/**
 * The bounds a run replacing `doc[start..end)` lives between. Rows can share a position (undo puts a
 * block back where someone else may sit now); blocks after the region that tie with the one before it
 * have no room above, so they join the run and get new positions after it.
 */
export function boundsOf(doc: readonly Stored[], region: Region) {
  const lower = doc[region.start - 1]?.row.pos ?? null
  let end = region.end
  while (lower !== null && end < doc.length && (doc[end]?.row.pos ?? '') <= lower) end++
  return { lower, upper: doc[end]?.row.pos ?? null, trailing: doc.slice(region.end, end) }
}

export type Placed = Rendered & { readonly old: Stored | null }

/**
 * Writes `items` in place of `doc[region]`: each item's block at a position in order, rows whose
 * content and position are unchanged left alone, and the region's blocks that are not among the
 * items deleted. Returns the blocks that were written.
 */
export function writeRun(
  tx: WriteTx,
  nodeId: NodeId,
  doc: readonly Stored[],
  region: Region,
  items: readonly Placed[],
) {
  const { lower, upper, trailing } = boundsOf(doc, region)
  const all: Placed[] = [...items, ...trailing.map((s) => ({ ...renderedOf(s), old: s }))]
  const positions = place(
    all.map((p) => p.old?.row.pos ?? null),
    lower,
    upper,
  )
  const written: Stored[] = []
  for (const [i, item] of all.entries()) {
    const pos = positions[i] ?? ''
    if (item.old && item.old.row.pos === pos && item.old.block === item.block) continue
    written.push(putBlock(tx, nodeId, item, pos))
  }
  const kept = new Set(all.map((p) => p.block.id))
  const removed: string[] = []
  for (const s of doc.slice(region.start, region.end)) {
    if (kept.has(s.row.block_id)) continue
    tx.del(docBlocksTable, keyOf(nodeId, s.row.block_id))
    removed.push(s.row.block_id)
  }
  return { written, removed }
}

/**
 * Old blocks' ids carried onto the blocks that replace them (15-1 section 4). A new block whose
 * Markdown equals an old one's *is* that old block, untouched, so writing back what was read changes
 * nothing. The rest take the leftover old ids in order, so an edited paragraph keeps its id, and
 * extra blocks keep the fresh ids the parser gave them.
 */
export function carryIds(old: readonly Stored[], fresh: readonly DocBlock[]): Placed[] {
  const free = new Set(old.map((_, i) => i))
  const ready = fresh.map(rendered)
  const matched = ready.map(({ md }) => {
    const i = [...free].find((j) => old[j]?.row.md === md)
    if (i === undefined) return null
    free.delete(i)
    return old[i] ?? null
  })
  const leftovers = [...free].map((i) => old[i]).filter((s): s is Stored => s !== undefined)
  return ready.map(({ block, md }, i) => {
    const same = matched[i]
    if (same) return { ...renderedOf(same), old: same }
    const reuse = leftovers.shift()
    return reuse ? { block: { ...block, id: reuse.row.block_id }, md, old: reuse } : { block, md, old: null }
  })
}
