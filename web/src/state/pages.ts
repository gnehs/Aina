import { useSyncExternalStore } from 'react'

/**
 * The account pages (/settings, /admin) sit beside the workspace, not inside it, so they keep their
 * own small route instead of widening the workspace's Route. Moving between them goes through
 * history and a popstate, which the workspace router listens to as well.
 */
export type AccountPage = 'settings' | 'admin' | 'agents'

const pages: readonly AccountPage[] = ['settings', 'admin', 'agents']
const pageOf = (path: string): AccountPage | null => pages.find((p) => path === `/${p}`) ?? null

let current = pageOf(location.pathname)
const listeners = new Set<() => void>()
window.addEventListener('popstate', () => {
  current = pageOf(location.pathname)
  for (const l of listeners) l()
})

/** Opens an account page, or with null goes back to the workspace. */
export function openPage(page: AccountPage | null) {
  const href = page ? `/${page}` : '/'
  if (href === location.pathname) return
  history.pushState(null, '', href)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function useAccountPage(): AccountPage | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}
