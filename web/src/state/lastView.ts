/** What was last looked at in this browser. Which table and view are on screen is each person's own. */
import type { NodeId } from '../domain'

function recall(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be blocked; the database then opens with its first table and that one's first view.
  }
}

const viewOf = (tableId: string) => `aina-view-${tableId}`
export const recallView = (tableId: string) => recall(viewOf(tableId))
export const rememberView = (tableId: string, viewId: string) => remember(viewOf(tableId), viewId)

const tableOf = (nodeId: NodeId) => `aina-table-${nodeId}`
export const recallTable = (nodeId: NodeId) => recall(tableOf(nodeId))
export const rememberTable = (nodeId: NodeId, tableId: string) => remember(tableOf(nodeId), tableId)
