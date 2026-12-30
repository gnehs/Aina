import { useSyncExternalStore } from 'react'
import { readThroughLink } from '../api/address'
import { onBusy, patiently } from '../api/busy'
import { ApiError, type ApiFailure, api } from '../api/client'
import type { Output } from '../api/contract'
import { failureOf, notify, takeBack } from './feedback'
import { followLink, secretInAddress } from './router'
import { workspace } from './workspace'

type Shared = Output<'shared.get'>
/** `closed` is every link that shows nothing: turned off, never made, or its page is gone. The server says no more. */
export type LinkState =
  | { readonly status: 'opening' | 'closed' | 'offline' }
  | { readonly status: 'busy'; readonly why: string }
  | { readonly status: 'open'; readonly root: Shared['root']; readonly library: boolean }

let state: LinkState = { status: 'opening' }
const listeners = new Set<() => void>()
const set = (next: LinkState) => {
  state = next
  for (const l of listeners) l()
}

/** Trades the secret for a cookie. It is sent in a body, once, and from then on the cookie is what counts. */
async function trade(secret: string): Promise<{ linkId: string; shared: Shared }> {
  let answer: { ok: true; value: { linkId: string; shared: Shared } } | { ok: false; error: ApiFailure }
  try {
    const res = await patiently('/api/shared/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ secret }),
    })
    answer = await res.json()
  } catch {
    throw new ApiError({ code: 'network', message: 'network' })
  }
  if (!answer.ok) throw new ApiError(answer.error)
  return answer.value
}

let shown = ''
function show(shared: Shared) {
  const next = JSON.stringify(shared)
  if (next !== shown) {
    shown = next
    workspace.showShared(shared)
  }
  if (state.status !== 'open' || state.root !== shared.root || state.library !== shared.library)
    set({ status: 'open', root: shared.root, library: shared.library })
}

const isClosed = (error: unknown) => {
  const { code } = failureOf(error)
  return code === 'not_found' || code === 'invalid'
}

const BUSY = 'link busy'
/** Before the link is open there is only this to show; from then on what is on the screen stays there. */
const wait = (why: string | null) => {
  takeBack(BUSY)
  if (state.status === 'open' && why !== null) notify(why, { id: BUSY, type: 'info', duration: Infinity })
  if (state.status === 'opening' || state.status === 'busy')
    set(why === null ? { status: 'opening' } : { status: 'busy', why })
}

export async function openLink() {
  onBusy(wait)
  if (state.status !== 'offline') set({ status: 'opening' })
  const secret = secretInAddress()
  try {
    const { linkId, shared } = await trade(secret)
    readThroughLink(linkId)
    show(shared)
    followLink(secret, shared.projectId)
  } catch (error) {
    set({ status: isClosed(error) ? 'closed' : 'offline' })
  }
}

/** Asks every few seconds whether the link still stands, so closing it also ends what is being read. */
export function watchLink(projectId: Shared['projectId']): () => void {
  let asking = false
  const ask = () => {
    if (asking || document.visibilityState !== 'visible') return
    asking = true
    api
      .call('shared.get', { projectId })
      .then(show, (error) => {
        if (isClosed(error)) set({ status: 'closed' })
      })
      .finally(() => {
        asking = false
      })
  }
  // What the page shows is read again when this says that something was written.
  const timer = setInterval(ask, 2000)
  document.addEventListener('visibilitychange', ask)
  // Another link put in this tab's address changes only what follows the "#", which loads nothing by itself.
  const secret = secretInAddress()
  const moved = () => {
    if (secretInAddress() !== secret) location.reload()
  }
  window.addEventListener('hashchange', moved)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', ask)
    window.removeEventListener('hashchange', moved)
  }
}

export const useLink = (): LinkState =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
