import { writeMetaFor } from '../actions/services'
import { commit } from '../changes/committer'
import { type FileId, newId, type ProjectId } from '../core/ids'
import type { FileInfo } from '../kinds/files/library'
import { filesTable, versionsTable } from '../kinds/files/tables'
import type { TestUser, World } from './world'

export type Listed = { basis: number; total: number; files: FileInfo[]; usage: { usedBytes: number } }

export const bytesOf = (content: string | Uint8Array): Uint8Array<ArrayBuffer> =>
  typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content)

/** A connection that brings `content` and then neither goes on nor ends. `taken`: the server has written that and asks for more. */
export function hangingAfter(content: string) {
  const asked = Promise.withResolvers<void>()
  let pulls = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (pulls++ === 0) return c.enqueue(bytesOf(content))
        asked.resolve()
        return new Promise(() => undefined)
      },
      cancel() {
        cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  return { body, taken: asked.promise, cancelled: () => cancelled }
}

/** Many rows of the list in one write, with no content behind them: for tests of how the list is arranged. */
export function putFiles(
  w: World,
  who: TestUser,
  projectId: ProjectId,
  file: (i: number) => { name: string; folder?: string; deleted?: boolean },
  count: number,
): FileId[] {
  const h = w.aina.gate.open(who.session, projectId, { mode: 'write', role: 'use' })
  if (!h.ok) throw new Error(`putFiles: ${h.error.code}`)
  const at = new Date().toISOString()
  const by = JSON.stringify({ kind: 'human', userId: who.id, name: '測試' })
  const ids = Array.from({ length: count }, () => newId.file())
  commit(h.value, writeMetaFor(w.aina.aina, who.session, 'test.files', {}), 'unchecked', (tx) => {
    for (const [i, file_id] of ids.entries()) {
      const { name, folder = '', deleted = false } = file(i)
      const body = { sha256: '0'.repeat(64), size: 0, mime: 'text/plain', created_at: at, created_by: by }
      tx.put(versionsTable, { file_id, version: 1, ...body })
      tx.put(filesTable, { file_id, folder, name, version: 1, tags: '[]', deleted_at: deleted ? at : null })
    }
  })
  return ids
}

/**
 * The library as a browser with a real login cookie, or an agent's curl, uses it: through the HTTP
 * app, so permission checks, headers and streaming are the real ones.
 */
export function filesClient(w: World, who: TestUser, projectId: string, site = 'http://localhost:3000') {
  const cookie = `aina_login=${w.login(who.id)}`
  const app = () => w.aina.http()
  const request = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    app().request(path.startsWith('http') ? path : `${site}${path}`, {
      ...init,
      headers: { cookie, origin: site, ...init.headers },
    })
  const client = {
    request,
    /** No cookie and no Origin: what curl sends. */
    curl: (url: string, init: RequestInit = {}) => app().request(url, init),
    start: (name: string, size: number, folder = '') =>
      w.ok<{ uploadId: string; name: string; folder: string }>(who.session, 'files.start_upload', {
        projectId,
        folder,
        name,
        size,
      }),
    async send(uploadId: string, offset: number, piece: string | Uint8Array | ReadableStream<Uint8Array>) {
      const body = piece instanceof ReadableStream ? piece : bytesOf(piece)
      const res = await request(`/api/files/uploads/${projectId}/${uploadId}?offset=${offset}`, { method: 'PUT', body })
      return { status: res.status, body: (await res.json()) as Sent }
    },
    async upload(name: string, content: string | Uint8Array, folder = ''): Promise<FileInfo> {
      const { uploadId } = await client.start(name, bytesOf(content).length, folder)
      const r = await client.send(uploadId, 0, content)
      if (!r.body.value) throw new Error(`upload failed: ${JSON.stringify(r)}`)
      return r.body.value
    },
    list: (input: object = {}) => w.ok<Listed>(who.session, 'files.list', { projectId, limit: 20_000, ...input }),
    async basis() {
      return (await client.list()).basis
    },
    /** A write action on the newest clock. */
    async write<T = unknown>(action: string, input: object): Promise<T> {
      return w.ok<T>(who.session, action, { projectId, basis: await client.basis(), ...input })
    },
    content: (f: { id: string; version: number }, query = '', headers: Record<string, string> = {}) =>
      request(`/api/files/content/${projectId}/${f.id}/${f.version}${query}`, { headers }),
    async text(f: { id: string; version: number }) {
      const res = await client.content(f)
      return res.status === 200 ? await res.text() : res.status
    },
  }
  return client
}

type Sent = {
  ok: boolean
  received?: number
  value?: FileInfo
  error?: { code: string; message: string }
}
