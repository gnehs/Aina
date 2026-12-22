/** Puts one node back as a restore point has it (decision 35). Knows no kind: each names its own tables. */
import type { ReadView, WriteTx } from '../actions/define'
import { historyOf, type NodeInit } from '../actions/kinds'
import { fail } from '../core/errors'
import type { NodeId, Rev } from '../core/ids'
import { type NodeRow, parentOf } from '../core/nodes'
import { text } from '../core/text'
import { appendPosition, putBack } from '../tree/actions'

type Point = { readonly id: string; readonly at: string; readonly name: string | null }
export type TakenNode = {
  readonly point: Point
  readonly node: NodeRow
  /** The ones above it then, nearest first. */
  readonly above: readonly NodeRow[]
  readonly put: readonly NodeInit[]
}

export function takeNode(past: ReadView, nodeId: NodeId, { id, at, name }: Point): TakenNode {
  const node = past.node(nodeId)
  const history = historyOf(node.kind) ?? fail.notAllowed(text.rules.notRestorable)
  const takes = [...history.tables.map((t) => t.take), ...(history.carry ? [history.carry] : [])]
  return { point: { id, at, name }, node, above: past.ancestors(nodeId), put: takes.map((take) => take(past, nodeId)) }
}

export type Placed =
  /** It was in the tree and stays where it is. */
  | 'kept'
  /** It had been deleted, and is where it was. */
  | 'back'
  /** The same, but what it was under is not there any more: at the end of the top level. */
  | 'top'

export function putNode(tx: WriteTx, nodeId: NodeId, basis: Rev, taken: TakenNode) {
  const placed = place(tx, nodeId, taken)
  // Whoever asked had looked at the node as it was at `basis`: anything since is news to them.
  if (tx.changedAt(nodeId) > basis) fail.outdated(basis)
  for (const put of taken.put) put(tx, nodeId)
  const { title } = tx.node(nodeId)
  tx.detail({ change: 'restored', from: taken.point.id, at: taken.point.at, name: taken.point.name, title })
  return { nodeId, title, placed }
}

/** A node still in the tree, or in its trash, keeps the name and place it has; one that is gone gets those it had. */
function place(tx: WriteTx, nodeId: NodeId, taken: TakenNode): Placed {
  if (tx.findNode(nodeId)) return 'kept'
  const node = tx.storedNode(nodeId) ?? taken.node
  const parent = parentOf(node)
  if (parent === null || tx.findNode(parent)) {
    putBack(tx, node, parent)
    return 'back'
  }
  // Where it was, agents may have been kept out; the top level is open to them.
  const kept = [...above(tx, node), ...taken.above].some((n) => (tx.storedNode(n.id as NodeId) ?? n).agent_hidden === 1)
  putBack(tx, { ...node, pos: appendPosition(tx, null), ...(kept ? { agent_hidden: 1 } : {}) }, null)
  return 'top'
}

function above(view: ReadView, node: NodeRow): NodeRow[] {
  const out: NodeRow[] = []
  for (let id = parentOf(node); id !== null; ) {
    const row = view.storedNode(id)
    if (!row) break
    out.push(row)
    id = parentOf(row)
  }
  return out
}
