import type { AppendResult, Files, ServedFile } from '../actions/files'
import type { Invoke } from '../actions/invoke'
import type { PictureCache } from '../actions/picture-cache'
import { principalOf, type Session } from '../core/actor'
import type { FileId, ProjectId, UploadId } from '../core/ids'
import { needsSmaller, sizeAsked } from '../core/pictures'
import { FileIdSchema, ProjectIdSchema, UploadIdSchema, z } from '../core/schema'
import { type Continuing, whileAllowed } from '../core/streams'
import { text } from '../core/text'
import type { Visitor } from '../core/visitor'
import type { Registry } from '../registry'
import { renderOutcome, statusOf } from './render'

/**
 * The bytes of files, in and out. Uploaded content is served from Aina's own origin, so these headers
 * are what keeps it from ever acting as a page of Aina: nothing outside a short list of passive types
 * is shown in place, everything else arrives as a nameless download, and even a document that a
 * browser did render would be sandboxed, in an origin of its own, with no script and no requests.
 */
const inlineTypes: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/flac',
  'application/pdf',
])

/** For a file someone sent: even opened as a page it runs and loads nothing. */
export const contentPolicy = "default-src 'none'; frame-ancestors 'self'; sandbox"

/** RFC 6266: a plain ASCII name for old clients, the real one in UTF-8. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encoded}`
}

/** One range of a `Range` header. null: none asked for, or a form this server answers with the whole file. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'outside' | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (m[1] === '' && m[2] === '')) return null
  const [from, to] = [m[1], m[2]]
  if (from === '') {
    const length = Math.min(Number(to), size)
    return length === 0 ? 'outside' : { start: size - length, end: size - 1 }
  }
  const start = Number(from)
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1)
  if (to !== '' && Number(to) < start) return null
  return start >= size ? 'outside' : { start, end }
}

/** What keeps every answer about a file's content from being more than that. */
const guarded = () => ({
  'content-security-policy': contentPolicy,
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  vary: 'Cookie, Authorization',
})

/**
 * The same address once more. An <img> follows and waits again, the permission is checked again, and a
 * browser gives up after about twenty.
 */
function askAgain(request: Request): Response {
  const { pathname, search } = new URL(request.url)
  const headers = { ...guarded(), 'cache-control': 'private, no-store', location: `${pathname}${search}` }
  return new Response(null, { status: 307, headers })
}

/**
 * `private, no-cache`: a browser may keep a copy but must ask before each use, and asking checks the
 * permission again. A signed link's answer is not kept at all.
 */
export function fileResponse(
  request: Request,
  file: Omit<ServedFile, 'fileId' | 'version'> & Partial<Continuing>,
  opts: { inline: boolean; link: boolean },
): Response {
  const etag = `"${file.sha256}"`
  const shown = opts.inline && inlineTypes.has(file.mime)
  const headers = new Headers({
    ...guarded(),
    'cache-control': opts.link ? 'private, no-store' : 'private, no-cache',
    etag,
    'accept-ranges': 'bytes',
  })
  if (!opts.link && request.headers.get('if-none-match')?.includes(etag))
    return new Response(null, { status: 304, headers })
  headers.set('content-type', inlineTypes.has(file.mime) ? file.mime : 'application/octet-stream')
  headers.set('content-disposition', contentDisposition(shown ? 'inline' : 'attachment', file.name))

  const asked = request.headers.get('range')
  const ifRange = request.headers.get('if-range')
  const range = ifRange === null || ifRange === etag ? parseRange(asked, file.size) : null
  const head = request.method === 'HEAD'
  if (range === 'outside') {
    headers.set('content-range', `bytes */${file.size}`)
    headers.delete('content-disposition')
    return new Response(null, { status: 416, headers })
  }
  const { still } = file
  if (range) {
    headers.set('content-range', `bytes ${range.start}-${range.end}/${file.size}`)
    headers.set('content-length', String(range.end - range.start + 1))
    const part = Bun.file(file.path).slice(range.start, range.end + 1)
    return new Response(head ? null : still ? whileAllowed(part.stream(), still) : part, { status: 206, headers })
  }
  headers.set('content-length', String(file.size))
  if (head) return new Response(null, { headers })
  if (still) return new Response(whileAllowed(Bun.file(file.path).stream(), still), { headers })
  // Bun answers a Range header by itself for a file body; one ignored above must get the whole file.
  return new Response(asked === null ? Bun.file(file.path) : Bun.file(file.path).stream(), { headers })
}

type Found = Omit<ServedFile, 'fileId' | 'version'> & Partial<Continuing>
/** An answer now, or one that first waits for a picture to be made. */
export type FileAnswer = Response | (() => Promise<Response>)

/**
 * A file, or with `?size=` the smaller picture of it (docs/decisions/80). `find` is the permission check, and
 * it comes first: whoever may not have the original learns nothing from asking for a size. Waiting is left to
 * the caller, so that it is not counted as a guest's share of the server.
 */
export function fileAnswer(
  request: Request,
  find: () => Found | null,
  from: {
    readonly pictures: PictureCache
    readonly project: ProjectId
    readonly asker: string
    /**
     * The page cannot follow a redirect: Chromium refuses every one under an app's Connection-Allowlist. Its
     * one request waits twice instead, which still ends before a quiet request is dropped (main.ts).
     */
    readonly holds?: boolean
  },
): FileAnswer {
  const file = find()
  if (!file) return fileNotFound()
  const asked = new URL(request.url).searchParams
  const inline = !asked.has('download')
  const size = inline ? sizeAsked(asked.get('size')) : null
  const original = (found: Found) => fileResponse(request, found, { inline, link: false })
  if (!size) return original(file)
  return async () => {
    const { pictures, project, asker, holds } = from
    const ask = () => pictures.get({ project, asker, original: file, size, left: request.signal })
    let got = await ask()
    if (holds && got.kind === 'coming' && needsSmaller(file.mime)) got = await ask()
    // Asked again: the picture took its time, and access may have been taken back meanwhile.
    const now = find()
    if (!now) return fileNotFound()
    // The original would stay broken on the page, so the page is left waiting instead.
    if (!holds && got.kind === 'coming' && needsSmaller(now.mime)) return askAgain(request)
    return original(
      got.kind === 'picture' && now.sha256 === file.sha256
        ? { ...got.picture, ...(now.still && { still: now.still }) }
        : now,
    )
  }
}
export const answered = (answer: FileAnswer): Response | Promise<Response> =>
  typeof answer === 'function' ? answer() : answer

const json = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
const failure = (code: string, message: string, status: number, more: Record<string, number> = {}) =>
  json(JSON.stringify({ ok: false, error: { code, message }, ...more }), status)

export const fileNotFound = () => failure('not_found', text.errors.notFound, 404)
/** Used, expired, revoked and made-up links all get this. */
export const linkGone = () => failure('not_found', text.files.http.linkGone, 404)

const uploadTarget = z.object({ projectId: ProjectIdSchema, uploadId: UploadIdSchema })
const offsetSchema = z.coerce.number().int().nonnegative()
const fileTarget = z.object({
  projectId: ProjectIdSchema,
  fileId: FileIdSchema,
  version: z.coerce.number().int().positive(),
})

function finishAction(registry: Registry) {
  const def = registry.byName('files.upload')
  if (!def) throw new Error('createFileRoutes: files.upload is not registered')
  return def
}

/**
 * Lists what arrived. Content is safe by now, so a write by someone else in the same moment is not
 * a reason to send it again: the write is tried on the newest clock.
 */
export function uploadFinisher(deps: { files: Files['web']; invoke: Invoke; registry: Registry }) {
  const { files } = deps
  const upload = finishAction(deps.registry)
  return async (session: Session, projectId: ProjectId, r: { id: UploadId; meta: FinishMeta }) => {
    for (let attempt = 0; ; attempt++) {
      const basis = files.basis(session, projectId)
      if (basis === null) return null
      const { reason, taskId, model, as } = r.meta
      const meta = {
        ...(reason && { reason }),
        ...(taskId && { task_id: taskId }),
        ...(model && { model }),
        ...(as && { as }),
      }
      const outcome = await deps.invoke(upload, session, { projectId, uploadId: r.id, basis, ...meta }, null, true)
      if (!outcome.ok && outcome.error.code === 'conflict' && attempt < 5) continue
      if (outcome.ok) await files.settle(projectId, r.id, renderOutcome(outcome))
      return outcome
    }
  }
}

/** Both upload routes and both download routes, as Request → Response. adapters/http.ts names the paths. */
export function createFileRoutes(deps: {
  files: Files['web']
  invoke: Invoke
  registry: Registry
  pictures: PictureCache
}) {
  const { files, pictures } = deps
  const finish = uploadFinisher(deps)

  async function answer(projectId: ProjectId, r: AppendResult, gone: () => Response): Promise<Response> {
    switch (r.kind) {
      case 'gone':
        return gone()
      case 'elsewhere':
        return failure('wrong_offset', text.files.http.elsewhere, 409, { received: r.received })
      case 'partial':
        return json(JSON.stringify({ ok: true, received: r.received }), 200)
      case 'refused':
        return failure(r.why, r.message, r.why === 'disk_full' ? 507 : 413)
      case 'complete': {
        const outcome = await finish(r.session, projectId, r.upload)
        if (!outcome || (!outcome.ok && outcome.error.code === 'not_found')) return gone()
        return json(renderOutcome(outcome), statusOf(outcome))
      }
    }
  }

  type Find = (projectId: ProjectId, fileId: FileId, version: number) => (ServedFile & Partial<Continuing>) | null
  function content(request: Request, params: Record<string, string>, asker: string, find: Find): FileAnswer {
    const p = fileTarget.safeParse(params)
    if (!p.success) return fileNotFound()
    const { projectId, fileId, version } = p.data
    return fileAnswer(request, () => find(projectId, fileId, version), { pictures, project: projectId, asker })
  }

  return {
    /** A person's own browser loads many small files; an agent is asked again on the way. */
    content: (session: Session, request: Request, params: Record<string, string>) =>
      answered(
        content(request, params, principalOf(session.actor), (...of) => {
          const file = files.serve(session, ...of)
          if (!file || session.actor.kind === 'human') return file
          return { ...file, still: () => files.serve(session, ...of) !== null }
        }),
      ),

    contentFor: (visitor: Visitor, request: Request, params: Record<string, string>) =>
      content(request, { ...params, projectId: visitor.project }, `visitor:${visitor.project}`, (_, ...of) =>
        files.serveVisitor(visitor, ...of),
      ),

    link(request: Request, token: string): Response {
      const file = files.serveLink(token)
      return file ? fileResponse(request, file, { inline: false, link: true }) : linkGone()
    },

    async append(session: Session, request: Request, params: Record<string, string>): Promise<Response> {
      const p = uploadTarget.safeParse(params)
      const offset = offsetSchema.safeParse(new URL(request.url).searchParams.get('offset') ?? undefined)
      if (!p.success || !offset.success) return fileNotFound()
      const { projectId, uploadId } = p.data
      return answer(projectId, await files.append(session, projectId, uploadId, offset.data, request.body), () => {
        const answer = files.answered(session, projectId, uploadId)
        return answer === null ? fileNotFound() : json(answer, 200)
      })
    },

    async put(request: Request, params: Record<string, string>): Promise<Response> {
      const p = uploadTarget.safeParse(params)
      if (!p.success) return linkGone()
      const { projectId, uploadId } = p.data
      return answer(projectId, await files.appendLink(projectId, uploadId, params.secret ?? '', request.body), linkGone)
    },
  }
}

type FinishMeta = {
  readonly reason: string | null
  readonly taskId: string | null
  readonly model: string | null
  readonly as?: string | undefined
}
