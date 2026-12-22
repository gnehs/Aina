/**
 * Which projects have an agent in the browser, and which agents wait for the person. Asked for while the
 * page is in front, for the marks in the tree and the notice that someone is waiting.
 */
import { useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import type { NodeId } from '../domain'
import { text } from '../text'
import { notify, takeBack } from './feedback'
import { latest } from './latest'
import { getRoute, navigate } from './router'

export type BrowserActivity = Output<'browser.overview'>['projects'][number]

const POLL_MS = 4000
let known: ReadonlyMap<string, BrowserActivity> = new Map()
const listeners = new Set<() => void>()
/** Notices given and not taken back: each waiting thing is told once. */
const told = new Set<string>()

const noticeOf = (id: string) => `browser:${id}`

function tellNeeds(projects: readonly BrowserActivity[]) {
  const waiting = new Set<string>()
  for (const p of projects) {
    for (const n of p.needs) {
      waiting.add(n.id)
      const route = getRoute()
      const watching = route.name === 'node' && route.projectId === p.projectId && route.nodeId === p.nodeId
      if (told.has(n.id)) {
        if (watching) takeBack(noticeOf(n.id))
        continue
      }
      told.add(n.id)
      if (watching) continue
      const { nodeId } = p
      notify(text.browser.needs[n.kind](n.agent), {
        id: noticeOf(n.id),
        type: 'warning',
        description: text.browser.needsBody(p.projectName, n.message),
        duration: Number.POSITIVE_INFINITY,
        ...(nodeId
          ? {
              action: {
                label: text.browser.goSee,
                onAction: () => navigate({ name: 'node', projectId: p.projectId, nodeId: nodeId as NodeId }),
              },
            }
          : {}),
      })
    }
  }
  for (const id of [...told]) {
    if (waiting.has(id)) continue
    told.delete(id)
    takeBack(noticeOf(id))
  }
}

const refresh = latest(async () => {
  try {
    const { projects } = await api.call('browser.overview', {})
    known = new Map(projects.map((p) => [p.projectId as string, p]))
    tellNeeds(projects)
  } catch {
    // The marks stay as they were until the next answer.
    return
  }
  for (const l of listeners) l()
})

export function watchBrowsers(): () => void {
  const poll = () => {
    if (document.visibilityState === 'visible') void refresh()
  }
  poll()
  const timer = setInterval(poll, POLL_MS)
  document.addEventListener('visibilitychange', poll)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', poll)
  }
}

export const refreshBrowsers = () => void refresh()

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useBrowserActivity = (projectId: string | undefined): BrowserActivity | undefined =>
  useSyncExternalStore(subscribe, () => (projectId === undefined ? undefined : known.get(projectId)))
