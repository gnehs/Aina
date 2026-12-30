import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { ActionError, ChangeReceipt, Input, Output } from '../api/contract'
import type { ProjectId } from '../domain'
import { text } from '../text'
import { actorName, failureOf, notify, reportFailure, whyOf } from './feedback'
import { latest } from './latest'
import { getWorkspace, useWorkspace, workspace } from './workspace'

type Listed = Extract<Output<'files.list'>, { unchanged: false }>
export type FileInfo = Listed['files'][number]
export type FileUsage = Listed['usage']
export type AppFolder = Listed['appFolders'][number]
type ConflictRow = Extract<ActionError, { code: 'conflict' }>['rows'][number]
export type FileVersion = Output<'files.get'>['versions'][number]

/** A project's files as shown. The whole list is held, so folders, filters and sorting answer at once. */
export type Library =
  | { readonly status: 'loading' | 'missing' | 'failed' }
  | {
      readonly status: 'ready'
      readonly files: readonly FileInfo[]
      readonly total: number
      readonly usage: FileUsage
      /** Folders that apps keep their files in. */
      readonly appFolders: readonly AppFolder[]
    }

/** The most the server lists at once. Past it the page says that the list is cut. */
const LIST_LIMIT = 20_000
/** The whole list is read again each time, so not for every write while an agent is at work. */
const APART_MS = 4000
/** A request without an answer by then counts as a lost connection. Without an end it would hold up every later one. */
const ANSWER_MS = 30_000

type Change<T> = (all: readonly T[]) => readonly T[]
/** A change made here, laid over what the server last said until a read has it too. `rev` is null until it is saved. */
type Local = { readonly files?: Change<FileInfo>; folders?: Change<string>; rev: number | null }

type List = {
  answer: Listed | null
  /** When it was last asked for. */
  askedAt: number
  /** Why there is no answer. */
  status: 'loading' | 'missing' | 'failed'
  shown: Library | null
  readonly read: () => Promise<void>
}
type Held = {
  readonly live: List
  readonly trash: List
  /** Every version of the project that came from a write of this tab. */
  readonly own: Set<number>
  locals: readonly Local[]
  /** Files that finished uploading here after the list was read. */
  readonly uploads: Map<string, { readonly file: FileInfo; readonly rev: number }>
  /** Folders made here that hold nothing yet. A folder is the files in it, so these live only in this tab. */
  folders: readonly string[]
  shownFolders: readonly string[] | null
  writing: Promise<unknown>
}

const projects = new Map<ProjectId, Held>()
function heldOf(projectId: ProjectId): Held {
  const known = projects.get(projectId)
  if (known) return known
  const listOf = (trash: boolean): List => ({
    answer: null,
    askedAt: 0,
    status: 'loading',
    shown: null,
    read: latest(() => read(projectId, trash)),
  })
  const fresh: Held = {
    live: listOf(false),
    trash: listOf(true),
    own: new Set(),
    locals: [],
    uploads: new Map(),
    folders: [],
    shownFolders: null,
    writing: Promise.resolve(),
  }
  projects.set(projectId, fresh)
  return fresh
}

const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
function changed(held: Held) {
  held.live.shown = null
  held.trash.shown = null
  held.shownFolders = null
  for (const l of listeners) l()
}

function libraryOf(held: Held, list: List): Library {
  if (list.shown) return list.shown
  const { answer } = list
  if (!answer) list.shown = { status: list.status }
  else {
    let files: readonly FileInfo[] = answer.files
    if (list === held.live) {
      if (held.uploads.size)
        files = [...files.filter((f) => !held.uploads.has(f.id)), ...[...held.uploads.values()].map((u) => u.file)]
      for (const l of held.locals) if (l.files) files = l.files(files)
    }
    const total = answer.total + files.length - answer.files.length
    list.shown = { status: 'ready', files, total, usage: answer.usage, appFolders: answer.appFolders }
  }
  return list.shown
}
export const heldFolders = (projectId: ProjectId): readonly string[] => {
  const held = heldOf(projectId)
  held.shownFolders ??= held.locals.reduce((all, l) => l.folders?.(all) ?? all, held.folders)
  return held.shownFolders
}

async function read(projectId: ProjectId, trash: boolean): Promise<void> {
  const held = heldOf(projectId)
  const list = trash ? held.trash : held.live
  list.askedAt = Date.now()
  const since = list.answer ? { since: list.answer.basis } : {}
  try {
    const signal = AbortSignal.timeout(ANSWER_MS)
    const r = await api.call('files.list', { projectId, deleted: trash, limit: LIST_LIMIT, ...since }, { signal })
    if (r.unchanged) return
    list.answer = r
    if (!trash) {
      held.locals = held.locals.filter((l) => l.rev === null || l.rev > r.basis)
      for (const [id, u] of held.uploads) if (u.rev <= r.basis) held.uploads.delete(id)
    }
  } catch (error) {
    const { code } = failureOf(error)
    if (list.answer && code === 'network') return
    list.answer = null
    list.status = code === 'not_found' ? 'missing' : 'failed'
  }
  changed(held)
}

export function refreshLibrary(projectId: ProjectId, trash = false): Promise<void> {
  const held = heldOf(projectId)
  return (trash ? held.trash : held.live).read()
}

/** The list while a page shows it: read on opening, after every write, and when the clock of the project says that others wrote. */
export function useLibrary(projectId: ProjectId, trash = false): Library {
  const revision = useWorkspace((s) => s.revision)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => void refreshLibrary(projectId, trash), [projectId, trash, revision])
  const clock = useWorkspace((s) => s.clocks[projectId] ?? 0)
  useEffect(() => {
    const look = () => {
      const { live, trash: gone } = heldOf(projectId)
      const { answer, askedAt } = trash ? gone : live
      const current = answer !== null && answer.basis >= clock
      if (current || document.visibilityState !== 'visible' || Date.now() - askedAt < APART_MS) return
      void refreshLibrary(projectId, trash)
    }
    look()
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [projectId, trash, clock])
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === 'visible') void refreshLibrary(projectId, trash)
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [projectId, trash])
  return useSyncExternalStore(subscribe, () => heldLibrary(projectId, trash))
}
/** The list as last read, without reading it: for what only shows beside something that does. */
export function useHeldLibrary(projectId: ProjectId): Library {
  return useSyncExternalStore(subscribe, () => heldLibrary(projectId))
}
export function heldLibrary(projectId: ProjectId, trash = false): Library {
  const held = heldOf(projectId)
  return libraryOf(held, trash ? held.trash : held.live)
}

/** A finished upload shows at once; the list is read again soon after, once for many. */
const settling = new Map<ProjectId, ReturnType<typeof setTimeout>>()
export function noteUploaded(projectId: ProjectId, file: FileInfo, rev: number | null) {
  const held = heldOf(projectId)
  if (rev !== null) {
    held.own.add(rev)
    if (held.live.answer && held.live.answer.basis < rev) {
      held.uploads.set(file.id, { file, rev })
      changed(held)
    }
  }
  if (settling.has(projectId)) return
  settling.set(
    projectId,
    setTimeout(() => {
      settling.delete(projectId)
      workspace.contentChanged()
    }, 1000),
  )
}

export function useNewFolders(projectId: ProjectId): readonly string[] {
  return useSyncExternalStore(subscribe, () => heldFolders(projectId))
}
export function setNewFolders(projectId: ProjectId, change: Change<string>) {
  const held = heldOf(projectId)
  held.folders = change(held.folders)
  changed(held)
}

/**
 * What the person was looking at when they began a change: when a name's box or a dialog opened, or when a
 * button was pressed. The change is sent with it however long it takes, so whatever someone else did in
 * between is a conflict and not something to write over.
 */
export type Edit = { readonly projectId: ProjectId; readonly basis: number }
export const beginEdit = (projectId: ProjectId, trash = false): Edit => {
  const held = heldOf(projectId)
  return { projectId, basis: (trash ? held.trash : held.live).answer?.basis ?? 0 }
}

type Sent<T> = { value: T; change?: ChangeReceipt }
type Send<T> = (target: Edit, options: { signal: AbortSignal }) => Promise<Sent<T>>

/** How often a write is sent again because uploads of this tab keep landing in what it changes. */
const OWN_CONFLICTS = 5

/**
 * Sends with the edit's basis, moved past this tab's own writes and nobody else's: while the clock went up
 * one by one with them, and when the server answers that they are all that stands in the way.
 */
async function deliver<T>(held: Held, edit: Edit, send: Send<T>): Promise<Sent<T>> {
  let { basis } = edit
  while (held.own.has(basis + 1)) basis++
  for (let sent = 1; ; sent++) {
    try {
      return await send({ ...edit, basis }, { signal: AbortSignal.timeout(ANSWER_MS) })
    } catch (error) {
      const f = failureOf(error)
      if (f.code !== 'conflict') throw error
      await refreshLibrary(edit.projectId)
      if (sent > OWN_CONFLICTS || !f.rows.every((r) => held.own.has(r.rev))) throw error
      basis = f.rows.reduce((max, r) => Math.max(max, r.rev), basis)
    }
  }
}

async function lastWriterOf(projectId: ProjectId, row: ConflictRow | undefined): Promise<string | null> {
  const id = row?.key[0]
  if (!row || typeof id !== 'string') return null
  try {
    const asked = { projectId, row: { table: row.table, key: [id] }, limit: 1 }
    const { changes } = await api.call('history.read_changes', asked)
    const by = changes[0]?.actor
    // Their own other tab or device: a name there would read as someone else.
    const mine = by?.kind === 'human' && by.userId === getWorkspace().me?.id
    return by && !mine ? actorName(by) : null
  } catch {
    return null
  }
}

type Apply = {
  readonly files?: Change<FileInfo>
  readonly folders?: Change<string>
  /** Does it all again after a lost connection. */
  readonly retry: () => void
  /** Tells the person that it was turned down, for a change with something they typed in it. */
  readonly refused?: (title: string, why: string) => void
}

/**
 * One write to the list: shown at once, then sent; taken back as soon as it fails. Writes to a project go
 * out one at a time, so each knows which version the one before it made.
 */
function write<T>(edit: Edit, send: Send<T>, { retry, refused, ...change }: Apply): Promise<Sent<T> | undefined> {
  const { projectId } = edit
  const held = heldOf(projectId)
  const local: Local = { ...change, rev: null }
  held.locals = [...held.locals, local]
  changed(held)

  const takeBack = () => {
    held.locals = held.locals.filter((l) => l !== local)
    changed(held)
  }
  const saved = (rev: number) => {
    held.own.add(rev)
    held.folders = local.folders?.(held.folders) ?? held.folders
    if ((held.live.answer?.basis ?? 0) >= rev) return takeBack()
    local.folders = undefined
    local.rev = rev
    changed(held)
  }
  const explain = async (error: unknown) => {
    const f = failureOf(error)
    if (f.code === 'conflict') {
      const body = text.toast.conflictBody(
        await lastWriterOf(
          projectId,
          f.rows.find((r) => !held.own.has(r.rev)),
        ),
      )
      if (refused) refused(text.toast.conflict, body)
      else notify(text.toast.conflict, { type: 'warning', description: body, duration: 9000 })
    } else if (refused && (f.code === 'not_allowed' || f.code === 'invalid')) {
      refused(text.toast.invalid, whyOf(f))
    } else reportFailure(error, retry)
  }
  const task = async () => {
    try {
      const sent = await deliver(held, edit, send)
      if (sent.change) saved(sent.change.rev)
      else takeBack()
      return sent
    } catch (error) {
      takeBack()
      void explain(error)
      return undefined
    } finally {
      workspace.contentChanged()
    }
  }
  const next = held.writing.then(task)
  held.writing = next
  return next
}

const on = (ids: readonly string[], change: (f: FileInfo) => FileInfo): Change<FileInfo> => {
  const wanted = new Set(ids)
  return (files) => files.map((f) => (wanted.has(f.id) ? change(f) : f))
}

type FolderMoved = (projectId: ProjectId, renamed: (folder: string) => string) => void
const folderMoved = new Set<FolderMoved>()
/** Runs when a folder got another name or place, so files still on their way to it can follow. */
export function onFolderMoved(listener: FolderMoved) {
  folderMoved.add(listener)
}

export const inFolder = (folder: string, root: string) =>
  root === '' || folder === root || folder.startsWith(`${root}/`)

export const parentOf = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
export const baseOf = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)

type Ids = readonly FileInfo[]
const idsOf = (files: Ids) => files.map((f) => f.id)
type Tags = Pick<Input<'files.tag'>, 'add' | 'remove'>

/** What was typed stays in the message until it is closed, with a way to use it. */
export const offerAgain = (name: string, again: (name: string) => void) => (title: string, why: string) =>
  notify(title, {
    type: 'warning',
    description: text.joins.passage([why, text.files.typed(name)]),
    duration: Number.POSITIVE_INFINITY,
    action: { label: text.files.renameAgain, onAction: () => again(name) },
  })

export const library = {
  /** `again` offers the name that was turned down for another try. */
  rename(edit: Edit, file: FileInfo, name: string, again: (name: string) => void) {
    if (name === file.name) return
    void write(edit, (t, o) => api.commit('files.rename', { ...t, fileId: file.id, name }, o), {
      files: on([file.id], (f) => ({ ...f, name })),
      retry: () => library.rename(edit, file, name, again),
      refused: offerAgain(name, again),
    })
  },

  /** Moves files and whole folders under `to`. Folders keep their own name there. False when any of it failed. */
  async move(edit: Edit, files: Ids, folders: readonly string[], to: string): Promise<boolean> {
    const moved = files.filter((f) => f.folder !== to)
    if (moved.length) {
      const done = await write(
        edit,
        (t, o) => api.commit('files.move', { ...t, fileIds: idsOf(moved), folder: to }, o),
        {
          files: on(idsOf(moved), (f) => ({ ...f, folder: to })),
          retry: () => void library.move(edit, files, folders, to),
        },
      )
      if (!done) return false
    }
    for (const from of folders) if (!(await library.moveFolder(edit, from, joinPath(to, baseOf(from))))) return false
    return true
  },

  async moveFolder(edit: Edit, from: string, to: string, again?: (name: string) => void): Promise<boolean> {
    if (from === to) return true
    const { projectId } = edit
    const renamed = (folder: string) => (inFolder(folder, from) ? to + folder.slice(from.length) : folder)
    const folders: Change<string> = (all) => all.map(renamed)
    const list = heldLibrary(projectId)
    if (list.status === 'ready' && !list.files.some((f) => inFolder(f.folder, from))) setNewFolders(projectId, folders)
    else {
      const done = await write(edit, (t, o) => api.commit('files.move_folder', { ...t, from, to }, o), {
        files: (all) => all.map((f) => ({ ...f, folder: renamed(f.folder) })),
        folders,
        retry: () => void library.moveFolder(edit, from, to, again),
        ...(again && { refused: offerAgain(baseOf(to), again) }),
      })
      if (!done) return false
    }
    for (const l of folderMoved) l(projectId, renamed)
    return true
  },

  tag(edit: Edit, files: Ids, tags: Tags) {
    const { add = [], remove = [] } = tags
    void write(edit, (t, o) => api.commit('files.tag', { ...t, fileIds: idsOf(files), add, remove }, o), {
      files: on(idsOf(files), (f) => ({
        ...f,
        tags: [...new Set([...f.tags.filter((x) => !remove.includes(x)), ...add])],
      })),
      retry: () => library.tag(edit, files, tags),
    })
  },

  /** `folders` are the ones deleted with everything in them. `said` replaces the usual notice. */
  async remove(edit: Edit, files: Ids, folders: readonly string[] = [], said?: string) {
    const { projectId } = edit
    const left: Change<string> = (all) => all.filter((f) => !folders.some((p) => inFolder(f, p)))
    const [only] = files
    if (!only) return setNewFolders(projectId, left)
    const ids = new Set(idsOf(files))
    const done = await write(edit, (t, o) => api.commit('files.delete', { ...t, fileIds: idsOf(files) }, o), {
      files: (all) => all.filter((f) => !ids.has(f.id)),
      folders: left,
      retry: () => void library.remove(edit, files, folders),
    })
    if (!done) return
    const deleted = { projectId, basis: done.change?.rev ?? edit.basis }
    notify(said ?? (files.length > 1 ? text.files.deletedMany(files.length) : text.toast.deleted(only.name)), {
      duration: 8000,
      action: { label: text.toast.restore, onAction: () => void library.restore(deleted, files) },
    })
  },

  async restore(edit: Edit, files: Ids) {
    const done = await write(edit, (t, o) => api.commit('files.restore', { ...t, fileIds: idsOf(files) }, o), {
      retry: () => void library.restore(edit, files),
    })
    const [only] = done?.value.files ?? []
    if (!done || !only) return
    const { count } = done.value
    notify(count > 1 ? text.files.restoredMany(count) : text.toast.restored(only.name), { type: 'success' })
  },

  async restoreVersion(edit: Edit, file: FileInfo, version: number) {
    const done = await write(
      edit,
      (t, o) => api.commit('files.restore_version', { ...t, fileId: file.id, version }, o),
      { retry: () => void library.restoreVersion(edit, file, version) },
    )
    if (done) notify(text.files.versionRestored(version, done.value.version), { type: 'success' })
  },
}
