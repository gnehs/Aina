import type { WriteTx } from '../changes/committer'
import type { NodeId } from '../core/ids'
import type { NodeKind } from '../core/kinds'

/** Content a kind writes when one of its nodes is created, in the same transaction as the node row. */
export type NodeInit = (tx: WriteTx, nodeId: NodeId) => void

const inits = new Map<NodeKind, NodeInit>()

/**
 * Called once per kind by registry.ts. The tree may not import kinds/, so the kinds hand their
 * initializers over here instead of tree/actions.ts naming them.
 */
export function registerNodeInit(kind: NodeKind, init: NodeInit): void {
  if (inits.has(kind)) throw new Error(`registerNodeInit: ${kind} is already registered`)
  inits.set(kind, init)
}

export function initNode(tx: WriteTx, kind: NodeKind, nodeId: NodeId): void {
  inits.get(kind)?.(tx, nodeId)
}
