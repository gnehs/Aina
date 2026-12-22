/**
 * An editor's save: some blocks with new content, some in a new place, some gone. The doc is read and
 * checked once; what each step leaves behind is kept in memory for the next, so a save that touches
 * every paragraph costs what its rows cost.
 */
import type { WriteTx } from '../../actions/define'
import type { NodeId } from '../../core/ids'
import { boundsOf, loadDoc, place, putBlock, type Rendered, renderedOf, type Stored } from './document'
import { keyAfter } from './positions'
import { docBlocksTable } from './tables'

export type Put = {
  readonly blockId: string
  readonly content?: string | undefined
  /** The block it now follows, null for first. Left out when its place does not change. */
  readonly after?: string | null | undefined
}

/**
 * Puts that follow one another (each placed right after the one before) are placed together, so a
 * pasted run of a hundred paragraphs gets evenly spread positions in one gap.
 */
function runsOf(puts: readonly Put[]): Put[][] {
  const runs: Put[][] = []
  for (const p of puts) {
    const last = runs.at(-1)
    const prev = last?.at(-1)
    if (last && prev && p.after !== undefined && p.after === prev.blockId && prev.after !== undefined) last.push(p)
    else runs.push([p])
  }
  return runs
}

/** `sent` holds the content of the puts that carry one, checked and rendered. */
export function applySave(
  tx: WriteTx,
  nodeId: NodeId,
  sent: ReadonlyMap<string, Rendered>,
  puts: readonly Put[],
  deletes: readonly string[],
) {
  const blocks = new Map(loadDoc(tx, nodeId).map((s): [string, Stored] => [s.row.block_id, s]))
  let order = [...blocks.keys()]
  const write = (block: Rendered, pos: string) => {
    blocks.set(block.block.id, putBlock(tx, nodeId, block, pos))
  }

  const gone = new Set<string>()
  for (const id of deletes) {
    // Someone else already deleted it: that is what this save wants too.
    if (!blocks.delete(id)) continue
    tx.del(docBlocksTable, { node_id: nodeId, block_id: id })
    gone.add(id)
  }
  order = order.filter((id) => !gone.has(id))

  // A block or neighbour that is missing now is written at the end and depended on: if someone
  // deleted it since `basis`, its tombstone turns the whole save into a conflict; if it never
  // existed, the content is kept rather than refused.
  const placeable = puts.filter(({ blockId }) => {
    if (sent.has(blockId) || blocks.has(blockId)) return true
    // Moved here, deleted by someone else: there is nothing to move, and the tombstone says so.
    tx.depend(docBlocksTable, { node_id: nodeId, block_id: blockId })
    return false
  })
  for (const run of runsOf(placeable)) {
    const [head] = run
    if (!head) continue
    if (head.after === undefined) {
      const block = sent.get(head.blockId)
      if (!block) continue
      const old = blocks.get(head.blockId)
      if (!old) order.push(head.blockId)
      const last = blocks.get(order.at(-2) ?? '')
      write(block, old?.row.pos ?? keyAfter(last?.row.pos ?? null))
      continue
    }
    const moving = new Set(run.map((p) => p.blockId))
    const rest = order.filter((id) => !moving.has(id))
    const found = head.after === null ? 0 : rest.indexOf(head.after) + 1
    const missing = head.after !== null && found === 0
    if (missing) tx.depend(docBlocksTable, { node_id: nodeId, block_id: head.after })
    const at = missing ? rest.length : found
    const { lower, upper, trailing } = boundsOf(
      rest.flatMap((id) => blocks.get(id) ?? []),
      { start: at, end: at },
    )
    const items = [
      ...run.flatMap(({ blockId }) => {
        const old = blocks.get(blockId)
        const block = sent.get(blockId) ?? (old && renderedOf(old))
        return block ? [{ block, pos: old?.row.pos ?? null }] : []
      }),
      ...trailing.map((s) => ({ block: renderedOf(s), pos: s.row.pos })),
    ]
    const positions = place(
      items.map((x) => x.pos),
      lower,
      upper,
    )
    for (const [i, { block }] of items.entries()) {
      write(block, positions[i] ?? '')
    }
    order = [...rest.slice(0, at), ...run.map((p) => p.blockId), ...rest.slice(at)]
  }
}
