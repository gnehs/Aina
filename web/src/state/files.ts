import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { Input, Output } from '../api/contract'
import type { ProjectId } from '../domain'
import { text } from '../text'
import { failureOf, notify, reportFailure } from './feedback'
import { useWorkspace, workspace } from './workspace'

type Listed = Extract<Output<'files.list'>, { unchanged: false }>
export type FileInfo = Listed['files'][number]
export type FileUsage = Listed['usage']
export type FileVersion = Output<'files.get'>['versions'][number]

/** A project's files as last read. The whole list is held, so folders, filters and sorting answer at once. */
export type Library =
  | { readonly status: 'loading' | 'missing' | 'failed' }
  | {
      readonly status: 'ready'
      readonly basis: number
      readonly files: readonly FileInfo[]
      readonly total: number
      readonly usage: FileUsage
    }

/** The most the server lists at once. Past it the page says that the list is cut. */
const LIST_LIMIT = 20_000
const POLL_MS = 5000

type Entry = {
  library: Library
  /** Bumped by every local change, so an answer read before it is dropped instead of undoing it on screen. */
  generation: number
  /** The held list has local changes in it: it no longer is what the server had at its basis. */
  dirty: boolean
  reading: Promise<void>
}
const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const l of listeners) l()
}
const loading: Library = { status: 'loading' }

const keyOf = (projectId: ProjectId, trash: boolean) => (trash ? `${projectId}:trash` : projectId)
function entryOf(key: string): Entry {
  const known = entries.get(key)
  if (known) return known
  const fresh: Entry = { library: loading, generation: 0, dirty: false, reading: Promise.resolve() }
  entries.set(key, fresh)
  return fresh
}

/** Reads the list again. An answer older than a write made meanwhile is dropped: the write reads again itself. */
async function read(projectId: ProjectId, trash: boolean): Promise<void> {
  const e = entryOf(keyOf(projectId, trash))
  const { generation } = e
  try {
    const since = e.library.status === 'ready' && !e.dirty ? { since: e.library.basis } : {}
    const r = await api.call('files.list', { projectId, deleted: trash, limit: LIST_LIMIT, ...since })
    if (r.unchanged || e.generation !== generation) return
    e.library = { status: 'ready', basis: r.basis, files: r.files, total: r.total, usage: r.usage }
    e.dirty = false
  } catch (error) {
    if (e.generation !== generation || (e.library.status === 'ready' && failureOf(error).code === 'network')) return
    e.library = { status: failureOf(error).code === 'not_found' ? 'missing' : 'failed' }
  }
  emit()
}

export function refreshLibrary(projectId: ProjectId, trash = false): Promise<void> {
  const e = entryOf(keyOf(projectId, trash))
  const next = e.reading.then(() => read(projectId, trash))
  e.reading = next
  return next
}

const patch = (projectId: ProjectId, change: (files: readonly FileInfo[]) => readonly FileInfo[]) => {
  const e = entryOf(projectId)
  e.generation++
  e.dirty = true
  if (e.library.status !== 'ready') return
  const files = change(e.library.files)
  e.library = { ...e.library, files, total: e.library.total + files.length - e.library.files.length }
  emit()
}

/** The list while a page shows it: read on opening, after every write, and every few seconds for what others do. */
export function useLibrary(projectId: ProjectId, trash = false): Library {
  const revision = useWorkspace((s) => s.revision)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => void refreshLibrary(projectId, trash), [projectId, trash, revision])
  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === 'visible') void refreshLibrary(projectId, trash)
    }
    const timer = setInterval(poll, POLL_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [projectId, trash])
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => entries.get(keyOf(projectId, trash))?.library ?? loading,
  )
}

/** A finished upload shows at once; the list is read again soon after, once for many. */
const settling = new Map<ProjectId, ReturnType<typeof setTimeout>>()
export function noteUploaded(projectId: ProjectId, file: FileInfo) {
  if (entries.get(projectId)?.library.status === 'ready')
    patch(projectId, (files) => [...files.filter((f) => f.id !== file.id), file])
  if (settling.has(projectId)) return
  settling.set(
    projectId,
    setTimeout(() => {
      settling.delete(projectId)
      workspace.contentChanged()
    }, 1000),
  )
}

/** Folders made here that hold nothing yet. A folder is the files in it, so these live only in this tab. */
const newFolders = new Map<ProjectId, readonly string[]>()
const none: readonly string[] = []
export function useNewFolders(projectId: ProjectId): readonly string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => newFolders.get(projectId) ?? none,
  )
}
export function setNewFolders(projectId: ProjectId, change: (folders: readonly string[]) => readonly string[]) {
  newFolders.set(projectId, change(newFolders.get(projectId) ?? none))
  emit()
}

type Target = { projectId: ProjectId; basis: number }

const queues = new Map<ProjectId, Promise<unknown>>()

/**
 * One write to the list: shown at once, then sent. Writes to a project go out one at a time, and one that
 * follows a local change first reads the clock that change left, so it never conflicts with it.
 */
function write<T>(
  projectId: ProjectId,
  send: (target: Target) => Promise<T>,
  apply?: (files: readonly FileInfo[]) => readonly FileInfo[],
): Promise<T | undefined> {
  const held = entryOf(projectId)
  const seen = held.dirty || held.library.status !== 'ready' ? null : held.library.basis
  if (apply) patch(projectId, apply)
  const task = async () => {
    try {
      const basis = seen !== null && !queued ? seen : (await api.call('files.list', { projectId, limit: 1 })).basis
      return await send({ projectId, basis })
    } catch (error) {
      reportFailure(error)
      return undefined
    } finally {
      patch(projectId, (files) => files)
      workspace.contentChanged()
    }
  }
  const before = queues.get(projectId)
  const queued = before !== undefined
  const next = (before ?? Promise.resolve()).then(task)
  queues.set(projectId, next)
  void next.finally(() => {
    if (queues.get(projectId) === next) queues.delete(projectId)
  })
  return next
}

const on = (ids: readonly string[], change: (f: FileInfo) => FileInfo) => {
  const wanted = new Set(ids)
  return (files: readonly FileInfo[]) => files.map((f) => (wanted.has(f.id) ? change(f) : f))
}

export const inFolder = (folder: string, root: string) =>
  root === '' || folder === root || folder.startsWith(`${root}/`)

export const parentOf = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
export const baseOf = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)

type Ids = readonly FileInfo[]
const idsOf = (files: Ids) => files.map((f) => f.id)
type Tags = Pick<Input<'files.tag'>, 'add' | 'remove'>

export const library = {
  rename(projectId: ProjectId, file: FileInfo, name: string) {
    const next = name.trim()
    if (!next || next === file.name) return
    void write(
      projectId,
      (t) => api.call('files.rename', { ...t, fileId: file.id, name: next }),
      on([file.id], (f) => ({ ...f, name: next })),
    )
  },

  /** Moves files and whole folders under `to`. Folders keep their own name there. */
  async move(projectId: ProjectId, files: Ids, folders: readonly string[], to: string) {
    const moved = files.filter((f) => f.folder !== to)
    if (moved.length) {
      await write(
        projectId,
        (t) => api.call('files.move', { ...t, fileIds: idsOf(moved), folder: to }),
        on(idsOf(moved), (f) => ({ ...f, folder: to })),
      )
    }
    for (const from of folders) await library.moveFolder(projectId, from, joinPath(to, baseOf(from)))
  },

  async moveFolder(projectId: ProjectId, from: string, to: string) {
    if (from === to) return
    const swap = (folder: string) => (inFolder(folder, from) ? to + folder.slice(from.length) : folder)
    setNewFolders(projectId, (all) => all.map(swap))
    const list = entryOf(projectId).library
    if (list.status === 'ready' && !list.files.some((f) => inFolder(f.folder, from))) return
    await write(
      projectId,
      (t) => api.call('files.move_folder', { ...t, from, to }),
      (all) => all.map((f) => ({ ...f, folder: swap(f.folder) })),
    )
  },

  tag(projectId: ProjectId, files: Ids, { add = [], remove = [] }: Tags) {
    void write(
      projectId,
      (t) => api.call('files.tag', { ...t, fileIds: idsOf(files), add, remove }),
      on(idsOf(files), (f) => ({
        ...f,
        tags: [...new Set([...f.tags.filter((x) => !remove.includes(x)), ...add])],
      })),
    )
  },

  async remove(projectId: ProjectId, files: Ids) {
    const [only] = files
    if (!only) return
    const ids = new Set(idsOf(files))
    const done = await write(
      projectId,
      (t) => api.call('files.delete', { ...t, fileIds: idsOf(files) }),
      (all) => all.filter((f) => !ids.has(f.id)),
    )
    if (!done) return
    notify(files.length > 1 ? text.files.deletedMany(files.length) : text.toast.deleted(only.name), {
      duration: 8000,
      action: { label: text.toast.restore, onAction: () => void library.restore(projectId, files) },
    })
  },

  async restore(projectId: ProjectId, files: Ids) {
    const done = await write(projectId, (t) => api.call('files.restore', { ...t, fileIds: idsOf(files) }))
    const [only] = done?.files ?? []
    if (!done || !only) return
    notify(done.count > 1 ? text.files.restoredMany(done.count) : text.toast.restored(only.name), { type: 'success' })
  },

  async restoreVersion(projectId: ProjectId, file: FileInfo, version: number) {
    const done = await write(projectId, (t) => api.call('files.restore_version', { ...t, fileId: file.id, version }))
    if (done) notify(text.files.versionRestored(version, done.version), { type: 'success' })
  },
}

/** One version's bytes; `?download` saves instead of showing. It answers only to someone who may see the file. */
export const contentUrl = (projectId: ProjectId, fileId: string, version: number) =>
  `/api/files/content/${projectId}/${fileId}/${version}`
