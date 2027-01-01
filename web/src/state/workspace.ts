import { useEffect, useSyncExternalStore } from 'react'
import type { Opening } from '../../../server/src/actions/starters'
import type { Rev } from '../../../server/src/core/ids'
import type { SampleKind } from '../../../server/src/core/starters'
import { ApiError, actAs, api, onSignedOut } from '../api/client'
import type { ChangeReceipt, Input, Output } from '../api/contract'
import {
  type AgentAccess,
  childrenOf,
  descendantIds,
  type Me,
  type NodeId,
  type NodeKind,
  nodeFromWire,
  type Project,
  type ProjectId,
  parseKey,
  positionAfter,
  type RestorePointId,
  type RowKey,
  type Section,
  type SectionId,
  type TreeNode,
} from '../domain'
import { language } from '../language'
import { text } from '../text'
import { actorName, failureOf, notify, reportFailure, takeBack } from './feedback'
import { latest } from './latest'
import { getRoute, navigate, projectOfRoute } from './router'
import {
  created,
  endOf,
  type Listing,
  type ListWrite,
  moved,
  removed,
  renamed,
  reordered,
  sectionIds,
} from './sections'
import { anyUnsaved } from './unsaved'

type Apply = (nodes: readonly TreeNode[]) => readonly TreeNode[]
/**
 * One project's tree as last read, with the basis every write to it must carry. `nodes` is what is on the
 * screen: what the server `said`, with the writes it has not answered yet done to it.
 */
export type TreeState =
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready'
      readonly basis: number
      readonly nodes: readonly TreeNode[]
      readonly said: readonly TreeNode[]
      readonly unanswered: readonly Apply[]
    }
  | { readonly status: 'missing' }
  | { readonly status: 'failed' }

export type WorkspaceState = {
  readonly status: 'booting' | 'signed-out' | 'offline' | 'ready'
  /** Set when a login that was working stopped, so the login page can say why. */
  readonly expired: boolean
  /** Opened from a view link: nobody is logged in, and there is one project, as much of it as the link shows. */
  readonly guest: boolean
  /** Known a moment before `ready`, while the projects are still being read. */
  readonly me: Me | null
  /** The picture each person and AI partner has now, where it may differ from what came with a name. */
  readonly faces: Readonly<Record<string, string | null>>
  readonly projects: readonly Project[]
  /** The person's own sections of the sidebar, in their order. */
  readonly sections: readonly Section[]
  /** Sections folded away in the sidebar, by the server's ids. Kept on this device. */
  readonly foldedSections: readonly string[]
  /** The section whose name is being typed; `new`: one that is not made until it has a name. */
  readonly namingSection: SectionId | 'new' | null
  readonly trees: Readonly<Record<string, TreeState>>
  /**
   * By project: moves with any write in it. What shows a page's content reads it again when this does. By node, for
   * a page that is watched (`watchNode`): with any write in that page.
   */
  readonly clocks: Readonly<Record<string, number>>
  /** Row keys (`p:<id>` or `n:<id>`) open in the sidebar. Kept on this device. */
  readonly expanded: readonly string[]
  /** The project or node whose name is being edited in place, and where. */
  /** `isNew`: made a moment ago, so what is typed after its name goes in it. */
  readonly renaming: { readonly key: RowKey; readonly where: 'tree' | 'title'; readonly isNew: boolean } | null
  /** Bumps after every write, so open lists of changes and restore points read again. */
  readonly revision: number
  /** A block to scroll to once its doc is open, from a search hit. */
  readonly jump: { readonly nodeId: NodeId; readonly blockId: string; readonly tableId?: string } | null
}

const WATCH_MS = 2000
const EXPANDED_KEY = 'aina-expanded'
const FOLDED_KEY = 'aina-folded-sections'
/** Without it every branch starts closed and every section open, which is fine. */
const readKept = (key: string): string[] => {
  try {
    const raw = localStorage.getItem(key)
    if (raw) return JSON.parse(raw) as string[]
  } catch {
    // As if nothing was kept.
  }
  return []
}

let state: WorkspaceState = {
  status: 'booting',
  expired: false,
  guest: false,
  me: null,
  faces: {},
  projects: [],
  sections: [],
  foldedSections: readKept(FOLDED_KEY),
  namingSection: null,
  trees: {},
  clocks: {},
  expanded: readKept(EXPANDED_KEY),
  renaming: null,
  revision: 0,
  jump: null,
}
const listeners = new Set<() => void>()
const keep = (key: string, open: readonly string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(open))
  } catch {
    // Losing what is open on reload is acceptable.
  }
}
function set(patch: Partial<WorkspaceState> | ((s: WorkspaceState) => Partial<WorkspaceState>)) {
  const prev = state
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  if (state.expanded !== prev.expanded) keep(EXPANDED_KEY, state.expanded)
  if (state.foldedSections !== prev.foldedSections) keep(FOLDED_KEY, state.foldedSections)
  for (const l of listeners) l()
}

export function useWorkspace<T>(select: (s: WorkspaceState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(state),
  )
}
export const getWorkspace = () => state

/**
 * How far what is written in the open page has come: its own clock, and that of its project until the page has been
 * asked about. `past`: as a restore point has it, where nothing moves any more.
 */
export function usePageClock(projectId: ProjectId, nodeId: NodeId, past: boolean): number {
  useEffect(() => (past ? undefined : workspace.watchNode(projectId, nodeId)), [projectId, nodeId, past])
  return useWorkspace((s) => (past ? 0 : (s.clocks[nodeId] ?? s.clocks[projectId] ?? 0)))
}

onSignedOut(() => {
  if (state.status === 'ready') set({ status: 'signed-out', expired: true, renaming: null })
})

const setTree = (projectId: ProjectId, tree: TreeState) => set((s) => ({ trees: { ...s.trees, [projectId]: tree } }))
const readyTree = (projectId: ProjectId) => {
  const t = state.trees[projectId]
  return t?.status === 'ready' ? t : null
}
type ReadyTree = Extract<TreeState, { status: 'ready' }>
const treeOf = (basis: number, said: readonly TreeNode[], unanswered: readonly Apply[] = []): ReadyTree => ({
  status: 'ready',
  basis,
  said,
  unanswered,
  nodes: unanswered.reduce((nodes, apply) => apply(nodes), said),
})
/** Shows what the server says now, and still what is on its way there, except the write it just answered. */
const showTree = (projectId: ProjectId, tree: TreeState, answered?: Apply) => {
  const waiting = readyTree(projectId)?.unanswered.filter((w) => w !== answered)
  setTree(projectId, tree.status === 'ready' ? treeOf(tree.basis, tree.said, waiting) : tree)
}
const upsert = (nodes: readonly TreeNode[], node: TreeNode) =>
  nodes.some((n) => n.id === node.id) ? nodes.map((n) => (n.id === node.id ? node : n)) : [...nodes, node]

export function nodeById(id: string): TreeNode | undefined {
  for (const t of Object.values(state.trees)) {
    if (t.status !== 'ready') continue
    const n = t.nodes.find((x) => x.id === id)
    if (n) return n
  }
  return undefined
}
export const projectById = (id: ProjectId) => state.projects.find((p) => p.id === id)

/** The version the list on the screen was read at, in `projects.versions`' terms; null when it was read for itself. */
let listed: string | null = null

/** What `projects.versions` last said the avatars were. */
let facesAt = ''

/**
 * A name read earlier carries the address its picture had then. These say what it is now, for every id
 * that has had one since the page opened; null: it has none any more.
 */
function tookFaces(images: Readonly<Record<string, string>>) {
  set((s) => {
    const gone = Object.keys(s.faces).map((id) => [id, null] as const)
    const faces = { ...Object.fromEntries(gone), ...images }
    const own = s.me && faces[s.me.id]
    if (!s.me || own === undefined || own === (s.me.image ?? null)) return { faces }
    const { image: _, ...me } = s.me
    return { faces, me: own ? { ...me, image: own } : me }
  })
}

/** The ids the screen knows sections by (state/sections.ts). */
const ids = sectionIds()

/** How many sections are on their way to being made: a list read meanwhile may have one the screen has as another. */
let making = 0

/** One at a time, so a slow answer never puts back a list from before a project was made. */
const readProjects = latest(async () => {
  const answer = await api.call('projects.list', {})
  listed = null
  if (state.status === 'ready') tookList(answer)
})

/** The list as the server last said it, and the writes to it on their way there, oldest first. */
let listSaid: Listing = { projects: [], sections: [] }
let listWrites: readonly ListWrite[] = []
const shownList = () => listWrites.reduce((all, write) => write(all), listSaid)

const onProjects =
  (change: (projects: readonly Project[]) => readonly Project[]): ListWrite =>
  (list) => ({ ...list, projects: change(list.projects) })

const shownAs = (id: ProjectId, shown: Partial<Pick<Project, 'name' | 'icon'>>): ListWrite =>
  onProjects((all) => all.map((p) => (p.id === id ? { ...p, ...shown } : p)))

/** What the person can open now. Nothing read of a project before it came or after it went is kept. */
function tookList(answer: Output<'projects.list'>) {
  if (making) return
  const said = ids.shown(answer)
  if (JSON.stringify(said) === JSON.stringify(listSaid)) return
  listSaid = said
  const { projects, sections } = shownList()
  const had = new Set<string>(state.projects.map((p) => p.id))
  const has = new Set<string>(projects.map((p) => p.id))
  const kept = Object.entries(state.trees).filter(([id, t]) => has.has(id) && (had.has(id) || t.status === 'ready'))
  set({ projects, sections, trees: Object.fromEntries(kept) })
  for (const key of state.expanded) {
    const id = projectKeyOf(key)
    if (id && has.has(id)) void workspace.ensureTree(id)
  }
}

/**
 * Writes to one project go out one at a time, so each carries the basis the one before it left. Moves of
 * projects share one queue, since each says which project it goes after, and that one may be on its way.
 */
type Queue = ProjectId | 'order'
const queues = new Map<Queue, Promise<unknown>>()
function enqueue<T>(queue: Queue, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(queue) ?? Promise.resolve()).then(task, task)
  queues.set(
    queue,
    next.catch(() => undefined),
  )
  return next
}

async function lastWriterOf(projectId: ProjectId, nodes: readonly (string | null)[]): Promise<string | null> {
  try {
    const { changes } = await api.call('history.read_changes', { projectId, limit: 20 })
    const hit = changes.find((c) => c.rows.some((r) => r.node !== null && nodes.includes(r.node)))
    return hit ? actorName(hit.actor) : null
  } catch {
    return null
  }
}

type Sent<T> = { value: T; change?: ChangeReceipt }

/**
 * A project's name, icon or place in the list, or a section: shown at once, sent in turn, and on failure shown
 * without it. Answers whether it was saved.
 */
async function writeList(queue: Queue, write: ListWrite, send: () => Promise<unknown>, retry: () => void) {
  listWrites = [...listWrites, write]
  set(shownList())
  let saved = false
  const answered = () => {
    // Signed out meanwhile: the list is empty, or the next login reads its own.
    if (!listWrites.includes(write)) return
    listWrites = listWrites.filter((w) => w !== write)
    if (saved) listSaid = write(listSaid)
    set(shownList())
  }
  await enqueue(queue, async () => {
    try {
      await send()
      saved = true
      answered()
      set((s) => ({ revision: s.revision + 1 }))
    } catch (error) {
      answered()
      reportFailure(error, retry)
    }
  })
  // What was written is settled above; a list that cannot be read now is left to the next look.
  await readProjects().catch(() => {})
  return saved
}

/** Puts back what was just deleted. Anything else done to a tree is then the last thing, and this forgets it. */
let undoRemove: (() => void) | null = null

/**
 * Runs one content write: shows its result at once, sends it with the tree's basis, and on failure
 * shows the tree without it. When the receipt shows nobody else wrote in between (the
 * clock moved by one) and the write touched only the rows expected, the result is folded in locally;
 * otherwise the tree is read again so the next basis covers what others did.
 */
async function mutate<T>(
  projectId: ProjectId,
  opts: {
    apply?: Apply
    send: (basis: number) => Promise<Sent<T>>
    settle?: (nodes: readonly TreeNode[], value: T) => readonly TreeNode[]
    /** Always read the tree again afterwards: the server may place things where we cannot predict. */
    reread?: boolean
    retry?: () => void
  },
): Promise<T | undefined> {
  const tree = readyTree(projectId)
  if (!tree) return undefined
  undoRemove = null
  const { apply } = opts
  if (apply) setTree(projectId, treeOf(tree.basis, tree.said, [...tree.unanswered, apply]))

  return enqueue(projectId, async () => {
    const current = readyTree(projectId)
    if (!current) return undefined
    try {
      const { value, change } = await opts.send(current.basis)
      const fresh = readyTree(projectId)
      if (!opts.reread && fresh && change && change.rev === fresh.basis + 1 && change.rows.length === 1) {
        showTree(projectId, treeOf(change.rev, opts.settle ? opts.settle(fresh.said, value) : fresh.said), apply)
      } else {
        await loadTree(projectId, apply)
      }
      set((s) => ({ revision: s.revision + 1 }))
      return value
    } catch (error) {
      const shown = readyTree(projectId)
      if (shown) showTree(projectId, shown, apply)
      const f = failureOf(error)
      if (f.code === 'conflict') {
        await loadTree(projectId)
        const who = await lastWriterOf(
          projectId,
          f.rows.map((r) => r.node),
        )
        notify(text.toast.conflict, { type: 'warning', description: text.toast.conflictBody(who), duration: 9000 })
      } else if (f.code === 'not_found') {
        await loadTree(projectId)
        reportFailure(error)
      } else {
        reportFailure(error, opts.retry)
      }
      return undefined
    }
  })
}

async function readTree(projectId: ProjectId): Promise<TreeState> {
  try {
    const r = await api.call('projects.get', { projectId, rowDocs: true })
    return treeOf(
      r.basis,
      r.tree.map((n) => nodeFromWire(projectId, n)),
    )
  } catch (error) {
    return { status: failureOf(error).code === 'not_found' ? 'missing' : 'failed' }
  }
}

/** How far the tree has come, if the node still has the name the person saw; a conflict if not. */
async function basisWhileNamed({ projectId, id, title }: TreeNode): Promise<number> {
  const tree = await readTree(projectId)
  if (tree.status !== 'ready') throw new ApiError({ code: 'network', message: 'network' })
  const now = tree.nodes.find((n) => n.id === id)
  if (now && now.title !== title) {
    const rows = [{ table: '_aina_nodes', key: [id], node: id, rev: tree.basis, current: null }]
    throw new ApiError({ code: 'conflict', message: '', basis: tree.basis as Rev, rows })
  }
  return tree.basis
}

/** The first read of each tree, for whoever asks for it while it is on its way. */
const firstReads = new Map<ProjectId, Promise<void>>()

export function loadTree(projectId: ProjectId, answered?: Apply): Promise<void> {
  const first = !state.trees[projectId]
  if (first) setTree(projectId, { status: 'loading' })
  const read = readTree(projectId).then((tree) => showTree(projectId, tree, answered))
  if (first) firstReads.set(projectId, read)
  return read
}

/** How many names are being typed and rows dragged. */
let held = 0

/** Reads a tree that others have changed since, after the person's own writes that are still going out. */
const catchUp = (projectId: ProjectId, changedAt: number) =>
  enqueue(projectId, async () => {
    const behind = () => !held && (readyTree(projectId)?.basis ?? changedAt) < changedAt
    if (!behind()) return
    const tree = await readTree(projectId)
    if (tree.status !== 'failed' && behind()) showTree(projectId, tree)
  })

/** The projects a calendar on the screen is about, each with how many places ask for it. */
const followed = new Map<ProjectId, number>()

/** The page on the screen, for as long as it follows what others write in it. */
const watched = new Map<NodeId, ProjectId>()

/** What the question is about besides, each as its own action answers it. */
export type News = {
  browser: Output<'browser.overview'>
  terminal: Output<'terminal.overview'>
  notices: Output<'notices.current'>
}
/** Who takes the news of each, and the mark of what they were last told. */
type Hearing<K extends keyof News> = { mark: string; readonly take: (now: News[K]) => void }
const hearing: { [K in keyof News]?: Hearing<K> } = {}

function tell<K extends keyof News>(what: K, said: { readonly mark: string; readonly now?: News[K] } | undefined) {
  const who: Hearing<K> | undefined = hearing[what]
  if (!who || !said) return
  who.mark = said.mark
  if (said.now) who.take(said.now)
}

/** One small question about everything on the screen; only what changed is read. */
const readChanged = latest(async () => {
  const trees = state.projects.map((p) => p.id).filter((id) => readyTree(id))
  const now = await api.call('projects.versions', {
    trees,
    faces: facesAt,
    clocks: [...followed.keys()],
    nodes: [...watched].map(([nodeId, projectId]) => ({ projectId, nodeId })),
    told: Object.fromEntries(Object.entries(hearing).map(([what, { mark }]) => [what, mark])),
  })
  if (state.status !== 'ready') return
  facesAt = now.faces
  if (now.images) tookFaces(now.images)
  tell('browser', now.browser)
  tell('terminal', now.terminal)
  tell('notices', now.notices)
  const nodes = Object.entries(now.nodes).filter(([id]) => watched.has(id as NodeId))
  tookClocks({ ...now.clocks, ...Object.fromEntries(nodes) })
  for (const id of trees) void catchUp(id, now.trees[id] ?? 0)
  if (now.list === listed) return
  await readProjects()
  // A list that was not taken is asked for again.
  if (!making) listed = now.list
})

function tookClocks(clocks: Readonly<Record<string, number>>) {
  if (Object.entries(clocks).some(([id, at]) => state.clocks[id] !== at))
    set((s) => ({ clocks: { ...s.clocks, ...clocks } }))
}

const projectKeyOf = (key: string) => (key.startsWith('p:') ? (key.slice(2) as ProjectId) : null)

/** Numbers nodes the server has not named yet. `crypto.randomUUID` does not exist on a plain HTTP address. */
let drafts = 0

/** Whose tab this is. Kept after logging out: the same person finds their unsaved text again. */
let person: Me['username'] | null = null

/**
 * Someone else logged in to this tab. What it holds of the person before, unsaved text above all, is not
 * theirs to see and must not be saved in their name; a fresh page holds none of it.
 */
function startOver() {
  // An editor's question about unsaved text would show that there is some, and could keep it here.
  window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true })
  location.reload()
}

/** A page the browser kept from an earlier visit, which it may show without asking the server. */
const keptFromBefore = () =>
  performance.getEntriesByType('navigation').some((e) => 'type' in e && e.type === 'back_forward')

export const workspace = {
  /** Calls `listener` as soon as anything here changes, before the screen is drawn again. */
  onChange(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },

  /**
   * Makes a node from a file of the library. The tree is read first, so the write carries a basis that has
   * the file just uploaded in it. A refusal is thrown to the caller, which shows it where the person is.
   */
  importFile(projectId: ProjectId, input: Omit<Input<'import.run'>, 'projectId' | 'basis'>) {
    return enqueue(projectId, async () => {
      await loadTree(projectId)
      const tree = readyTree(projectId)
      if (!tree) throw new ApiError({ code: 'network', message: 'network' })
      const value = await api.call('import.run', { ...input, projectId, basis: tree.basis })
      await loadTree(projectId)
      if (input.parentId) workspace.expand(`n:${input.parentId}`)
      workspace.expand(`p:${projectId}`)
      set((s) => ({ revision: s.revision + 1 }))
      return value
    })
  },

  /** Tables of a file into a database that is there. */
  async importTables(projectId: ProjectId, input: Omit<Input<'import.tables'>, 'projectId' | 'basis'>) {
    const tree = readyTree(projectId)
    if (!tree) throw new ApiError({ code: 'network', message: 'network' })
    const { value } = await api.commit('import.tables', { ...input, projectId, basis: tree.basis })
    workspace.contentChanged()
    return value
  },

  /** A content editor wrote or saw a new version: open lists of changes and restore points read again. */
  noteChanged() {
    set((s) => ({ revision: s.revision + 1 }))
  },

  /** The page that says Aina cannot be reached stays while this tries again. */
  async boot() {
    const loggedInHere = state.status === 'signed-out'
    if (state.status !== 'offline') set({ status: 'booting' })
    try {
      const me = await api.whoAmI()
      if (person !== null && person !== me.username) return startOver()
      // The login page is in the browser's language, and a kept page in the one chosen back then. Any other page
      // is as the server just gave it: loading that again would change nothing, and never end.
      const otherLanguage = me.language !== null && me.language !== language
      if (otherLanguage && (loggedInHere || keptFromBefore()) && !anyUnsaved()) return location.reload()
      person = me.username
      actAs(me.id)
      set({ me })
      const at = projectOfRoute(getRoute())
      if (at) void workspace.ensureTree(at)
      const list = () => api.call('projects.list', {})
      // A new account is given its sample projects here, which a list read meanwhile lacks. Aina opens without them too.
      const [given, first] = await Promise.all([api.call('account.start', {}).catch(() => null), list()])
      ids.forget()
      listSaid = ids.shown(given?.open || !first.projects.length ? await list() : first)
      listWrites = []
      const { projects } = listSaid
      set({ status: 'ready', expired: false, me, ...listSaid })
      // Someone who came with an address of their own stays there.
      if (given?.open && location.pathname === '/') {
        const { projectId, nodeId } = given.open
        navigate({ name: 'node', projectId, nodeId: nodeId as NodeId }, { replace: true })
      }
      for (const key of state.expanded) {
        const id = projectKeyOf(key)
        if (id && projects.some((p) => p.id === id)) void workspace.ensureTree(id)
      }
    } catch (error) {
      set({ status: failureOf(error).code === 'unauthenticated' ? 'signed-out' : 'offline' })
    }
  },

  /** What a view link shows now, in place of what it showed before. */
  showShared(r: Output<'shared.get'>) {
    const { projectId: id, name, icon } = r
    const project: Project = { id, name, icon, role: 'view', lifecycle: 'active', draft: null }
    const nodes = r.tree.map((n) => nodeFromWire(r.projectId, n))
    tookClocks({ [id]: r.basis })
    set({ guest: true, projects: [project], trees: { [r.projectId]: treeOf(r.basis, nodes) } })
  },

  async signOut() {
    try {
      await api.call('account.logout', {})
    } finally {
      facesAt = ''
      listSaid = { projects: [], sections: [] }
      listWrites = []
      ids.forget()
      set({
        status: 'signed-out',
        expired: false,
        me: null,
        faces: {},
        projects: [],
        sections: [],
        namingSection: null,
        trees: {},
        clocks: {},
        renaming: null,
      })
    }
  },

  /** After the person edits their own profile. */
  setMe(me: Me) {
    set((s) => ({ me, faces: { ...s.faces, [me.id]: me.image ?? null } }))
  },

  async refreshProjects() {
    try {
      await readProjects()
    } catch (error) {
      reportFailure(error)
    }
  },

  /**
   * Shows what others change while the page can be seen, in front or beside another window. A failed answer
   * is left to the next one.
   */
  watchProjects(): () => void {
    const poll = () => {
      if (document.visibilityState === 'visible') workspace.look()
    }
    poll()
    const timer = setInterval(poll, WATCH_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  },

  /** Asks what is new now, after something was done that shows elsewhere on the page. */
  look() {
    readChanged().catch(() => {})
  },

  /** Has `take` told how this is, and again whenever it is otherwise, until the function returned is called. */
  hear<K extends keyof News>(what: K, take: (now: News[K]) => void): () => void {
    const mine: { [P in K]?: Hearing<P> } = hearing
    mine[what] = { mark: '', take }
    return () => {
      delete hearing[what]
    }
  },

  /** Has the clock of this page kept up to date, until the function returned is called. */
  watchNode(projectId: ProjectId, nodeId: NodeId): () => void {
    watched.set(nodeId, projectId)
    return () => {
      watched.delete(nodeId)
      // One that nobody keeps up to date would say later on that nothing was written.
      set(({ clocks: { [nodeId]: _, ...clocks } }) => ({ clocks }))
    }
  },

  /** Has the clocks of these projects kept up to date as well, until the function returned is called. */
  watchClocks(ids: readonly ProjectId[]): () => void {
    for (const id of ids) followed.set(id, (followed.get(id) ?? 0) + 1)
    return () => {
      for (const id of ids) {
        const n = (followed.get(id) ?? 0) - 1
        if (n > 0) followed.set(id, n)
        else followed.delete(id)
      }
    }
  },

  /**
   * Keeps what others do out of the trees until the function returned is called, so no row moves away from
   * under a name being typed or a row being dragged, and saving it still finds out what others changed.
   */
  holdTrees(): () => void {
    held++
    return () => {
      held--
    }
  },

  ensureTree(projectId: ProjectId): Promise<void> {
    const t = state.trees[projectId]
    if (t?.status === 'loading') return firstReads.get(projectId) ?? Promise.resolve()
    if (t && t.status !== 'failed') return Promise.resolve()
    return loadTree(projectId)
  },
  loadTree: (projectId: ProjectId) => loadTree(projectId),

  /** Reads the tree again for what others did, after the person's own writes that are still going out. */
  refreshTree(projectId: ProjectId): Promise<void> {
    return enqueue(projectId, async () => {
      const tree = await readTree(projectId)
      // Without an answer the page goes on with the tree it had: what is open on it may hold unsaved work.
      if (tree.status !== 'failed' || !readyTree(projectId)) showTree(projectId, tree)
    })
  },

  expand(key: string) {
    const id = projectKeyOf(key)
    if (id) void workspace.ensureTree(id)
    if (!state.expanded.includes(key)) set({ expanded: [...state.expanded, key] })
  },
  toggle(key: string) {
    if (state.expanded.includes(key)) set({ expanded: state.expanded.filter((k) => k !== key) })
    else workspace.expand(key)
  },
  startRename(key: RowKey, where: 'tree' | 'title' = 'tree', isNew = false) {
    set({ renaming: { key, where, isNew } })
  },
  stopRename() {
    set({ renaming: null })
  },

  async createProject(name: string): Promise<Project | undefined> {
    try {
      const created = await api.call('projects.create', { name })
      await workspace.refreshProjects()
      return state.projects.find((p) => p.id === created.id)
    } catch (error) {
      reportFailure(error)
      return undefined
    }
  },

  /** Another copy of a sample project. */
  async addSample(sample: SampleKind): Promise<Opening | undefined> {
    try {
      const made = await api.call('projects.add_sample', { sample })
      await workspace.refreshProjects()
      return made
    } catch (error) {
      reportFailure(error)
      return undefined
    }
  },

  async setAgentAccess(project: Project, access: AgentAccess): Promise<boolean> {
    try {
      await api.call('members.set_agent_access', { projectId: project.id, access })
      await workspace.refreshProjects()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    }
  },

  async setLifecycle(project: Project, to: 'retired' | 'active'): Promise<boolean> {
    try {
      await api.call(to === 'retired' ? 'projects.retire' : 'projects.activate', { projectId: project.id })
      await workspace.refreshProjects()
      set((s) => ({ revision: s.revision + 1 }))
      return true
    } catch (error) {
      reportFailure(error)
      return false
    }
  },

  async createNode(projectId: ProjectId, parentId: NodeId | null, kind: NodeKind): Promise<NodeId | undefined> {
    await workspace.ensureTree(projectId)
    const title = text.newNodeName(kind)
    const tempId = `tmp-${++drafts}` as NodeId
    workspace.expand(parentId ? `n:${parentId}` : `p:${projectId}`)
    const created = await mutate(projectId, {
      apply: (nodes) => {
        const last = childrenOf(nodes, parentId).at(-1)
        const temp: TreeNode = {
          id: tempId,
          projectId,
          parentId,
          kind,
          title,
          icon: null,
          pos: last ? `${last.pos}\uffff` : '',
          pending: true,
        }
        return [...nodes, temp]
      },
      send: (basis) => api.commit('tree.create_node', { projectId, basis, parentId, kind, title }),
      settle: (nodes, value) =>
        upsert(
          nodes.filter((n) => n.id !== tempId),
          { id: value.id as NodeId, projectId, parentId, kind, title, icon: null, pos: value.pos },
        ),
      retry: () => void workspace.createNode(projectId, parentId, kind),
    })
    return created ? (created.id as NodeId) : undefined
  },

  /** Makes the document of a database row, and answers once the tree has it. */
  addRowDoc(projectId: ProjectId, nodeId: NodeId, rowId: string): Promise<NodeId | undefined> {
    return enqueue(projectId, async () => {
      try {
        // The row may have been written a moment ago, later than the tree on screen was read.
        const before = await readTree(projectId)
        if (before.status !== 'ready') return undefined
        const input = { projectId, basis: before.basis, nodeId, rowId }
        const { value } = await api.commit('database.add_doc', input)
        showTree(projectId, await readTree(projectId))
        set((s) => ({ revision: s.revision + 1 }))
        return value.docId as NodeId
      } catch (error) {
        reportFailure(error)
        return undefined
      }
    })
  },

  async rename(key: RowKey, name: string): Promise<void> {
    const ref = parseKey(key)
    const trimmed = name.trim()
    if (!trimmed) return
    if (ref.kind === 'project') {
      const project = projectById(ref.id)
      if (!project || trimmed === project.name) return
      await writeList(
        ref.id,
        shownAs(ref.id, { name: trimmed }),
        () => api.call('projects.rename', { projectId: ref.id, name: trimmed }),
        () => void workspace.rename(key, name),
      )
      return
    }
    const { id } = ref
    const node = nodeById(id)
    if (!node || trimmed === node.title) return
    await mutate(node.projectId, {
      apply: (nodes) => nodes.map((n) => (n.id === id ? { ...n, title: trimmed } : n)),
      send: async (basis) => {
        const input = { projectId: node.projectId, basis, nodeId: id, title: trimmed }
        // The name of a row's document is a cell, and the row is written apart from the tree: a write to any
        // of its fields since the tree was read would turn this one away.
        if (node.row) input.basis = await basisWhileNamed(node)
        return api.commit('tree.rename_node', input)
      },
      settle: (nodes, value) => nodes.map((n) => (n.id === id ? { ...n, title: value.title } : n)),
      retry: () => void workspace.rename(key, name),
    })
  },

  async setIcon(key: RowKey, icon: string | null): Promise<void> {
    const ref = parseKey(key)
    if (ref.kind === 'project') {
      const project = projectById(ref.id)
      if (!project || icon === project.icon) return
      await writeList(
        ref.id,
        shownAs(ref.id, { icon }),
        () => api.call('projects.set_icon', { projectId: ref.id, icon }),
        () => void workspace.setIcon(key, icon),
      )
      return
    }
    const { id } = ref
    const node = nodeById(id)
    if (!node || icon === node.icon) return
    await mutate(node.projectId, {
      apply: (nodes) => nodes.map((n) => (n.id === id ? { ...n, icon } : n)),
      send: (basis) => api.commit('tree.set_icon', { projectId: node.projectId, basis, nodeId: id, icon }),
      settle: (nodes, value) => nodes.map((n) => (n.id === id ? { ...n, icon: value.icon } : n)),
      retry: () => void workspace.setIcon(key, icon),
    })
  },

  /**
   * Puts a project right after `afterId` in this person's sidebar, first of all for null, and in `sectionId`,
   * which stays as it is when left out.
   */
  async moveProject(id: ProjectId, afterId: ProjectId | null, sectionId?: SectionId | null): Promise<void> {
    await writeList(
      'order',
      moved(id, afterId, sectionId),
      async () => {
        // A section that was never made is nowhere to put it.
        if (sectionId && !ids.made(sectionId)) return
        const section = sectionId === undefined ? {} : { sectionId: sectionId && ids.toServer(sectionId) }
        await api.call('projects.move', { projectId: id, afterId, ...section })
      },
      () => void workspace.moveProject(id, afterId, sectionId),
    )
  },

  /** Puts a project at the end of a section, or out of every one for null. */
  fileProject(id: ProjectId, sectionId: SectionId | null): Promise<void> {
    if (sectionId) workspace.unfoldSection(sectionId)
    return workspace.moveProject(id, endOf(state.projects, id, sectionId), sectionId)
  },

  /**
   * A new section with these projects in it, shown at once under the id returned, which the screen keeps for
   * it from then on. It goes after `afterId`, or last. `as`: the id a deleted one had, so it comes back as it was.
   */
  createSection(
    name: string,
    projectIds: readonly ProjectId[],
    { afterId, as }: { afterId?: SectionId | null; as?: SectionId } = {},
  ): SectionId {
    const id = as ?? ids.draft()
    const after = afterId === undefined ? (state.sections.at(-1)?.id ?? null) : afterId
    making++
    void writeList(
      'order',
      created({ id, name: name.trim() }, after, projectIds),
      async () => {
        try {
          const made = await api.call('sections.create', {
            name,
            afterId: after && ids.made(after) ? ids.toServer(after) : null,
            projectIds: [...projectIds],
          })
          const before = ids.toServer(id)
          ids.link(id, made.id)
          set((s) => ({ foldedSections: s.foldedSections.map((f) => (f === before ? made.id : f)) }))
        } finally {
          making--
        }
      },
      () => void workspace.createSection(name, projectIds, { afterId: after, as: id }),
    )
    return id
  },

  async renameSection(id: SectionId, name: string): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed || state.sections.find((s) => s.id === id)?.name === trimmed) return
    await writeList(
      'order',
      renamed(id, trimmed),
      async () => {
        if (ids.made(id)) await api.call('sections.rename', { sectionId: ids.toServer(id), name: trimmed })
      },
      () => void workspace.renameSection(id, name),
    )
  },

  async moveSection(id: SectionId, afterId: SectionId | null): Promise<void> {
    await writeList(
      'order',
      reordered(id, afterId),
      async () => {
        if (!ids.made(id) || (afterId && !ids.made(afterId))) return
        const after = afterId && ids.toServer(afterId)
        await api.call('sections.move', { sectionId: ids.toServer(id), afterId: after })
      },
      () => void workspace.moveSection(id, afterId),
    )
  },

  /** Deletes a section and keeps its projects. What it answers puts it back, and is null if nothing was deleted. */
  async deleteSection(id: SectionId): Promise<(() => void) | null> {
    const at = state.sections.findIndex((s) => s.id === id)
    const section = state.sections[at]
    if (!section) return null
    const afterId = state.sections[at - 1]?.id ?? null
    const inside = state.projects.filter((p) => p.sectionId === id).map((p) => p.id)
    const saved = await writeList(
      'order',
      removed(id),
      async () => {
        if (ids.made(id)) await api.call('sections.delete', { sectionId: ids.toServer(id) })
      },
      () => void workspace.deleteSection(id),
    )
    if (!saved) return null
    return () => {
      // What the person can no longer open cannot be put anywhere.
      const still = inside.filter((p) => projectById(p))
      workspace.createSection(section.name, still, { afterId, as: id })
    }
  },

  nameSection(id: SectionId | 'new' | null) {
    set({ namingSection: id })
  },
  toggleSection(id: SectionId) {
    const real = ids.toServer(id)
    set((s) => ({
      foldedSections: s.foldedSections.includes(real)
        ? s.foldedSections.filter((f) => f !== real)
        : [...s.foldedSections, real],
    }))
  },
  unfoldSection(id: SectionId) {
    if (workspace.isFolded(id)) workspace.toggleSection(id)
  },
  isFolded: (id: SectionId) => state.foldedSections.includes(ids.toServer(id)),

  /** Moves `id` under `parentId` to sit at `index` among the siblings it will have there. */
  async move(id: NodeId, parentId: NodeId | null, index: number) {
    const node = nodeById(id)
    const tree = node && readyTree(node.projectId)
    if (!node || !tree) return
    const siblings = childrenOf(tree.nodes, parentId).filter((n) => n.id !== id)
    const after = index > 0 ? siblings[Math.min(index, siblings.length) - 1] : undefined
    if (parentId) workspace.expand(`n:${parentId}`)
    await mutate(node.projectId, {
      apply: (nodes) => nodes.map((n) => (n.id === id ? { ...n, parentId, pos: positionAfter(after) } : n)),
      send: (basis) =>
        api.commit('tree.move_node', {
          projectId: node.projectId,
          basis,
          nodeId: id,
          parentId,
          afterId: after?.id ?? null,
        }),
      settle: (nodes, value) =>
        nodes.map((n) => (n.id === id ? { ...n, parentId: value.parentId as NodeId | null, pos: value.pos } : n)),
      retry: () => void workspace.move(id, parentId, index),
    })
  },

  async remove(id: NodeId) {
    const node = nodeById(id)
    const tree = node && readyTree(node.projectId)
    if (!node || !tree) return
    const gone = new Set([id, ...descendantIds(tree.nodes, id)])
    const route = getRoute()
    const shown = route.name === 'node' && gone.has(route.nodeId) ? route.nodeId : null
    const removing = mutate(node.projectId, {
      apply: (nodes) => nodes.filter((n) => !gone.has(n.id)),
      send: (basis) => api.commit('tree.delete_node', { projectId: node.projectId, basis, nodeId: id }),
      settle: (nodes) => nodes.filter((n) => !gone.has(n.id)),
      retry: () => void workspace.remove(id),
    })
    const notice = `deleted ${id}`
    const putBack = () => void workspace.restore(node, shown)
    // The row is gone from the screen before the server has said so, and undo may be pressed in between.
    let undone = false
    const undo = () => {
      undone = true
      takeBack(notice)
      void removing.then((done) => done && putBack())
    }
    undoRemove = undo
    const done = await removing
    if (!done && undoRemove === undo) undoRemove = null
    if (!done || undone) return
    const others = gone.size - 1
    notify(others > 0 ? text.toast.deletedWithChildren(node.title, others) : text.toast.deleted(node.title), {
      id: notice,
      description: text.toast.deletedLater,
      duration: 8000,
      action: { label: text.toast.restore, onAction: putBack },
    })
  },

  /** What the keyboard's undo does in the tree: false when a deletion was not the last thing done there. */
  undoRemove(): boolean {
    const undo = undoRemove
    undoRemove = null
    undo?.()
    return undo !== null
  },

  /**
   * The server may give the node a new place among its siblings, so the tree is read again. `returnTo` is
   * the page that was open when it was deleted; it is shown again once the node is back.
   */
  async restore(node: TreeNode, returnTo: NodeId | null = null) {
    const done = await mutate(node.projectId, {
      send: (basis) => api.commit('tree.restore_node', { projectId: node.projectId, basis, nodeId: node.id }),
      reread: true,
    })
    if (!done) return
    if (returnTo) navigate({ name: 'node', projectId: node.projectId, nodeId: returnTo })
    notify(text.toast.restored(node.title), { type: 'success' })
  },

  /** A content editor saved on its own (a doc's blocks): lists of changes read again. */
  contentChanged() {
    set((s) => ({ revision: s.revision + 1 }))
  },

  /** Opens a node at one of its blocks. For a row or column of a database, `tableId` is the table it is in. */
  jumpTo(projectId: ProjectId, nodeId: NodeId, blockId: string, tableId?: string, how?: { replace: boolean }) {
    const at = { nodeId, ...(tableId ? { tableId } : {}) }
    set({ jump: { ...at, blockId } })
    navigate({ name: 'node', projectId, ...at }, how)
  },
  clearJump() {
    set({ jump: null })
  },

  /** Once every write made so far has been answered. */
  written: () => Promise.all(queues.values()),

  /** Undo runs through the same queue; the caller handles undo_conflict, which needs the person's choices. */
  undo(projectId: ProjectId, input: Omit<Input<'history.undo'>, 'projectId'>) {
    return enqueue(projectId, async () => {
      try {
        const { change } = await api.call('history.undo', { projectId, ...input })
        await loadTree(projectId)
        set((s) => ({ revision: s.revision + 1 }))
        return { ok: true as const, changeId: change?.changeId ?? null }
      } catch (error) {
        return { ok: false as const, error }
      }
    })
  },

  /**
   * Puts one node back as a restore point has it. `basis` is from when the person began to look, so a
   * change made since is reported, not overwritten; the caller says so in its own words.
   */
  restoreFrom(projectId: ProjectId, input: Omit<Input<'timemachine.restore_node'>, 'projectId'>) {
    return enqueue(projectId, async () => {
      try {
        const { value, change } = await api.commit('timemachine.restore_node', { projectId, ...input })
        await loadTree(projectId)
        set((s) => ({ revision: s.revision + 1 }))
        return { ok: true as const, ...value, changeId: change?.changeId ?? null }
      } catch (error) {
        return { ok: false as const, error }
      }
    })
  },

  async createRestorePoint(projectId: ProjectId, name: string) {
    try {
      const trimmed = name.trim()
      const point = await api.call(
        'timemachine.create_restore_point',
        trimmed ? { projectId, name: trimmed } : { projectId },
      )
      set((s) => ({ revision: s.revision + 1 }))
      return point
    } catch (error) {
      reportFailure(error)
      return undefined
    }
  },

  /** Rewinds the whole project. Returns the point taken just before, which undoes the rewind. */
  rewind(projectId: ProjectId, pointId: RestorePointId): Promise<RestorePointId | undefined> {
    return enqueue(projectId, async () => {
      try {
        const r = await api.call('timemachine.rewind', { projectId, pointId })
        set({ renaming: null })
        await loadTree(projectId)
        set((s) => ({ revision: s.revision + 1 }))
        return r.before
      } catch (error) {
        reportFailure(error)
        return undefined
      }
    })
  },
}
