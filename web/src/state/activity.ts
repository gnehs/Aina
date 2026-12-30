/**
 * What agents are doing in each project right now, told while the page is in front: the marks in the
 * tree. One of these for the browser, one for the terminal.
 */
import { useSyncExternalStore } from 'react'
import type { Tool } from '../domain'
import { offer } from './offered'
import { type News, workspace } from './workspace'

type Activity<K extends Tool> = News[K]['projects'][number]

export function createActivity<K extends Tool>(tool: K, onNews: (projects: readonly Activity<K>[]) => void = () => {}) {
  let known: ReadonlyMap<string, Activity<K>> = new Map()
  const listeners = new Set<() => void>()
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return {
    watch: () =>
      workspace.hear(tool, ({ offered, projects }: News[K]) => {
        offer(tool, offered)
        known = new Map(projects.map((p) => [p.projectId, p]))
        onNews(projects)
        for (const l of listeners) l()
      }),
    use: (projectId: string | undefined): Activity<K> | undefined =>
      useSyncExternalStore(subscribe, () => (projectId === undefined ? undefined : known.get(projectId))),
  }
}
