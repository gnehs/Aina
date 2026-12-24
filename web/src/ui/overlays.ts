import { createMenuController } from '@ui-sdk/react/menu'
import { createPopoverController } from '@ui-sdk/react/popover'
import { useSyncExternalStore } from 'react'
import type { NodeId, ProjectId, RowKey } from '../domain'

/**
 * `page` is the menu of the node on screen: it leaves out what the page already offers, and names in place.
 * `page-add` adds to the project on screen, and opens what it made.
 */
export type RowMenuPayload = { key: RowKey; mode: 'all' | 'add' | 'page' | 'page-add' }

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
  share: boolean
  deleteProject: boolean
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
  share: false,
  deleteProject: false,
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

/** `nodeId` null: the whole project. */
export type LinkTarget = { readonly projectId: ProjectId; readonly nodeId: NodeId | null; readonly name: string }
let linkTarget: LinkTarget | null = null

/** What a view link of its own can show the content of. */
export const canLink = (kind: string) => kind === 'sheet' || kind === 'database' || kind === 'doc'

export function openLink(target: LinkTarget) {
  linkTarget = target
  setPanel('link', true)
}

/** The project that 成員與分享 or the question about deleting is about, whatever page is on screen. */
let shareTarget: ProjectId | null = null
let deleteTarget: ProjectId | null = null

export function openShare(projectId: ProjectId) {
  shareTarget = projectId
  panels = { ...panels, share: true }
  tell()
}

export function openDeleteProject(projectId: ProjectId) {
  deleteTarget = projectId
  panels = { ...panels, deleteProject: true }
  tell()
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
  next?.()
}

/** Beside the content there is no drawer to wait for. */
export const leaveDetails = (next: () => void) => leave('details', next)
/** Off the phone's sidebar to the page behind it. `next` is told where a name can then be typed: the tree is gone with the drawer. */
export const leaveDrawer = (next: (where: 'title' | 'tree') => void) =>
  leave('drawer', () => next(matchMedia('(min-width: 768px)').matches ? 'tree' : 'title'))

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const usePanel = (name: keyof Panels): boolean => useSyncExternalStore(subscribe, () => panels[name])
export const useShareTarget = (): ProjectId | null => useSyncExternalStore(subscribe, () => shareTarget)
export const useDeleteTarget = (): ProjectId | null => useSyncExternalStore(subscribe, () => deleteTarget)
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
