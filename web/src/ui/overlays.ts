import { createMenuController } from '@ui-sdk/react/menu'
import { createPopoverController } from '@ui-sdk/react/popover'
import { useSyncExternalStore } from 'react'
import type { NodeId } from '../domain'

export type RowMenuPayload = { key: string; mode: 'all' | 'add' }

/** One menu and one icon picker serve every row; each trigger passes its row as the payload. */
export const rowMenu = createMenuController<RowMenuPayload>()
export const emojiPicker = createPopoverController<{ id: NodeId }>()

type Panels = { palette: boolean; newProject: boolean; timeMachine: boolean; drawer: boolean; devices: boolean }
let panels: Panels = { palette: false, newProject: false, timeMachine: false, drawer: false, devices: false }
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
