/** What was last looked at in this browser. Which table and view are on screen is each person's own. */
import { useCallback, useState } from 'react'
import type { NodeId, ProjectId } from '../domain'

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

/** The time of the newest change that was there when a table or a doc was last on screen. */
const seenOf = (id: string) => `aina-seen-${id}`
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * What an agent did after `since` is new to this person: after they last had this open, and for a day at most.
 * `since` stays the same until the page is left, so nothing vanishes while it is being read. `saw` takes the
 * newest there is and keeps it at once: a phone or a computer may close the page without a word.
 */
export function useSinceSeen(id: string): { readonly since: string; readonly saw: (at: string) => void } {
  const [since] = useState(() => {
    const day = new Date(Date.now() - DAY_MS).toISOString()
    const seen = recall(seenOf(id))
    return seen && seen > day ? seen : day
  })
  const saw = useCallback(
    (at: string) => {
      // Another tab may have seen more.
      if (at > (recall(seenOf(id)) ?? '')) remember(seenOf(id), at)
    },
    [id],
  )
  return { since, saw }
}

/**
 * Pages opened last, the newest first. Their ids and when only: whoever uses this browser next is not told what
 * they were called. One kept from before has no time.
 */
type Page = readonly [ProjectId, NodeId, openedAt?: number]
const KEPT_PAGES = 8
const pagesOf = (userId: string) => `aina-recent-${userId}`

const isPage = (p: unknown): p is Page =>
  Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && (p.length === 2 || p.length === 3)

export function recallPages(userId: string): readonly Page[] {
  try {
    const kept: unknown = JSON.parse(recall(pagesOf(userId)) ?? '[]')
    return Array.isArray(kept) ? kept.filter(isPage) : []
  } catch {
    return []
  }
}

export function rememberPage(userId: string, projectId: ProjectId, nodeId: NodeId) {
  const others = recallPages(userId).filter(([, id]) => id !== nodeId)
  remember(pagesOf(userId), JSON.stringify([[projectId, nodeId, Date.now()], ...others].slice(0, KEPT_PAGES)))
}
