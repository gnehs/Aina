/** What the details column asks of the doc on screen. They load apart, and share nothing else. */
import type { NodeId } from '../../../domain'

/** What can be put into a doc from a window. */
export type Insertable = 'picture' | 'database'

const takers = new Map<NodeId, (what: Insertable) => void>()

export function takeRequests(nodeId: NodeId, insert: (what: Insertable) => void): () => void {
  takers.set(nodeId, insert)
  return () => void takers.delete(nodeId)
}

export const requestInsert = (nodeId: NodeId, what: Insertable) => takers.get(nodeId)?.(what)
