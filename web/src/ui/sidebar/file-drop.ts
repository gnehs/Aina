/** Where a file let go over a row of the tree would put the node made from it. */
import { childrenOf, type TreeNode } from '../../domain'
import type { Place } from '../../state/imports'

export type Zone = 'before' | 'into' | 'after'

/** The middle of a row is into it; a strip at either edge is between it and its neighbour. */
export const zoneAt = (fraction: number): Zone => (fraction < 0.28 ? 'before' : fraction > 0.72 ? 'after' : 'into')

/**
 * `node` is the row under the pointer, undefined for a project's own row. Under an open branch the line
 * after a row is the line before its first child, so that is where the file goes.
 */
export function placeFor(zone: Zone, node: TreeNode | undefined, nodes: readonly TreeNode[], open: boolean): Place {
  if (!node) return { parentId: null }
  if (zone === 'into') return { parentId: node.id }
  if (zone === 'after') {
    return open && childrenOf(nodes, node.id).length
      ? { parentId: node.id, afterId: null }
      : { parentId: node.parentId, afterId: node.id }
  }
  const siblings = childrenOf(nodes, node.parentId)
  const at = siblings.findIndex((n) => n.id === node.id)
  return { parentId: node.parentId, afterId: siblings[at - 1]?.id ?? null }
}
