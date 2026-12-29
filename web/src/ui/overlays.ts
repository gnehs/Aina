import { createMenuController } from '@ui-sdk/react/menu'
import { createPopoverController } from '@ui-sdk/react/popover'
import { useSyncExternalStore } from 'react'
import type { NodeId, ProjectId, RowKey } from '../domain'

/**
 * `page` is the menu of the node on screen: it leaves out what the page already offers, and names in place.
 * `page-add` adds to the project on screen, and opens what it made.
 * `icon`: the page has nowhere else to change the icon. `extra`: what the screen of its kind adds.
 */
export type RowMenuPayload = {
  key: RowKey
  mode: 'all' | 'add' | 'page' | 'page-add'
  icon?: boolean
  extra?: readonly MenuExtra[]
}
export type MenuExtra = { readonly icon: string; readonly label: string; run: () => void }

/**
 * Where the focus and what opens next belong once the menu of the details is done: its ⋯, or, when the drawer
 * that held it is gone, the button that opens the details.
 */
export const detailsOpener = () =>
  document.querySelector<HTMLElement>('[data-node-menu]') ??
  document.querySelector<HTMLElement>('[data-details-button]')

/** One menu and one icon picker serve every row; each trigger passes its row as the payload. */
export const rowMenu = createMenuController<RowMenuPayload>()
export const iconPicker = createPopoverController<{ key: RowKey; icon: string | null }>()

type Panels = {
  palette: boolean
  newProject: boolean
  history: boolean
  export: boolean
  link: boolean
  install: boolean
  drawer: boolean
  details: boolean
}
let panels: Panels = {
  palette: false,
  newProject: false,
  history: false,
  export: false,
  link: false,
  install: false,
  drawer: false,
  details: false,
}
const listeners = new Set<() => void>()

export function setPanel(name: keyof Panels, open: boolean) {
  if (panels[name] === open) return
  panels = { ...panels, [name]: open }
  tell()
}
const tell = () => {
  for (const l of listeners) l()
}

/** Whose history the panel shows: one node's, one file's, or the whole project's. Kept while the panel slides away. */
export type HistoryTarget = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId | null
  readonly file?: { readonly id: string; readonly name: string }
  /** What was done in the project's terminal, instead of changes to its content. */
  readonly about?: 'terminal'
}
let historyTarget: HistoryTarget | null = null

export function openHistory(target: HistoryTarget) {
  historyTarget = target
  setPanel('history', true)
}

export type ExportTarget = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly kind: 'sheet' | 'database' | 'doc'
  readonly name: string
}
let exportTarget: ExportTarget | null = null

export const canExport = (kind: string): kind is ExportTarget['kind'] =>
  kind === 'sheet' || kind === 'database' || kind === 'doc'

export function openExport(target: ExportTarget) {
  exportTarget = target
  setPanel('export', true)
}

/** One page. The whole project's link is in its settings. */
export type LinkTarget = { readonly projectId: ProjectId; readonly nodeId: NodeId; readonly name: string }
let linkTarget: LinkTarget | null = null

/** What a view link of its own can show the content of. */
export const canLink = (kind: string) => kind === 'sheet' || kind === 'database' || kind === 'doc'

export function openLink(target: LinkTarget) {
  linkTarget = target
  setPanel('link', true)
}

const afterwards: { details?: () => void; drawer?: () => void } = {}

/** Runs `next` once the panel is gone: closing hands focus back to its trigger, which would end a rename that had already started. */
function leave(panel: 'details' | 'drawer', next: () => void) {
  if (!panels[panel]) return next()
  afterwards[panel] = next
  setPanel(panel, false)
}
export function hasLeft(panel: 'details' | 'drawer') {
  const next = afterwards[panel]
  delete afterwards[panel]
  if (!next) return
  // What opens next returns the focus to whatever has it now. A menu that closed along with the drawer can
  // have left it on the page behind, so it goes to the button that opens the drawer or the panel.
  if (panel === 'drawer') document.querySelector<HTMLElement>('.sidebar-open, .crumb-switch')?.focus()
  next()
}

/** Beside the content there is no drawer to wait for. */
export const leaveDetails = (next: () => void) => leave('details', next)
/**
 * Off the sidebar that lies over the page, to what opens next: the phone's drawer, or on a wide screen the
 * panel under the project's name (the `drawer` panel is either).
 */
export const leaveDrawer = (next: () => void) => leave('drawer', next)

let arriving: (() => void) | undefined
/**
 * Runs `next` once the drawer or the panel is open and has taken the focus it takes: what `next` focuses
 * then keeps it.
 */
export function enterDrawer(next: () => void) {
  if (panels.drawer) return next()
  arriving = next
  setPanel('drawer', true)
}
export function hasArrived() {
  const next = arriving
  arriving = undefined
  next?.()
}

const wide = () => matchMedia('(min-width: 768px)').matches

/**
 * Where something just added is named. The panel is the sidebar and stays, so in the tree; the phone's
 * drawer closes, and the tree goes with it.
 */
export function nameAdded(next: (where: 'title' | 'tree') => void) {
  if (wide()) next('tree')
  else leave('drawer', () => next('title'))
}

/** For what takes over the screen. The phone's drawer stays under it; the panel would not come back right. */
export function leaveSwitcher(next: () => void) {
  if (wide()) leave('drawer', next)
  else next()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const usePanel = (name: keyof Panels): boolean => useSyncExternalStore(subscribe, () => panels[name])
export const useExportTarget = (): ExportTarget | null => useSyncExternalStore(subscribe, () => exportTarget)
export const useLinkTarget = (): LinkTarget | null => useSyncExternalStore(subscribe, () => linkTarget)
export const useHistoryTarget = (): HistoryTarget | null => useSyncExternalStore(subscribe, () => historyTarget)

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

export const usePinned = (): boolean => useSyncExternalStore(subscribe, () => pinned)

const AWAY_KEY = 'aina-sidebar-away'

/** Whether the person put the sidebar of a wide screen away. Remembered in this browser, apart from its width. */
let away = (() => {
  try {
    return localStorage.getItem(AWAY_KEY) === 'away'
  } catch {
    return false
  }
})()

export function setSidebarAway(next: boolean) {
  if (away === next) return
  // The button that was pressed goes with its side, so the focus goes to the one that undoes it.
  const held = document.activeElement?.closest('.split-sidebar, .sidebar-show, .switcher')
  away = next
  try {
    localStorage.setItem(AWAY_KEY, next ? 'away' : 'shown')
  } catch {
    // Storage can be blocked; it still goes away for this visit.
  }
  setPanel('drawer', false)
  for (const l of listeners) l()
  if (!held) return
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? '.sidebar-show' : '.sidebar-hide')?.focus())
}

export const toggleSidebar = () => setSidebarAway(!away)
export const useSidebarAway = (): boolean => useSyncExternalStore(subscribe, () => away)
