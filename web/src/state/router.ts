import { useSyncExternalStore } from 'react'
import { type NodeId, type ProjectId, type RestorePointId, TOOLS, type Tool } from '../domain'
import { formIn, type Place } from './leaving'
import { type ProjectSettingsAt, projectSettingsOfPath, projectSettingsPath } from './projectSettings'

export type Route =
  /** The home page: what waits for the person, their pins and what they opened last, in every project. */
  | { name: 'home' }
  /** `draft`: came by the address an agent hands out to have its draft turned on. */
  | { name: 'project'; projectId: ProjectId; draft?: true }
  | NodeRoute
  | ToolRoute
  | FilesRoute
  | { name: 'calendar'; projectId: ProjectId }
  /** The calendar of all projects, which is in none of them. */
  | { name: 'all-calendar' }
  /** What changed lately, in every project. */
  | { name: 'changes' }
  | AutomationRoute

/** `show`: came by a notification about that one, to have it open. */
export type AutomationRoute = { name: 'automation'; projectId: ProjectId; show?: string }

/** A project's terminal or browser. `show`: as of a node; only the browser has something to show. */
export type ToolRoute = { name: 'tool'; tool: Tool; projectId: ProjectId; show?: string }

/**
 * `tableId`: the table of a database to show. Left out: the one last looked at.
 * With `at`, the node as that restore point has it, whether or not it is in the tree now.
 * `ask`: came by the address an agent hands out to have that version of an app put live.
 * `show`: came by a notification: the tab of a browser to show, or the agent whose tab it is.
 * `row`: came by an address that leads to one row of a database, as an event in a subscribed calendar does.
 */
export type NodeRoute = {
  name: 'node'
  projectId: ProjectId
  nodeId: NodeId
  tableId?: string
  at?: RestorePointId
  ask?: number
  show?: string
  row?: string
}

/** A project's file library. `folder` is '' at the top; `fileId` is the file open in the preview. */
export type FilesRoute = {
  name: 'files'
  projectId: ProjectId
  folder: string
  trash: boolean
  fileId: string | null
}

export const filesRoute = (projectId: ProjectId, folder = '', more: Partial<FilesRoute> = {}): FilesRoute => ({
  name: 'files',
  projectId,
  folder,
  trash: false,
  fileId: null,
  ...more,
})

export const toolRoute = (projectId: ProjectId, tool: Tool, show?: string): ToolRoute => ({
  name: 'tool',
  tool,
  projectId,
  ...(show ? { show } : {}),
})
export const calendarRoute = (projectId: ProjectId): Route => ({ name: 'calendar', projectId })
export const allCalendarRoute: Route = { name: 'all-calendar' }
export const changesRoute: Route = { name: 'changes' }
export const automationRoute = (projectId: ProjectId): Route => ({ name: 'automation', projectId })

/**
 * The sections of the settings dialog. Each has an address, so links, reloads and the trip to an identity
 * service land on the right one. The dialog lies over the workspace: while it is open the address is the
 * section's, and `route` stays what was on screen.
 */
export const settingsPaths = {
  profile: '/settings',
  login: '/settings/login',
  devices: '/settings/devices',
  notifications: '/settings/notifications',
  agents: '/agents',
  secrets: '/settings/secrets',
  usage: '/settings/storage',
  about: '/settings/about',
  people: '/admin',
  general: '/admin/general',
  site: '/admin/login',
  address: '/admin/address',
  storage: '/admin/files',
  browser: '/admin/browser',
  terminal: '/admin/terminal',
  network: '/admin/network',
  other: '/admin/other',
} as const
export type SettingsSection = keyof typeof settingsPaths
/** The sections of the server, which only an admin has. */
export const isServerSection = (s: SettingsSection) => settingsPaths[s].startsWith('/admin')

const sectionOfPath = (path: string): SettingsSection | null =>
  (Object.keys(settingsPaths) as SettingsSection[]).find((s) => settingsPaths[s] === path) ?? null

export function parseRoute(path: string, search = ''): Route {
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'p' && parts[1]) {
    const projectId = parts[1] as ProjectId
    const query = new URLSearchParams(search)
    if (parts[2] === 'n' && parts[3]) {
      const tableId = query.get('table')
      const at = query.get('at')
      const ask = Number(query.get('ask'))
      const show = query.get('show')
      const row = query.get('row')
      return {
        name: 'node',
        projectId,
        nodeId: parts[3] as NodeId,
        ...(tableId ? { tableId } : {}),
        ...(at ? { at: at as RestorePointId } : {}),
        ...(Number.isInteger(ask) && ask > 0 ? { ask } : {}),
        ...(show ? { show } : {}),
        ...(row ? { row } : {}),
      }
    }
    if (parts[2] === 'files') {
      return filesRoute(projectId, parts.slice(3).join('/'), {
        trash: query.has('trash'),
        fileId: query.get('file'),
      })
    }
    const tool = TOOLS.find((t) => t === parts[2])
    if (tool) return toolRoute(projectId, tool, query.get('show') ?? undefined)
    if (parts[2] === 'calendar') return calendarRoute(projectId)
    if (parts[2] === 'automation') {
      const show = query.get('show')
      return { name: 'automation', projectId, ...(show ? { show } : {}) }
    }
    return { name: 'project', projectId, ...(query.has('draft') ? { draft: true } : {}) }
  }
  if (parts[0] === 'calendar' && parts.length === 1) return allCalendarRoute
  if (parts[0] === 'changes' && parts.length === 1) return changesRoute
  // The page of notifications that the home page took the place of (docs/decisions/90).
  if (parts[0] === 'notices' && parts.length === 1) {
    return new URLSearchParams(search).get('tab') === 'changes' ? changesRoute : { name: 'home' }
  }
  return { name: 'home' }
}

/** The project a place is in; none for home and for what spans all projects. */
export const projectOfRoute = (route: Route): ProjectId | undefined =>
  'projectId' in route ? route.projectId : undefined

/**
 * A view link's own address, `/share#<secret>`. Everything after the `#` stays in the browser, so the secret
 * and the page being read are in no server's log and in no Referer.
 */
export const sharePath = '/share'
let shared: { readonly secret: string; readonly projectId: ProjectId } | null = null

/** The secret in the address, and what of a page follows it. */
function partsOfLink(hash = location.hash): { secret: string; page: string } {
  const [, secret = '', page = ''] = /^#([^/?]*)(.*)$/s.exec(hash) ?? []
  return { secret, page }
}
export const secretInAddress = () => partsOfLink().secret

/** From here on, addresses are the link's: pages of the one project it shows, after its secret. */
export function followLink(secret: string, projectId: ProjectId) {
  shared = { secret, projectId }
  refresh()
}

function readAddress(): Route {
  if (!shared) {
    const route = parseRoute(location.pathname, location.search)
    // An address from before says where it leads now, without becoming a step of its own.
    if (/^\/notices\/?$/.test(location.pathname)) history.replaceState(history.state, '', pathOf(route))
    return route
  }
  return pageOfLink(shared.projectId, partsOfLink().page)
}

function pageOfLink(projectId: ProjectId, page: string): Route {
  const [path = '', search = ''] = page.split('?')
  return parseRoute(`/p/${encodeURIComponent(projectId)}${path}`, search)
}

export function hrefOf(route: Route): string {
  if (!shared) return pathOf(route)
  const page = pathOf(route).slice(`/p/${encodeURIComponent(shared.projectId)}`.length)
  return `${sharePath}#${shared.secret}${page}`
}

/**
 * Where a link written in a doc leads. Through a view link, one to a page of the project leads to that page
 * as the link shows it; the server has already made plain text of those to pages it does not show.
 */
export function hrefWritten(href: string): string {
  if (!shared) return href
  try {
    const { pathname, search } = new URL(href, location.origin)
    const route = parseRoute(pathname, search)
    if (route.name !== 'node' || route.projectId !== shared.projectId) return href
    const { at: _, ...page } = route
    return hrefOf(page)
  } catch {
    return href
  }
}

function pathOf(route: Route): string {
  switch (route.name) {
    case 'home':
      return '/'
    case 'all-calendar':
      return '/calendar'
    case 'changes':
      return '/changes'
    case 'project':
      return `/p/${encodeURIComponent(route.projectId)}${route.draft ? '?draft' : ''}`
    case 'node': {
      const query = new URLSearchParams({
        ...(route.tableId ? { table: route.tableId } : {}),
        ...(route.at ? { at: route.at } : {}),
        ...(route.ask ? { ask: String(route.ask) } : {}),
        ...(route.show ? { show: route.show } : {}),
        ...(route.row ? { row: route.row } : {}),
      }).toString()
      return `/p/${encodeURIComponent(route.projectId)}/n/${encodeURIComponent(route.nodeId)}${query && `?${query}`}`
    }
    case 'tool':
      return `/p/${encodeURIComponent(route.projectId)}/${route.tool}${route.show ? `?show=${encodeURIComponent(route.show)}` : ''}`
    case 'calendar':
      return `/p/${encodeURIComponent(route.projectId)}/calendar`
    case 'automation':
      return `/p/${encodeURIComponent(route.projectId)}/automation${route.show ? `?show=${encodeURIComponent(route.show)}` : ''}`
    case 'files': {
      const path = ['p', route.projectId, 'files', ...route.folder.split('/').filter(Boolean)]
      const query = route.trash ? '?trash' : route.fileId ? `?file=${encodeURIComponent(route.fileId)}` : ''
      return `/${path.map(encodeURIComponent).join('/')}${query}`
    }
  }
}

/** What a dialog with an address of its own shows: the account's settings, or one project's. */
type Overlay =
  { readonly of: 'account'; readonly section: SettingsSection } | ({ readonly of: 'project' } & ProjectSettingsAt)

const pathOfOverlay = (o: Overlay) => (o.of === 'account' ? settingsPaths[o.section] : projectSettingsPath(o))

function overlayOfPath(path: string): Overlay | null {
  const section = sectionOfPath(path)
  if (section) return { of: 'account', section }
  const at = projectSettingsOfPath(path)
  return at && { of: 'project', ...at }
}

/** The list of a dialog's sections has the address of the first one. */
const firstOf = (o: Overlay): Overlay =>
  o.of === 'account' ? { of: 'account', section: 'profile' } : { ...o, section: 'general' }
const isFirst = (o: Overlay) => pathOfOverlay(o) === pathOfOverlay(firstOf(o))

/** Marks the history entry the dialog added, so closing it goes back to the one before. */
const OPENED_HERE = 'settings'
/**
 * Where there is no room for the list of sections beside one of them, the list is a step of its own, at the
 * address of the first section. These mark the step after it: over a list the dialog opened, or over one that
 * was the page's own address.
 */
const PAST_LIST = 'settings/section'
const PAST_LIST_ALONE = 'settings/section-alone'

function isListOfSections(o: Overlay | null): boolean {
  return o !== null && isFirst(o) && history.state !== PAST_LIST && history.state !== PAST_LIST_ALONE
}

const listeners = new Set<() => void>()
let overlay = overlayOfPath(location.pathname)
let listed = isListOfSections(overlay)
let current = readAddress()
const notify = () => {
  for (const l of listeners) l()
}
/**
 * Going back takes a moment, and until then the page still looks as it did. A second press in that time
 * must not go back once more.
 */
let goingBack = false
function goBack(steps = 1) {
  if (goingBack) return
  goingBack = true
  history.go(-steps)
}
type Shown = { readonly overlay: Overlay | null; readonly route: Route }
/** What the address asks for. A view link has no settings: its own addresses are all after the `#`. */
const inAddress = (): Shown => {
  const over = overlayOfPath(location.pathname)
  return { overlay: over, route: over === null ? readAddress() : current }
}
/** The state of the history entry on screen. */
let mark: unknown = history.state
/** A person agreed to lose what they filled in, and the way they were going has yet to be gone. */
let agreed = false
const refresh = () => {
  goingBack = false
  agreed = false
  mark = history.state
  const shown = inAddress()
  overlay = shown.overlay
  listed = isListOfSections(overlay)
  current = shown.route
  notify()
}

/** A page without what is only said once on it, which it stays the same page after. */
const pageOf = ({ show: _, ask: __, draft: ___, ...page }: Route & { show?: string; ask?: number; draft?: true }) =>
  hrefOf(page as Route)

/** What going there takes off the screen. */
const takes = (to: Shown): Place[] => [
  ...(overlay && (!to.overlay || pathOfOverlay(to.overlay) !== pathOfOverlay(overlay)) ? (['settings'] as const) : []),
  ...(pageOf(to.route) !== pageOf(current) ? (['page'] as const) : []),
]

/** Every way a person goes somewhere else comes through here, for a form that is not saved to ask first. */
function leaveFor(to: Shown, go: () => void) {
  const form = agreed ? undefined : formIn(takes(to))
  if (!form) return go()
  form.ask(() => {
    agreed = true
    go()
    // Going back is over once the browser says so.
    if (!goingBack) agreed = false
  })
}

window.addEventListener('popstate', () => {
  const to = inAddress()
  const form = agreed ? undefined : formIn(takes(to))
  if (!form) return refresh()
  // The browser has gone already. What is on screen gets its address back until the person has answered.
  history.pushState(mark, '', overlay ? pathOfOverlay(overlay) : hrefOf(current))
  form.ask(() => {
    agreed = true
    goBack()
  })
})

export function navigate(route: Route, { replace = false } = {}) {
  // A correction of what is under the dialog, such as the first project for "home", does not close it.
  if (replace && overlay !== null) {
    current = route
    notify()
    return
  }
  const href = hrefOf(route)
  if (href === location.pathname + location.search + (shared ? location.hash : '')) return
  // A correction is nobody's choice, and what it corrects is gone.
  if (replace) {
    history.replaceState(null, '', href)
    return refresh()
  }
  leaveFor({ overlay: null, route }, () => {
    history.pushState(null, '', href)
    refresh()
  })
}

/**
 * Where an app's frame was when the person left from inside it, kept with that step of the history, so that
 * going back goes there.
 */
export function keepAppPage(path: string) {
  if (history.state === null || keptAppPage() !== null) history.replaceState({ appPage: path }, '')
}
export function keptAppPage(): string | null {
  const state: unknown = history.state
  return typeof state === 'object' && state !== null && 'appPage' in state && typeof state.appPage === 'string'
    ? state.appPage
    : null
}

/** What a handed-out address asked for has been answered here, so the page stops speaking of it. */
export function linkAnswered() {
  if (current.name === 'node' && (current.ask || current.show)) {
    const { ask: _, show: __, ...page } = current
    navigate(page, { replace: true })
  } else if (current.name === 'tool' && current.show) {
    navigate(toolRoute(current.projectId, current.tool), { replace: true })
  } else if (current.name === 'automation' && current.show) {
    navigate(automationRoute(current.projectId), { replace: true })
  } else if (current.name === 'project' && current.draft) {
    navigate({ name: 'project', projectId: current.projectId }, { replace: true })
  }
}

const PREVIEW_HERE = 'file'

/** The preview is a step of its own, so Back (and a phone's back gesture) closes it. */
export function openFile(route: FilesRoute, fileId: string) {
  const href = hrefOf({ ...route, fileId })
  if (route.fileId === null) history.pushState(PREVIEW_HERE, '', href)
  // Going to the next file is not a step to go back through.
  else history.replaceState(history.state, '', href)
  refresh()
}

export function closeFile(route: FilesRoute) {
  if (history.state === PREVIEW_HERE) goBack()
  else navigate({ ...route, fileId: null }, { replace: true })
}

/** From the list of sections to one of them, so that Back returns to the list. */
function enterOverlay(to: Overlay) {
  leaveFor({ overlay: to, route: current }, () => {
    history.pushState(history.state === OPENED_HERE ? PAST_LIST : PAST_LIST_ALONE, '', pathOfOverlay(to))
    refresh()
  })
}

function openOverlay(to: Overlay) {
  const path = pathOfOverlay(to)
  if (overlay && pathOfOverlay(overlay) === path) return
  leaveFor({ overlay: to, route: current }, () => {
    // Moving between sections is not a step to go back through.
    if (overlay !== null) history.replaceState(history.state, '', path)
    else history.pushState(OPENED_HERE, '', path)
    refresh()
  })
}

export const enterSettings = (section: SettingsSection) => enterOverlay({ of: 'account', section })
export const openSettings = (section: SettingsSection) => openOverlay({ of: 'account', section })
export const enterProjectSettings = (at: ProjectSettingsAt) => enterOverlay({ of: 'project', ...at })
export const openProjectSettings = (at: ProjectSettingsAt) => openOverlay({ of: 'project', ...at })

export function backToSettingsList() {
  if (!overlay) return
  const list = firstOf(overlay)
  leaveFor({ overlay: list, route: current }, () => {
    if (history.state === PAST_LIST || history.state === PAST_LIST_ALONE) return goBack()
    history.replaceState(history.state, '', pathOfOverlay(list))
    refresh()
  })
}

export function closeSettings() {
  if (overlay !== null) leaveFor({ overlay: null, route: current }, settingsGone)
}

/** What the settings are about is gone, or not this person's any more: they close, whatever was filled in. */
export function settingsGone() {
  if (overlay === null) return
  agreed = true
  if (history.state === OPENED_HERE) goBack()
  else if (history.state === PAST_LIST) goBack(2)
  else {
    history.replaceState(null, '', hrefOf(current))
    refresh()
  }
}

/**
 * The project was deleted or left from here, and is gone from the list: its settings close, and a page of it
 * under them, or of the dialog's own address, gives way to home.
 */
export function leaveProject(projectId: ProjectId) {
  // Closing may be on its way already, the project having gone from the list.
  if (goingBack) return void window.addEventListener('popstate', () => leaveProject(projectId), { once: true })
  if (projectOfRoute(current) === projectId) {
    history.replaceState(null, '', '/')
    refresh()
  } else if (overlay?.of === 'project' && overlay.projectId === projectId) settingsGone()
}

/**
 * Shows a link to somewhere on this Aina in place, as pressing its way there would. false for every
 * other address, which the caller opens like any link. Through a view link, only its own pages are here:
 * settings and other projects are for people who log in.
 */
export function openHere(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false
  const url = new URL(href, location.origin)
  if (shared) {
    const { secret, page } = partsOfLink(url.hash)
    if (url.pathname !== sharePath || secret !== shared.secret) return false
    navigate(pageOfLink(shared.projectId, page))
    return true
  }
  const to = overlayOfPath(url.pathname)
  if (to !== null) openOverlay(to)
  else {
    const page = parseRoute(url.pathname, url.search)
    const home = (url.pathname === '/' && !url.search) || url.pathname === '/notices'
    if (page.name === 'home' && !home) return false
    navigate(page)
  }
  return true
}

export const getRoute = () => current

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => current)
}

/** The open section of the account's settings, or null while they are closed. */
export function useSettingsSection(): SettingsSection | null {
  return useSyncExternalStore(subscribe, () => (overlay?.of === 'account' ? overlay.section : null))
}

/** Whose settings are open and at which section, or null while no project's are. */
export function useProjectSettings(): ProjectSettingsAt | null {
  return useSyncExternalStore(subscribe, () => (overlay?.of === 'project' ? overlay : null))
}

/** Whether the address is the list of sections itself, for screens that show it on its own. */
export function useSettingsListed(): boolean {
  return useSyncExternalStore(subscribe, () => listed)
}
