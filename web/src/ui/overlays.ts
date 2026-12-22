import { createMenuController } from '@ui-sdk/react/menu'
import { createPopoverController } from '@ui-sdk/react/popover'
import { useSyncExternalStore } from 'react'
import type { NodeId } from '../domain'

export type RowMenuPayload = { key: string; mode: 'all' | 'add' }

/** One menu and one icon picker serve every row; each trigger passes its row as the payload. */
export const rowMenu = createMenuController<RowMenuPayload>()
export const emojiPicker = createPopoverController<{ id: NodeId }>()

type Panels = {
  palette: boolean
  newProject: boolean
  timeMachine: boolean
  drawer: boolean
  devices: boolean
  details: boolean
}
let panels: Panels = {
  palette: false,
  newProject: false,
  timeMachine: false,
  drawer: false,
  devices: false,
  details: false,
}
const listeners = new Set<() => void>()

export function setPanel(name: keyof Panels, open: boolean) {
  if (panels[name] === open) return
  panels = { ...panels, [name]: open }
  for (const l of listeners) l()
}

export function usePanel(name: keyof Panels): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => panels[name],
  )
}

const PINNED_KEY = 'aina-details'

/** Whether the details column is open beside the content. Remembered in this browser; closed at first. */
let pinned = (() => {
  try {
    return localStorage.getItem(PINNED_KEY) === 'open'
  } catch {
    return false
  }
})()

export function setPinned(open: boolean) {
  if (pinned === open) return
  pinned = open
  try {
    localStorage.setItem(PINNED_KEY, open ? 'open' : 'closed')
  } catch {
    // Storage can be blocked; the column still opens for this visit.
  }
  for (const l of listeners) l()
}

export function usePinned(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pinned,
  )
}
