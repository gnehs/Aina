import { useCallback, useEffect, useState } from 'react'
import type { ChangeReceipt } from '../../server/src/registry'
import { ApiError, call, sendPiece, toAinaError } from './client'
import { page } from './page-data'
import { text } from './text'
import type { AinaError, AppFiles, FileInfo, FilesState, ListOptions, UploadOptions } from './types'

/** How many files are on their way at once. The rest of a large selection waits its turn here. */
const parallel = 4
/** After trouble, how long before each new try. A try that gets further starts the count again. */
const waits = [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]
const pollMs = 2000

let running = 0
const queue: (() => void)[] = []
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= parallel) await new Promise<void>((go) => queue.push(go))
  else running++
  try {
    return await work()
  } finally {
    const next = queue.shift()
    if (next) next()
    else running--
  }
}

/**
 * The version each file was last seen at. Kept apart from what the page has seen of its data (basis.ts):
 * looking at the files again is not having seen who changed a row meanwhile.
 */
const known = new Map<string, number>()
const saw = (id: string, at: number) => void known.set(id, Math.max(known.get(id) ?? 0, at))
const sawAll = (files: readonly FileInfo[], at: number) => {
  for (const f of files) saw(f.id, at)
}

const { inLine, versions } = page.basis
const now = async () => (await versions({})).basis

async function write<T>(ids: readonly string[], sent: Promise<{ value: T; change?: ChangeReceipt }>): Promise<T> {
  const { value, change } = await sent
  if (change) for (const id of ids) saw(id, change.rev)
  return value
}

/** Those who show the list, told when this page changed it. */
const watching = new Set<() => void>()
const changed = () => {
  for (const tell of watching) tell()
}

export const pause = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('online', done)
      signal?.removeEventListener('abort', done)
      if (signal?.aborted) reject(signal.reason)
      else resolve()
    }
    const timer = setTimeout(done, ms)
    window.addEventListener('online', done)
    signal?.addEventListener('abort', done)
  })

/** Trouble on the way, which goes by; everything else the server refused for a reason. */
export const passing = (e: unknown) => e instanceof ApiError && (e.code === 'offline' || e.code === 'internal')

async function bytesOf(piece: Blob): Promise<ArrayBuffer> {
  try {
    return await piece.arrayBuffer()
  } catch {
    throw new ApiError({ code: 'invalid', message: text.fileGone })
  }
}

/** The pieces one after another, until the answer is the listed file. The server says where to go on. */
async function sendAll(uploadId: string, chunkBytes: number, file: Blob, { onProgress, signal }: UploadOptions) {
  let sent = 0
  let tries = 0
  /** An empty piece asks how much is there; once everything is, it asks to have the file listed. */
  let ask = false
  const again = async (problem: unknown) => {
    const ms = waits[tries++]
    if (ms === undefined) throw problem
    await pause(ms, signal)
  }
  for (;;) {
    const from = sent
    const piece = ask ? file.slice(0, 0) : file.slice(sent, sent + chunkBytes)
    try {
      const onSent = (bytes: number) => onProgress?.(Math.min(from + bytes, file.size), file.size)
      const arrived = await sendPiece(uploadId, sent, await bytesOf(piece), { onSent, signal })
      if (!('received' in arrived)) return arrived
      sent = arrived.received
      if (sent !== from) tries = 0
      else if (!ask || sent >= file.size) {
        await again(new ApiError({ code: 'offline', message: text.uploadFailed }))
      }
      ask = sent >= file.size
    } catch (e) {
      if (!passing(e)) throw e
      await again(e)
      ask = true
    }
  }
}

async function upload(file: Blob, options: UploadOptions = {}): Promise<FileInfo> {
  const { folder = '', replace = false, signal } = options
  const name = options.name ?? (file instanceof File ? file.name : '')
  const { value: listed, change } = await inTurn(async () => {
    signal?.throwIfAborted()
    const { value } = await call('files.start_own_upload', { folder, name, size: file.size, replace })
    try {
      return await sendAll(value.uploadId, value.chunkBytes, file, options)
    } catch (e) {
      // What did arrive is of no more use, and holds a place until it is let go.
      void call('files.cancel_upload', { uploadId: value.uploadId }).catch(() => undefined)
      throw e
    }
  })
  if (change) saw(listed.id, change.rev)
  options.onProgress?.(file.size, file.size)
  changed()
  return listed
}

async function list(options: ListOptions = {}) {
  const { value } = await call('files.list_own', options)
  if (value.unchanged) return { files: [], total: 0 }
  sawAll(value.files, value.basis)
  return { files: value.files, total: value.total }
}

export const files: AppFiles = {
  list,
  upload,
  async rename(fileId, name) {
    const file = await inLine('files', async () => {
      const basis = known.get(fileId) ?? (await now())
      return write([fileId], call('files.rename', { basis, fileId, name }))
    })
    changed()
    return file
  },
  async remove(ids) {
    const all = typeof ids === 'string' ? [ids] : [...ids]
    await inLine('files', async () => {
      const unseen = all.every((id) => known.has(id)) ? 0 : await now()
      // Those seen at one time go together. A file this page has just kept is newer than its last look at the rest.
      for (const [basis, fileIds] of Map.groupBy(all, (id) => known.get(id) ?? unseen)) {
        await write(fileIds, call('files.delete', { basis, fileIds }))
      }
    })
    changed()
  },
}

export function useFiles(options: ListOptions = {}): FilesState {
  const [data, setData] = useState<{ files: FileInfo[]; total: number } | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  // A new object every render is the same question as long as it says the same.
  const wanted = JSON.stringify(options)
  useEffect(() => {
    let stopped = false
    let busy = false
    let missed = false
    let since: number | undefined
    const load = async () => {
      missed = busy
      if (busy || stopped) return
      busy = true
      try {
        const asked: ListOptions = JSON.parse(wanted)
        const { value } = await call('files.list_own', { ...asked, ...(since !== undefined && { since }) })
        if (stopped) return
        since = value.basis
        if (!value.unchanged) {
          sawAll(value.files, value.basis)
          setData({ files: value.files, total: value.total })
        }
        setError(null)
      } catch (e) {
        if (!stopped) setError(toAinaError(e))
      } finally {
        busy = false
        if (missed) void load()
      }
    }
    const poll = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const timer = setInterval(poll, pollMs)
    document.addEventListener('visibilitychange', poll)
    watching.add(load)
    void load()
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      watching.delete(load)
    }
  }, [wanted])
  return { data, error, refresh: useCallback(changed, []) }
}
