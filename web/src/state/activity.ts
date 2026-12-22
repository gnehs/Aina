/**
 * What agents are doing in each project right now, asked for while the page is in front: the marks in the
 * tree. One of these for the browser, one for the terminal.
 */
import { useSyncExternalStore } from 'react'
import { latest } from './latest'

const POLL_MS = 4000

export function createActivity<T extends { readonly projectId: string }>(
  ask: () => Promise<{ readonly projects: readonly T[] }>,
  onAnswer: (projects: readonly T[]) => void = () => {},
) {
  let known: ReadonlyMap<string, T> = new Map()
  const listeners = new Set<() => void>()
  const refresh = latest(async () => {
    try {
      const { projects } = await ask()
      known = new Map(projects.map((p) => [p.projectId, p]))
      onAnswer(projects)
    } catch {
      // The marks stay as they were until the next answer.
      return
    }
    for (const l of listeners) l()
  })
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return {
    watch(): () => void {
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
    },
    refresh: () => void refresh(),
    use: (projectId: string | undefined): T | undefined =>
      useSyncExternalStore(subscribe, () => (projectId === undefined ? undefined : known.get(projectId))),
  }
}
