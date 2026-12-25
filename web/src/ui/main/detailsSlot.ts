/**
 * What the screen of a node's own kind gives the shell around the details: a page that is under the first one,
 * and entries for the node's menu. The kind's editor gives them, being on the screen whenever either is needed,
 * so a page's title is there as soon as the column or the drawer is.
 */
import { useLayoutEffect, useSyncExternalStore } from 'react'
import type { MenuExtra } from '../overlays'

/** `id`: another one takes the focus to the way back. `back`: what that button is called. */
export type DetailsPage = { readonly id: string; readonly title: string; readonly back: string; onBack: () => void }

function slot<T>(empty: T) {
  let held = empty
  const listeners = new Set<() => void>()
  const set = (next: T) => {
    held = next
    for (const l of listeners) l()
  }
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return {
    useGive(value: T) {
      // biome-ignore lint/correctness/useExhaustiveDependencies: the slot itself never changes
      useLayoutEffect(() => {
        set(value)
        return () => set(empty)
      }, [value])
    },
    useGiven: (): T => useSyncExternalStore(subscribe, () => held),
  }
}

const page = slot<DetailsPage | null>(null)
const menu = slot<readonly MenuExtra[]>([])

/** Both take a value that stays the same object until it changes. */
export const useGiveDetailsPage = page.useGive
export const useDetailsPage = page.useGiven
export const useGiveMenuExtras = menu.useGive
export const useMenuExtras = menu.useGiven
