import type { ChangeReceipt } from '../../server/src/registry'
import { ApiError, call, sendPiece } from './client'
import { createShelf, type Question } from './live'
import { page, poll } from './page-data'
import { text } from './text'
import type { AppFiles, FileInfo, FilesState, ListOptions, UploadOptions } from './types'
import { useAnswer } from './use-answer'

/** How many files are on their way at once. The rest of a large selection waits its turn here. */
const parallel = 4
/** After trouble, how long before each new try. A try that gets further starts the count again. */
const waits = [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]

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

/** When it was done: null if everything was so already. */
async function write<T>(ids: readonly string[], sent: Promise<{ value: T; change?: ChangeReceipt }>) {
  const { value, change } = await sent
  if (change) for (const id of ids) saw(id, change.rev)
  return { value, rev: change?.rev ?? null }
}

type Files = { readonly files: FileInfo[]; readonly total: number }
export const lists = createShelf<Files, ListOptions>(poll)
/**
 * The newest clock a change asked for now may go by. A list that is back on the screen may be older than other looks
 * at the same files, and nobody has checked it yet: then it is that list's.
 */
const newest = () =>
  Math.min(
    ...lists
      .shown()
      .filter((e) => !e.checked)
      .map((e) => e.basis),
  )

/** Shows a change before it is done, and reads the lists again after it, or takes it back. */
async function atOnce<T>(onTop: (said: Files) => Files, work: () => Promise<{ value: T; rev: number | null }>) {
  const settle = lists.pend(null, onTop)
  try {
    const { value, rev } = await work()
    settle(rev)
    if (rev !== null) lists.refreshAll(rev)
    return value
  } catch (e) {
    settle(null)
    throw e
  }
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
  lists.refreshAll(change?.rev)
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
  rename(fileId, name) {
    const most = newest()
    return atOnce(
      ({ files, total }) => ({ files: files.map((f) => (f.id === fileId ? { ...f, name } : f)), total }),
      () =>
        inLine('files', async () => {
          const basis = Math.min(most, known.get(fileId) ?? (await now()))
          return write([fileId], call('files.rename', { basis, fileId, name }))
        }),
    )
  },
  remove(ids) {
    const all = typeof ids === 'string' ? [ids] : [...ids]
    const most = newest()
    return atOnce(
      ({ files, total }) => {
        const left = files.filter((f) => !all.includes(f.id))
        return { files: left, total: total - (files.length - left.length) }
      },
      () =>
        inLine('files', async () => {
          const unseen = all.every((id) => known.has(id)) ? 0 : await now()
          let last: number | null = null
          // Those seen at one time go together. A file this page has just kept is newer than its last look at the rest.
          for (const [basis, fileIds] of Map.groupBy(all, (id) => Math.min(most, known.get(id) ?? unseen))) {
            const { rev } = await write(fileIds, call('files.delete', { basis, fileIds }))
            last = rev ?? last
            // Those stay away even if the rest is refused.
            if (rev !== null) lists.refreshAll(rev)
          }
          return { value: undefined, rev: last }
        }),
    )
  },
}

export const filesOf = (options: ListOptions): Question<Files, ListOptions> => {
  const key = JSON.stringify(options)
  return {
    key,
    asked: options,
    // Files belong to no node, and the server says for itself whether there is anything new.
    ofAll: true,
    nodes: () => [],
    async ask(since) {
      const asked = JSON.parse(key) as ListOptions
      const { value } = await call('files.list_own', { ...asked, ...(since !== null && { since }) })
      if (value.unchanged) return { basis: value.basis, value: null }
      sawAll(value.files, value.basis)
      return { basis: value.basis, value: { files: value.files, total: value.total } }
    },
    shown: (said) => said,
  }
}

/** Every list of the page. */
const refresh = () => lists.refreshAll()

export const useFiles = (options: ListOptions = {}): FilesState => ({
  ...useAnswer<Files, ListOptions, Files>(lists, filesOf(options)),
  refresh,
})
