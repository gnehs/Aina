import { useSyncExternalStore } from 'react'
import { api, personHeader } from '../api/client'
import type { ChangeReceipt } from '../api/contract'
import type { NodeId, ProjectId } from '../domain'
import { text } from '../text'
import { failureOf } from './feedback'
import { type FileInfo, library, noteUploaded, onFolderMoved } from './files'

/**
 * Uploads live here and not in a page, so they go on while the person works elsewhere in Aina. Each file
 * is sent in pieces; the server says how much it has, so a lost connection, a server restart or a
 * cancelled piece costs at most the piece being sent.
 */
export type UploadStatus = 'waiting' | 'sending' | 'offline' | 'done' | 'failed'
export type Upload = {
  readonly id: number
  readonly projectId: ProjectId
  readonly folder: string
  readonly name: string
  readonly size: number
  readonly status: UploadStatus
  readonly sent: number
  /** Why it failed, or null. */
  readonly problem: string | null
  readonly result: FileInfo | null
  /** The page that shows how this one is getting on, so the tray does not while that page is open. */
  readonly shownBy: NodeId | null
}

const PARALLEL = 4
const RETRY_MS = [1000, 2000, 4000, 8000, 15_000] as const
/** A server that answers with an error, rather than not at all, is asked again only so many times. */
const SERVER_ERRORS = 5
const EMIT_MS = 100

type Job = {
  readonly file: File
  /** Where it goes. The folder may get another name on the way, while the server still has the old one. */
  folder: string
  uploadId: string | null
  chunkBytes: number
  abort: AbortController | null
}
const jobs = new Map<number, Job>()
let uploads: readonly Upload[] = []
let nextId = 1

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
const changed = new Map<number, Partial<Upload>>()
/** Progress of many files arrives far faster than anyone reads it, so it is shown in batches. */
function flush() {
  if (timer !== null) clearTimeout(timer)
  timer = null
  if (changed.size) {
    uploads = uploads.map((u) => {
      const patch = changed.get(u.id)
      return patch ? { ...u, ...patch } : u
    })
    changed.clear()
  }
  for (const l of listeners) l()
}
function update(id: number, patch: Partial<Upload>) {
  changed.set(id, { ...changed.get(id), ...patch })
  timer ??= setTimeout(flush, EMIT_MS)
}

export function useUploads(): readonly Upload[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => uploads,
  )
}

export const isActive = (u: Upload) => u.status === 'waiting' || u.status === 'sending' || u.status === 'offline'

const warnBeforeLeaving = (e: BeforeUnloadEvent) => e.preventDefault()
function syncLeaveWarning() {
  if (jobs.size) window.addEventListener('beforeunload', warnBeforeLeaving)
  else window.removeEventListener('beforeunload', warnBeforeLeaving)
}

export type Picked = { readonly file: File; readonly folder: string }

/** Who waits for one upload to end: told the listed file, or null when it was taken off the tray first. */
const waiting = new Map<number, (file: FileInfo | null) => void>()
export const whenUploaded = (id: number): Promise<FileInfo | null> => new Promise((resolve) => waiting.set(id, resolve))
function ended(id: number, file: FileInfo | null) {
  waiting.get(id)?.(file)
  waiting.delete(id)
}

/** Queues the files and returns their ids in the tray. */
export function addUploads(
  projectId: ProjectId,
  picked: readonly Picked[],
  shownBy: NodeId | null = null,
): readonly number[] {
  if (!picked.length) return []
  flush()
  const added = picked.map(({ file, folder }): Upload => {
    const id = nextId++
    jobs.set(id, { file, folder, uploadId: null, chunkBytes: 0, abort: null })
    queue.push(id)
    return {
      id,
      projectId,
      folder,
      name: file.name,
      size: file.size,
      status: 'waiting',
      sent: 0,
      problem: null,
      result: null,
      shownBy,
    }
  })
  uploads = [...uploads, ...added]
  flush()
  pump()
  return added.map((u) => u.id)
}

const queue: number[] = []
let running = 0

function pump() {
  while (running < PARALLEL) {
    const id = queue.shift()
    if (id === undefined) break
    const job = jobs.get(id)
    const upload = uploads.find((u) => u.id === id)
    if (!job || !upload) continue
    running++
    job.abort = new AbortController()
    void send(upload, job, job.abort.signal).finally(() => {
      running--
      syncLeaveWarning()
      pump()
    })
  }
  syncLeaveWarning()
}

type Answer =
  | { kind: 'received'; bytes: number }
  | { kind: 'done'; file: FileInfo; rev: number | null }
  | { kind: 'gone' }
  | { kind: 'refused'; message: string }
  | { kind: 'signed-out' }
  | { kind: 'server-error' }
  | { kind: 'no-answer' }
  | { kind: 'cancelled' }

type Wire =
  | { ok: true; received: number }
  | { ok: true; value: FileInfo; change?: ChangeReceipt }
  | { ok: false; error: { code: string; message: string }; received?: number }

function put(url: string, body: Blob, onProgress: (bytes: number) => void, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve) => {
    // fetch() cannot say how much of a request body has left.
    const xhr = new XMLHttpRequest()
    const stop = () => xhr.abort()
    const settle = (answer: Answer) => {
      signal.removeEventListener('abort', stop)
      resolve(answer)
    }
    signal.addEventListener('abort', stop)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onerror = () => settle({ kind: 'no-answer' })
    xhr.onabort = () => settle({ kind: 'cancelled' })
    xhr.onload = () => settle(answerOf(xhr))
    xhr.open('PUT', url)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    for (const [name, value] of Object.entries(personHeader())) xhr.setRequestHeader(name, value)
    xhr.send(body)
  })
}

function answerOf(xhr: XMLHttpRequest): Answer {
  let body: Wire
  try {
    body = JSON.parse(xhr.responseText) as Wire
  } catch {
    // A proxy in front of a server that is restarting answers with a page of its own.
    return { kind: 'no-answer' }
  }
  if (body.ok) {
    if ('value' in body) return { kind: 'done', file: body.value, rev: body.change?.rev ?? null }
    return { kind: 'received', bytes: body.received }
  }
  if (body.received !== undefined) return { kind: 'received', bytes: body.received }
  if (xhr.status === 401) return { kind: 'signed-out' }
  if (xhr.status === 404) return { kind: 'gone' }
  if (body.error.code === 'internal') return { kind: 'server-error' }
  return { kind: 'refused', message: body.error.message }
}

/** Waits for `ms`, or until the browser says the network is back. False when cancelled meanwhile. */
function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(t)
      window.removeEventListener('online', wake)
      signal.removeEventListener('abort', wake)
      resolve(!signal.aborted)
    }
    const t = setTimeout(wake, ms)
    window.addEventListener('online', wake)
    signal.addEventListener('abort', wake)
  })
}

const readable = (file: File) =>
  file
    .slice(0, 1)
    .arrayBuffer()
    .then(() => true)
    .catch(() => false)

function park(id: number, job: Job, problem: string) {
  job.abort = null
  // Kept for "try again"; a page left with only failed files has nothing running to warn about.
  parked.set(id, job)
  jobs.delete(id)
  update(id, { status: 'failed', problem })
}

/** The login has ended or is someone else's now. Nothing more goes out until the person asks for it. */
function stopSignedOut(id: number, job: Job) {
  park(id, job, text.files.upload.signedOut)
  for (const waiting of queue.splice(0)) {
    const next = jobs.get(waiting)
    if (next) park(waiting, next, text.files.upload.signedOut)
  }
}

/** The server lists an upload where it started. When that folder was renamed meanwhile, the file goes after it. */
async function follow({ id, projectId }: Upload, folder: string, file: FileInfo, rev: number | null) {
  if (file.folder === folder) return
  const moved = rev !== null && (await library.move({ projectId, basis: rev }, [file], [], folder))
  if (!moved) update(id, { folder: file.folder })
}

onFolderMoved((projectId, renamed) => {
  for (const u of uploads) {
    const job = jobs.get(u.id) ?? parked.get(u.id)
    if (u.projectId !== projectId || !job) continue
    job.folder = renamed(job.folder)
    update(u.id, { folder: job.folder })
  }
})

async function send(upload: Upload, job: Job, signal: AbortSignal) {
  const { id, projectId } = upload
  const { file } = job
  const fail = (problem: string) => park(id, job, problem)
  let sent = 0
  let quiet = 0
  let serverErrors = 0
  let restarts = 0
  /** After trouble, an empty piece asks how much arrived instead of sending bytes the server may have. */
  let ask = job.uploadId !== null

  const waitForServer = async () => {
    update(id, { status: 'offline' })
    const ms = RETRY_MS[Math.min(quiet++, RETRY_MS.length - 1)] ?? 15_000
    return pause(ms, signal)
  }

  while (!signal.aborted) {
    if (job.uploadId === null) {
      try {
        const { folder } = job
        const started = await api.call('files.start_upload', { projectId, folder, name: file.name, size: file.size })
        if (signal.aborted) {
          abandon(projectId, started.uploadId)
          return
        }
        job.uploadId = started.uploadId
        job.chunkBytes = started.chunkBytes
        sent = 0
        // The server may spell the folder another way; one renamed meanwhile stays renamed.
        if (job.folder === folder) job.folder = started.folder
        update(id, { status: 'sending', sent, name: started.name, folder: job.folder })
      } catch (error) {
        const f = failureOf(error)
        if (f.code === 'unauthenticated') return stopSignedOut(id, job)
        if (f.code !== 'network') return fail(f.code === 'not_found' ? text.files.upload.noAccess : f.message)
        if (await waitForServer()) continue
        return
      }
    }
    const piece = ask ? file.slice(0, 0) : file.slice(sent, sent + job.chunkBytes)
    const url = `/api/files/uploads/${projectId}/${job.uploadId}?offset=${sent}`
    const from = sent
    const answer = await put(url, piece, (n) => update(id, { status: 'sending', sent: from + n }), signal)
    switch (answer.kind) {
      case 'cancelled':
        return
      case 'done':
        jobs.delete(id)
        update(id, { status: 'done', sent: file.size, result: answer.file })
        noteUploaded(projectId, answer.file, answer.rev)
        ended(id, answer.file)
        void follow(upload, job.folder, answer.file, answer.rev)
        return
      case 'received': {
        const moved = answer.bytes !== sent
        sent = answer.bytes
        update(id, { status: 'sending', sent })
        if (moved || ask) {
          quiet = 0
          ask = false
          // The last piece may be in while listing it failed: the server waits for one empty piece to list it.
          if (sent < file.size || moved) continue
        }
        // No progress: another connection of this upload is still being given up on the server's side.
        if (!(await pause(RETRY_MS[Math.min(quiet++, RETRY_MS.length - 1)] ?? 15_000, signal))) return
        ask = true
        continue
      }
      case 'gone':
        // Expired, or belonging to a login that has ended. The file is still here, so it starts over. With
        // someone else logged in, both this piece and the start are answered 401 instead.
        if (restarts++ >= 2) return fail(text.files.upload.noAccess)
        job.uploadId = null
        ask = false
        continue
      case 'signed-out':
        // Any action finds the login gone and brings up the login page.
        void api.call('account.me', {}).catch(() => undefined)
        return stopSignedOut(id, job)
      case 'refused':
        return fail(answer.message)
      case 'server-error':
        if (serverErrors++ >= SERVER_ERRORS) return fail(text.files.upload.serverError)
        ask = true
        if (await waitForServer()) continue
        return
      case 'no-answer':
        if (!(await readable(file))) return fail(text.files.upload.unreadable)
        ask = true
        if (await waitForServer()) continue
        return
    }
  }
}

const parked = new Map<number, Job>()

/** The server drops half files by itself after a day; saying so frees the space now. */
const abandon = (projectId: ProjectId, uploadId: string) =>
  void api.call('files.cancel_upload', { projectId, uploadId }).catch(() => undefined)

export function retryUploads(ids: readonly number[]) {
  for (const id of ids) {
    const job = parked.get(id)
    if (!job) continue
    parked.delete(id)
    jobs.set(id, job)
    queue.push(id)
    update(id, { status: 'waiting', problem: null })
  }
  flush()
  pump()
}

/** Stops what is still running and takes the files off the tray. What the server already listed stays. */
export function dropUploads(ids: readonly number[]) {
  const gone = new Set(ids)
  const dropped = uploads.filter((u) => gone.has(u.id))
  for (const u of dropped) {
    const job = jobs.get(u.id) ?? parked.get(u.id)
    jobs.delete(u.id)
    parked.delete(u.id)
    changed.delete(u.id)
    job?.abort?.abort()
    if (job?.uploadId) abandon(u.projectId, job.uploadId)
  }
  uploads = uploads.filter((u) => !gone.has(u.id))
  for (const id of ids) ended(id, null)
  flush()
  syncLeaveWarning()
}
