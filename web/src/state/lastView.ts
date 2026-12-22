import type { NodeId } from '../domain'

const keyOf = (nodeId: NodeId) => `aina-view-${nodeId}`

/** The view of a database last looked at in this browser. Which one is on screen is each person's own. */
export function recallView(nodeId: NodeId): string | null {
  try {
    return localStorage.getItem(keyOf(nodeId))
  } catch {
    return null
  }
}

export function rememberView(nodeId: NodeId, viewId: string) {
  try {
    localStorage.setItem(keyOf(nodeId), viewId)
  } catch {
    // Storage can be blocked; the database then opens with its first view.
  }
}
