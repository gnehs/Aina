import type { WriteTx } from '../changes/committer'
import type { NodeId } from '../core/ids'
import type { NodeKind } from '../core/kinds'
import type { ReadView } from '../gate/view'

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

/** What a part of a node is called for this reader, such as one table of a database; null when it is not there. */
export type PartName = (view: ReadView, nodeId: NodeId, partId: string) => string | null

const partNames = new Map<string, PartName>()

/** Called by registry.ts for kinds whose nodes have parts, so that one kind can name another's. */
export function registerPartName(kind: NodeKind, nameOf: PartName): void {
  if (partNames.has(kind)) throw new Error(`registerPartName: ${kind} is already registered`)
  partNames.set(kind, nameOf)
}

/** The title of a node, with the part of it that `partId` means, or null when the reader cannot see the node. */
export function titleWithPart(view: ReadView, nodeId: NodeId, partId: string): string | null {
  const node = view.findNode(nodeId)
  if (!node) return null
  const part = partId ? partNames.get(node.kind)?.(view, nodeId, partId) : null
  return part && part !== node.title ? `${node.title}・${part}` : node.title
}
