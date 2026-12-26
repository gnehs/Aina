/**
 * What waits for the person and what went wrong, in every project (docs/decisions/76), asked while the page
 * is in front: the number in the sidebar and the page of notifications show the same answer.
 */
import { useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import { reportFailure } from './feedback'
import { latest } from './latest'

const POLL_MS = 5000

export type Notices = Output<'notices.current'>
export type WaitingNotice = Notices['waiting'][number]
export type ErrorNotice = Notices['errors'][number]

type State = { readonly notices: Notices | null; readonly failed: boolean }

let state: State = { notices: null, failed: false }
const listeners = new Set<() => void>()
const set = (next: State) => {
  state = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const refreshNotices = latest(async () => {
  try {
    set({ notices: await api.call('notices.current', {}), failed: false })
  } catch {
    // What was there stays until the next answer.
    set({ ...state, failed: true })
  }
})

export function watchNotices(): () => void {
  const poll = () => {
    if (document.visibilityState === 'visible') void refreshNotices()
  }
  poll()
  const timer = setInterval(poll, POLL_MS)
  document.addEventListener('visibilitychange', poll)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', poll)
  }
}

export const useNotices = () => useSyncExternalStore(subscribe, () => state)

/** What a mark on the way to the page says: something waits, only something went wrong, or nothing. */
export const useNoticeMark = () =>
  useSyncExternalStore(subscribe, () =>
    state.notices?.waiting.length ? 'waiting' : state.notices?.errors.length ? 'errors' : null,
  )

/** "知道了": gone from the list at once, and from the person's other devices with their next look. */
export async function dismissNotices(items: readonly ErrorNotice[]) {
  const { notices } = state
  if (!notices) return
  set({ ...state, notices: { ...notices, errors: notices.errors.filter((e) => !items.includes(e)) } })
  const said = items.map(({ projectId, item, lastAt }) => ({ projectId, item, at: lastAt }))
  // As many as one request takes.
  for (let i = 0; i < said.length; i += 500) {
    await api.call('notices.dismiss', { items: said.slice(i, i + 500) }).catch(reportFailure)
  }
  await refreshNotices()
}
