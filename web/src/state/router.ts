import { useSyncExternalStore } from 'react'
import type { NodeId, ProjectId } from '../domain'

export type Route =
  { name: 'home' } | { name: 'project'; projectId: ProjectId } | { name: 'node'; projectId: ProjectId; nodeId: NodeId }

export function parseRoute(path: string): Route {
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'p' && parts[1]) {
    const projectId = parts[1] as ProjectId
    if (parts[2] === 'n' && parts[3]) return { name: 'node', projectId, nodeId: parts[3] as NodeId }
    return { name: 'project', projectId }
  }
  return { name: 'home' }
}

export function hrefOf(route: Route): string {
  switch (route.name) {
    case 'home':
      return '/'
    case 'project':
      return `/p/${encodeURIComponent(route.projectId)}`
    case 'node':
      return `/p/${encodeURIComponent(route.projectId)}/n/${encodeURIComponent(route.nodeId)}`
  }
}

const listeners = new Set<() => void>()
let current = parseRoute(location.pathname)
const refresh = () => {
  current = parseRoute(location.pathname)
  for (const l of listeners) l()
}
window.addEventListener('popstate', refresh)

export function navigate(route: Route, { replace = false } = {}) {
  const href = hrefOf(route)
  if (href === location.pathname) return
  if (replace) history.replaceState(null, '', href)
  else history.pushState(null, '', href)
  refresh()
}

export const getRoute = () => current

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}
