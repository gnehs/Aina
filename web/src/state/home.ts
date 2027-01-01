/**
 * The person's pins and the names of the pages they opened last, for the home page (docs/decisions/90).
 * What was read last stays while it is read again. A change to the pins shows at once; the server is then
 * told one change at a time, in the order they were made.
 */
import { useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import type { NodeId, ProjectId } from '../domain'
import { text } from '../text'
import { notify, reportFailure } from './feedback'
import { recallPages } from './lastView'
import { latest } from './latest'
import { getWorkspace } from './workspace'

type Home = Output<'home.read'>
export type HomePage = Home['pins'][number]
/** `asked`: the pages opened last that `home` was asked about, whether or not it could name them. */
type State = { readonly home: Home | null; readonly failed: boolean; readonly asked: readonly NodeId[] }

let state: State = { home: null, failed: false, asked: [] }
const listeners = new Set<() => void>()
const set = (next: State) => {
  state = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Counts up as writes begin and end: what was read across one is not taken. */
let changed = 0
let writing = 0
let line: Promise<unknown> = Promise.resolve()

export const refreshHome = latest(async () => {
  const me = getWorkspace().me?.id
  if (!me) return
  const at = changed
  try {
    const recent = recallPages(me).map(([projectId, nodeId]) => ({ projectId, nodeId }))
    const home = await api.call('home.read', { recent })
    if (at === changed && !writing) set({ home, failed: false, asked: recent.map((p) => p.nodeId) })
  } catch {
    // What was there stays until the next answer.
    set({ ...state, failed: true })
  }
})

async function write(pins: (now: readonly HomePage[]) => HomePage[], send: () => Promise<unknown>) {
  changed++
  writing++
  if (state.home) set({ ...state, home: { ...state.home, pins: pins(state.home.pins) } })
  const sent = line.then(send)
  line = sent.catch(() => {})
  try {
    await sent
    return true
  } catch (error) {
    reportFailure(error)
    return false
  } finally {
    writing--
    changed++
    if (!writing) await refreshHome()
  }
}

/** The card is drawn at once. Its project's clock comes with what the server says next. */
export async function pinPage(page: Omit<HomePage, 'basis'>) {
  const { projectId, nodeId } = page
  const drawn = { ...page, basis: 0 as HomePage['basis'] }
  const done = await write(
    (now) => (now.some((p) => p.nodeId === nodeId) ? [...now] : [...now, drawn]),
    () => api.call('pins.add', { projectId, nodeId }),
  )
  if (done) notify(text.home.pinned(page.title), { type: 'success' })
}

export const unpinPage = ({ projectId, nodeId }: { projectId: ProjectId; nodeId: NodeId }) =>
  write(
    (now) => now.filter((p) => p.nodeId !== nodeId),
    () => api.call('pins.remove', { projectId, nodeId }),
  )

/** In front of `before`, or at the end for null. */
export function movePin(nodeId: NodeId, before: NodeId | null) {
  const pins = state.home?.pins ?? []
  const moving = pins.find((p) => p.nodeId === nodeId)
  if (!moving) return
  const rest = pins.filter((p) => p !== moving)
  const at = before === null ? rest.length : rest.findIndex((p) => p.nodeId === before)
  if (at < 0) return
  const afterId = rest[at - 1]?.nodeId ?? null
  void write(
    () => rest.toSpliced(at, 0, moving),
    () => api.call('pins.move', { projectId: moving.projectId, nodeId, afterId }),
  )
}

export const useHome = () => useSyncExternalStore(subscribe, () => state)
export const isPinned = (nodeId: NodeId) => state.home?.pins.some((p) => p.nodeId === nodeId) ?? false
