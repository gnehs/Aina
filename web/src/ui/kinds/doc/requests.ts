/** What the details column asks of the doc on screen. They load apart, and share nothing else. */
import type { NodeId } from '../../../domain'

const takers = new Map<NodeId, () => void>()

export function takeRequests(nodeId: NodeId, insertPicture: () => void): () => void {
  takers.set(nodeId, insertPicture)
  return () => void takers.delete(nodeId)
}

export const requestPicture = (nodeId: NodeId) => takers.get(nodeId)?.()
