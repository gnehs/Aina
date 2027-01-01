/**
 * One app node as the main area and the details column both see it: what the server says of it, and
 * which version the person chose to preview. What the server said is kept for coming back, and read again
 * then; the choice lasts while either of them shows the node, so coming back starts at the live version.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { failureOf } from '../../../api/failure'
import { can, isReadOnly, type NodeId, type Project, type ProjectId } from '../../../domain'
import { useRoute } from '../../../state/router'
import { useWorkspace } from '../../../state/workspace'

export type App = Output<'apps.get'>
/** The way back to before the last newer version, with the data. */
export type Rewind = NonNullable<App['rewind']>
export type Version = App['versions'][number]
export type Connections = Output<'apps.connections'>
export type Connection = Connections['connections'][number]

export type Page = 'access' | 'reach' | 'versions' | 'automation' | 'trigger' | 'dev' | 'errors'
/** Where a page's way back leads. */
export const pageAbove = (page: Page): Page | null =>
  page === 'errors' ? 'dev' : page === 'trigger' ? 'automation' : null

const POLL_MS = 4000
const BUILDING_POLL_MS = 1000

type State = {
  readonly app: App | null
  /** null until it is read, and for an app that connects to nothing. */
  readonly connections: Connections | null
  readonly failed: boolean
  readonly preview: string | null
  /** The person has just put the first version live, and hears who can open it. */
  readonly firstLive: boolean
  /** The page of its details that is shown. null: the first one. */
  readonly page: Page | null
  /** The automation the page 'trigger' is about. It stays when that page closes, for the way back to find its line. */
  readonly trigger: string | null
  /** The dialog that says how to add it to a home screen is open (InstallApp.tsx). */
  readonly installing: boolean
  /** What they are asked about going back to, with the data (Rewind.tsx). It stays that one while they decide. */
  readonly rewinding: Pick<Rewind, 'point' | 'number'> | null
  /** The restore point whose bar about what was written was closed. Remembered in this browser. */
  readonly leftAlone: string | null
}

/** Whether a bar was closed is this browser's to remember, and storage can be blocked. */
const leftKey = (nodeId: NodeId) => `aina-rewind-left-${nodeId}`
const leftIn = (nodeId: NodeId) => {
  try {
    return localStorage.getItem(leftKey(nodeId))
  } catch {
    return null
  }
}

function createStore(projectId: ProjectId, nodeId: NodeId) {
  let state: State = {
    ...{ app: null, connections: null, failed: false, preview: null },
    ...{ firstLive: false, page: null, trigger: null, installing: false, rewinding: null, leftAlone: leftIn(nodeId) },
  }
  const listeners = new Set<() => void>()
  let latest = 0
  /** What its page opens with. Another page asked for it, and what that one shows goes when it closes. */
  let first: Partial<Pick<State, 'preview' | 'page' | 'trigger'>> = {}
  /** The page about to open was asked for by a press that names its control, which takes the focus there. */
  let aimed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const set = (next: Partial<State>) => {
    state = { ...state, ...next }
    for (const l of listeners) l()
  }
  const load = async () => {
    const mine = ++latest
    try {
      const app = await api.call('apps.get', { projectId, nodeId })
      const connections = app.connects ? await api.call('apps.connections', { projectId, nodeId }) : null
      if (mine === latest) set({ app, connections, failed: false })
    } catch (error) {
      if (mine === latest) set({ failed: true, app: failureOf(error).code === 'not_found' ? null : state.app })
    }
  }
  /** Asked again every few seconds while the page is visible, and sooner while it builds. */
  const tick = async () => {
    clearTimeout(timer)
    if (document.visibilityState === 'visible') await load()
    clearTimeout(timer)
    if (listeners.size) timer = setTimeout(() => void tick(), state.app?.building ? BUILDING_POLL_MS : POLL_MS)
  }
  const wake = () => void tick()

  return {
    projectId,
    nodeId,
    load,
    get: () => state,
    show: (preview: string | null) => set({ preview }),
    aim() {
      aimed = true
    },
    takeAim() {
      const was = aimed
      aimed = false
      return was
    },
    openWith(next: typeof first) {
      first = next
    },
    say: (next: Partial<Omit<State, 'app' | 'connections' | 'failed' | 'preview' | 'leftAlone'>>) => set(next),
    leaveAlone(point: string) {
      try {
        localStorage.setItem(leftKey(nodeId), point)
      } catch {
        // Closed for this visit all the same.
      }
      set({ leftAlone: point })
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        // What failed before anyone looked is asked again now.
        state = { ...state, failed: false, ...first }
        first = {}
        document.addEventListener('visibilitychange', wake)
        window.addEventListener('focus', wake)
        wake()
      }
      return () => {
        listeners.delete(listener)
        // React takes a subscription away and puts it back within one task.
        queueMicrotask(() => {
          if (listeners.size) return
          clearTimeout(timer)
          document.removeEventListener('visibilitychange', wake)
          window.removeEventListener('focus', wake)
          state = { ...state, preview: null, firstLive: false, page: null, installing: false, rewinding: null }
        })
      }
    },
  }
}
export type AppStore = ReturnType<typeof createStore>

const stores = new Map<string, AppStore>()
export function storeOf(projectId: ProjectId, nodeId: NodeId): AppStore {
  const key = `${projectId}/${nodeId}`
  const found = stores.get(key)
  if (found) return found
  const store = createStore(projectId, nodeId)
  stores.set(key, store)
  return store
}

/** Reads an app that will most likely be opened next. */
export function ahead(projectId: ProjectId, nodeId: NodeId) {
  const store = storeOf(projectId, nodeId)
  if (!store.get().app) void store.load()
}

export type Opened = {
  readonly store: AppStore
  readonly project: Project
  readonly developer: boolean
  readonly owner: boolean
}

/** The app node the address names, and what this person may do with it. */
export function useOpened(): Opened | null {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  const projectId = project?.id
  const nodeId = route.name === 'node' ? route.nodeId : null
  const store = useMemo(() => (projectId && nodeId ? storeOf(projectId, nodeId) : null), [projectId, nodeId])
  if (!project || !store) return null
  return {
    store,
    project,
    developer: can(project, 'develop'),
    owner: can(project, 'owner') && !isReadOnly(project),
  }
}

export function useAppState(store: AppStore) {
  const state = useSyncExternalStore(store.subscribe, store.get)
  const preview = state.app?.versions.find((v) => v.buildId === state.preview) ?? null
  return { ...state, preview }
}
