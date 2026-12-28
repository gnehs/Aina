import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commit, type WriteMeta, type WriteTx } from '../changes/committer'
import {
  type Actor,
  type ActorSnapshot,
  actorKey,
  type Grantee,
  granteeOf,
  type Party,
  principalOf,
  type Session,
} from '../core/actor'
import { fail } from '../core/errors'
import { type FileId, newId, type ProjectId, type UploadId } from '../core/ids'
import { FileIdSchema, ProjectIdSchema, z } from '../core/schema'
import type { Continuing } from '../core/streams'
import { text } from '../core/text'
import { isPast } from '../core/time'
import type { Visitor } from '../core/visitor'
import type { Gate, Handle, WriteHandle } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AinaDb } from '../store/aina-db'
import { createBlobs, inspectBytes, inspectFile } from '../store/blobs'
import type { DataPaths } from '../store/paths'
import { createUploads, type UploadRecord } from '../store/uploads'

/** One stored version of a file, as the list says. */
export type FileVersion = {
  readonly fileId: FileId
  readonly version: number
  readonly name: string
  readonly sha256: string
  readonly size: number
  readonly mime: string
}

export type FileLimits = {
  readonly maxFileBytes: number
  readonly maxProjectBytes: number
  /** Space always left on the disk, so uploads never take what the databases need to keep writing. */
  readonly reserveBytes: number
}

/** What an upload remembers of the app it came through. */
type AppUpload = NonNullable<UploadRecord['app']>

export const filePolicy = {
  /** What the web sends in one request. A dropped connection loses at most this much. */
  chunkBytes: 8 * 1024 * 1024,
  /** The same for an app: the most a tab in which an agent tries it out can send (browser/app-requests.ts). */
  appChunkBytes: 4 * 1024 * 1024,
  /** How long a link may wait to be used. An upload through it is then kept like any other. */
  linkMs: 15 * 60_000,
  /** An unfinished upload is kept this long after its last byte arrived. */
  uploadIdleMs: 24 * 60 * 60_000,
  /** One an app started: a page that was closed or reloaded cannot go on with it, and it holds a place. */
  appUploadIdleMs: 60 * 60_000,
  /** Unfinished uploads and unused links one project may have at once. */
  maxPending: 1000,
  /** Of those, one person with their agents. The web sends four files at a time; the rest wait in the browser. */
  maxPendingPerPerson: 200,
  /** And of those, through one app: a page someone else wrote does not get to use up all of their places. */
  maxPendingPerApp: 20,
} as const

export type FileDeps = {
  readonly aina: AinaDb
  readonly gate: Gate
  readonly paths: DataPaths
  readonly siteUrl: () => string
  readonly limits: FileLimits
  readonly now: () => Date
  readonly freeBytes: (dir: string) => number
  /** auth/grantee.ts: what a stored login or token may do right now, or null. */
  readonly resume: (grantee: Grantee) => Session | null
  /** kinds/files: the version's row. null when it, or its file, is not there or is deleted. */
  readonly locate: (view: ReadView, fileId: FileId, version: number | null) => FileVersion | null
  /**
   * kinds/files: makes the app's folder if it has none, and refuses when no more files fit in it or when
   * the place asked for in it is another app's. That is asked again when the file is listed: folders move.
   */
  readonly prepareFolder: (tx: WriteTx, app: AppUpload, folder: string) => void
}

/** A complete file about to enter the list. Its bytes are already in place under `sha256`. */
export type ReceivedFile = {
  readonly folder: string
  readonly name: string
  readonly sha256: string
  readonly size: number
  readonly mime: string
  readonly by: ActorSnapshot
  /** For a link: the version it was made to follow, or null for a name nobody had. Absent otherwise. */
  readonly replaces?: { readonly fileId: string; readonly version: number } | null
  /** Set when an app sent it: `folder` is inside that app's own. */
  readonly app: UploadRecord['app']
}

/** A file ready to be sent. The path is for the adapter's response; it never reaches a caller. */
export type ServedFile = FileVersion & { readonly path: string }

export type AppendResult =
  | { readonly kind: 'gone' }
  /** The bytes do not start where the upload stands; continue from `received`. */
  | { readonly kind: 'elsewhere'; readonly received: number }
  | { readonly kind: 'partial'; readonly received: number }
  | { readonly kind: 'refused'; readonly why: 'too_large' | 'disk_full'; readonly message: string }
  | { readonly kind: 'complete'; readonly session: Session; readonly upload: UploadRecord }

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
/** Lengths are compared in bytes: what a caller sends may have as many characters and still differ there. */
function same(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}
const base64url = (s: string) => Buffer.from(s).toString('base64url')

/** Who an upload belongs to, as it is stored. null for an automation, which makes none. */
function holderOf(actor: Actor): UploadRecord['holder'] | null {
  switch (actor.kind) {
    case 'human':
      return { kind: 'human', userId: actor.userId }
    case 'agent':
      return { kind: 'agent', agentId: actor.agentId, owner: actor.owner }
    case 'automation':
      return null
  }
}

/** Any token of the agent may go on with its upload, so no token's own limits apply. */
const partyOf = ({ holder }: UploadRecord): Party =>
  holder.kind === 'agent' ? { ...holder, tokenProjects: 'all' } : holder

const linkPayload = z.object({
  p: ProjectIdSchema,
  f: FileIdSchema,
  v: z.number(),
  h: z.string(),
  g: z.custom<Grantee>((g) => typeof g === 'object' && g !== null),
  e: z.number(),
})

export function createFiles(deps: FileDeps) {
  const { aina, gate, limits, now } = deps
  const blobs = createBlobs()
  const uploads = createUploads({ freeBytes: deps.freeBytes, reserveBytes: limits.reserveBytes })
  const dirs = (id: ProjectId) => deps.paths.project(id)
  /** For uploads whose sender can be stopped by more than losing the project or the login. */
  const guards = new Map<UploadId, () => unknown>()
  const live = (r: UploadRecord | null): r is UploadRecord =>
    r !== null && r.state.kind !== 'listed' && (uploads.active(r.id) || !isPast(r.expiresAt, now().getTime()))
  const idleFrom = (r: Pick<UploadRecord, 'app'>) =>
    new Date(now().getTime() + (r.app ? filePolicy.appUploadIdleMs : filePolicy.uploadIdleMs)).toISOString()

  /** The same person or agent, and through the same app or through none. */
  const holds = (r: UploadRecord, { actor, app }: Session) =>
    actorKey(partyOf(r)) === actorKey(actor) && (r.app?.id ?? null) === (app?.page.id ?? null)

  /**
   * The uploads that may still become files. One whose person or agent has lost the project, or whose
   * link was made with a login or token that has ended, will not: it takes no room and no place while
   * it waits to expire. Asked once per holder, because a project may have many.
   */
  function pendingIn(projectId: ProjectId): UploadRecord[] {
    const known = new Map<string, boolean>()
    const reachable = (r: UploadRecord) => {
      const key = JSON.stringify([r.holder, r.link?.grantee])
      let is = known.get(key)
      if (is === undefined) {
        is = gate.holds(partyOf(r), projectId, 'use') && (r.link === null || deps.resume(r.link.grantee) !== null)
        known.set(key, is)
      }
      return is
    }
    return uploads.list(dirs(projectId).uploads).filter((r) => live(r) && reachable(r))
  }

  /** Bytes this project may still take, counting what other uploads have a claim to. */
  function room(projectId: ProjectId, except: UploadId | null = null): number {
    const dir = dirs(projectId).uploads
    const claimed = pendingIn(projectId).reduce((sum, r) => sum + (r.id === except ? 0 : uploads.claim(dir, r)), 0)
    return limits.maxProjectBytes - blobs.used(dirs(projectId).blobs) - claimed
  }

  function refuseUnlessFits(projectId: ProjectId, size: number): void {
    if (size > limits.maxFileBytes) fail.notAllowed(text.files.rules.fileTooBig(limits.maxFileBytes))
    if (size > room(projectId)) fail.notAllowed(text.files.rules.projectFull(limits.maxProjectBytes))
    if (deps.freeBytes(dirs(projectId).dir) - size < limits.reserveBytes) fail.notAllowed(text.files.rules.diskFull)
  }

  function open(
    h: WriteHandle,
    meta: WriteMeta,
    r: Pick<UploadRecord, 'folder' | 'name' | 'size' | 'maxBytes' | 'sha256' | 'link'> &
      Partial<Pick<UploadRecord, 'app'>>,
    lifeMs: number,
  ): UploadRecord {
    const dir = dirs(h.project.id).uploads
    const holder = holderOf(h.session.actor) ?? fail.notFound()
    const pending = pendingIn(h.project.id)
    if (pending.length >= filePolicy.maxPending) {
      fail.notAllowed(text.files.rules.tooManyUploads(filePolicy.maxPending))
    }
    const person = principalOf(h.session.actor)
    const own = pending.filter((r) => principalOf(partyOf(r)) === person)
    if (own.length >= filePolicy.maxPendingPerPerson) {
      fail.notAllowed(text.files.rules.tooManyOwnUploads(filePolicy.maxPendingPerPerson))
    }
    const app = r.app ?? null
    if (app && own.filter((r) => r.app?.id === app.id).length >= filePolicy.maxPendingPerApp) {
      fail.notAllowed(text.files.rules.tooManyAppUploads(filePolicy.maxPendingPerApp))
    }
    return uploads.create(dir, {
      ...r,
      app,
      id: newId.upload(),
      holder,
      by: meta.actor,
      meta: {
        reason: meta.reason,
        taskId: meta.taskId,
        model: meta.model,
        ...(meta.actor.kind === 'agent' && meta.actor.persona && { as: meta.actor.persona.name }),
      },
      expiresAt: new Date(now().getTime() + lifeMs).toISOString(),
      state: { kind: 'open', received: 0 },
    })
  }

  /** Whether the login or token behind a session, checked when its request began, has stopped working since. */
  const ended = (session: Session): boolean => {
    const { actor, app } = session
    // An app is opened with a login, or by an agent that tries it out with its token.
    const grantee = granteeOf(app ? { actor, via: { kind: actor.kind === 'agent' ? 'mcp' : 'web' } } : session)
    return grantee === null || deps.resume(grantee) === null
  }

  const signature = (body: string) =>
    createHmac(
      'sha256',
      aina.serverKey('file_links', () => randomBytes(32).toString('hex')),
    )
      .update(body)
      .digest('base64url')

  /** The version, or the current one, if this session may read it now. Opening checks the permission; nothing is remembered. */
  function serve(session: Session, projectId: ProjectId, fileId: FileId, version: number | null): ServedFile | null {
    const h = gate.open(session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) return null
    const found = deps.locate(h.value.view(), fileId, version)
    const path = found && blobs.find(dirs(projectId).blobs, found.sha256, found.size)
    return found && path ? { ...found, path } : null
  }

  /**
   * The same for someone without an account. A view link shows the version a page has, and the view knows
   * which those are; an app's shows the files its owner agreed to, each as it is now.
   */
  function serveVisitor(visitor: Visitor, fileId: FileId, version: number): ServedFile | null {
    const open = gate.visit(visitor)
    const at = open && deps.locate(open.view, fileId, visitor.kind === 'link' && version !== 0 ? version : null)
    const found = version === 0 || at?.version === version ? at : null
    const path = found && blobs.find(dirs(visitor.project).blobs, found.sha256, found.size)
    return found && path ? { ...found, path } : null
  }

  /** The same read for code in this process. */
  function versionOf(h: Handle, fileId: FileId, version: number | null): FileVersion {
    return deps.locate(h.view(), fileId, version) ?? fail.notFound()
  }

  async function append(
    session: Session,
    projectId: ProjectId,
    r: UploadRecord,
    offset: number | null,
    body: ReadableStream<Uint8Array> | null,
  ): Promise<AppendResult> {
    const dir = dirs(projectId).uploads
    let projectFull = false
    // Access is asked for at the start of every piece, so an app does not get to choose how long one is.
    const piece = r.app ? (offset ?? 0) + filePolicy.appChunkBytes : Number.POSITIVE_INFINITY
    const limit = () => {
      const left = r.link ? room(projectId, r.id) : r.maxBytes
      projectFull = left < r.maxBytes
      return Math.min(r.maxBytes, left, piece)
    }
    const done = await uploads.append(dir, r.id, offset, body, limit, () => idleFrom(r))
    if (done.at === 'gone') return { kind: 'gone' }
    if (done.stop === 'disk_full') return { kind: 'refused', why: 'disk_full', message: text.files.rules.diskFull }
    if (done.stop === 'too_large') {
      const message = projectFull ? text.files.rules.projectFull(limits.maxProjectBytes) : tooLong(r)
      return { kind: 'refused', why: 'too_large', message }
    }
    const upload = uploads.read(dir, r.id)
    if (!upload || upload.state.kind === 'listed') return { kind: 'gone' }
    if (upload.state.kind === 'open' && (done.stop !== null || upload.state.received !== upload.size)) {
      return { kind: done.at === 'elsewhere' ? 'elsewhere' : 'partial', received: done.received }
    }
    return { kind: 'complete', session, upload }
  }

  const tooLong = (r: UploadRecord) =>
    r.link
      ? text.files.rules.linkTooBig(r.maxBytes)
      : r.app && r.maxBytes > filePolicy.appChunkBytes
        ? text.files.rules.pieceTooLong(filePolicy.appChunkBytes)
        : text.files.rules.longerThanSaid(r.maxBytes)

  /** What platform actions and `prepare` get, as ctx.services.files. */
  const project = {
    limits: (h: Handle) => ({
      maxFileBytes: limits.maxFileBytes,
      maxProjectBytes: limits.maxProjectBytes,
      usedBytes: blobs.used(dirs(h.project.id).blobs),
    }),

    /** `still` throws once the upload may no longer become a file. It lasts as long as this process. */
    startUpload(
      h: WriteHandle,
      meta: WriteMeta,
      input: { folder: string; name: string; size: number },
      still?: () => unknown,
    ) {
      refuseUnlessFits(h.project.id, input.size)
      const r = open(h, meta, { ...input, maxBytes: input.size, sha256: null, link: null }, filePolicy.uploadIdleMs)
      if (still) guards.set(r.id, still)
      return { uploadId: r.id, folder: r.folder, name: r.name, chunkBytes: filePolicy.chunkBytes }
    },

    /**
     * An upload into the folder of the app it comes through. The folder is made here, in a write of its
     * own, so that undoing the first file does not take the folder from the app.
     */
    startOwnUpload(
      h: WriteHandle,
      meta: WriteMeta,
      input: { folder: string; name: string; size: number; replace: boolean },
    ) {
      const { folder, name, size, replace } = input
      const app = { ...(h.session.app?.page ?? fail.notFound()), replace }
      refuseUnlessFits(h.project.id, size)
      commit(h, meta, h.view().basis(), (tx) => deps.prepareFolder(tx, app, folder))
      const r = open(
        h,
        meta,
        { folder, name, size, maxBytes: size, sha256: null, link: null, app },
        filePolicy.appUploadIdleMs,
      )
      return { uploadId: r.id, folder, name, chunkBytes: filePolicy.appChunkBytes }
    },

    async cancelUpload(h: WriteHandle, id: UploadId): Promise<void> {
      const dir = dirs(h.project.id).uploads
      const r = uploads.read(dir, id)
      if (r && !holds(r, h.session)) return
      guards.delete(id)
      if (!r) return
      await uploads.remove(dir, id)
    },

    /** A one-time address that takes one file for one name. It reads nothing. */
    createUploadUrl(
      h: WriteHandle,
      meta: WriteMeta,
      input: {
        folder: string
        name: string
        maxBytes: number | null
        sha256: string | null
        replaces: { fileId: FileId; version: number } | null
      },
    ) {
      const maxBytes = input.maxBytes ?? limits.maxFileBytes
      refuseUnlessFits(h.project.id, input.maxBytes ?? 0)
      const grantee = granteeOf(h.session) ?? fail.notFound()
      const secret = randomBytes(32).toString('base64url')
      const link = { hash: sha256(secret), grantee, replaces: input.replaces }
      const { folder, name } = input
      const r = open(h, meta, { folder, name, size: null, maxBytes, sha256: input.sha256, link }, filePolicy.linkMs)
      const url = `${deps.siteUrl()}/api/files/put/${h.project.id}/${r.id}/${secret}`
      return { url, expiresAt: r.expiresAt, maxBytes }
    },

    /** A read-only address for one version, signed by this server and good for as long as `h`'s session is. */
    createDownloadUrl(h: Handle, fileId: FileId, version: number | null) {
      const v = versionOf(h, fileId, version)
      const g = granteeOf(h.session) ?? fail.notFound()
      const e = now().getTime() + filePolicy.linkMs
      const body = base64url(JSON.stringify({ p: h.project.id, f: v.fileId, v: v.version, h: v.sha256, g, e }))
      const url = `${deps.siteUrl()}/api/files/get/${body}.${signature(body)}`
      return { url, expiresAt: new Date(e).toISOString(), ...v }
    },

    /**
     * Turns a finished upload into a blob and says what it is. In order: the bytes are already
     * synced, they are read back and hashed, the record is marked sealed, the file is renamed into
     * blobs/. Only then may a transaction list it. Every step can be repeated after a crash.
     * Receiving and hashing can take minutes, so whether the login or token still works is asked
     * before each of the two slow or lasting steps: the hashing, and the write that follows this.
     */
    async seal(h: WriteHandle, id: UploadId): Promise<ReceivedFile> {
      const { uploads: dir, blobs: blobDir } = dirs(h.project.id)
      const known = uploads.read(dir, id)
      if (!live(known) || !holds(known, h.session) || ended(h.session)) return fail.notFound()
      guards.get(id)?.()
      const sealed = await uploads.seal(dir, id, async (r, part, save) => {
        let { state } = r
        if (state.kind === 'listed') return null
        if (state.kind === 'open') {
          // An empty file is complete only once its empty request has made the .part.
          if (r.size === null || state.received !== r.size || !existsSync(part)) {
            fail.notAllowed(text.files.rules.incomplete)
          }
          const found = await inspectFile(part)
          if (r.sha256 !== null && r.sha256 !== found.sha256) {
            uploads.restart(dir, r)
            fail.notAllowed(text.files.rules.hashMismatch(found.sha256))
          }
          if (!blobs.find(blobDir, found.sha256, found.size) && found.size > room(h.project.id, r.id)) {
            uploads.restart(dir, r)
            fail.notAllowed(text.files.rules.projectFull(limits.maxProjectBytes))
          }
          state = { kind: 'sealed', sha256: found.sha256, size: found.size, mime: found.mime }
          save(dir, { ...r, state })
        }
        if (existsSync(part)) blobs.adopt(blobDir, part, state.sha256, state.size)
        if (!blobs.find(blobDir, state.sha256, state.size)) throw new Error(`upload ${id}: its blob is missing`)
        return { r, state }
      })
      if (!sealed || ended(h.session)) return fail.notFound()
      guards.get(id)?.()
      const { r, state } = sealed
      return {
        folder: r.folder,
        name: r.name,
        sha256: state.sha256,
        size: state.size,
        mime: state.mime,
        by: r.by,
        app: r.app,
        ...(r.link ? { replaces: r.link.replaces } : {}),
      }
    },

    /**
     * Bytes the server took out of another file (a picture in a document), in place as a blob. Only
     * after this may a transaction list them; if none does, the blob is what a refused upload leaves. `dryRun`:
     * only says what they are, and whether they would fit.
     */
    keep(
      h: WriteHandle,
      bytes: Uint8Array,
      dryRun = false,
    ): { readonly sha256: string; readonly size: number; readonly mime: string } {
      const { sha256, size, mime } = inspectBytes(bytes)
      const { uploads: dir, blobs: blobDir } = dirs(h.project.id)
      if (blobs.find(blobDir, sha256, size)) return { sha256, size, mime }
      refuseUnlessFits(h.project.id, size)
      if (dryRun) return { sha256, size, mime }
      mkdirSync(dir, { recursive: true })
      const part = join(dir, `${newId.upload()}.part`)
      writeFileSync(part, bytes, { flush: true })
      blobs.adopt(blobDir, part, sha256, size)
      return { sha256, size, mime }
    },

    /**
     * How the importer reads an uploaded file: a stable path and a stream of one exact version, whose
     * bytes never change. `maxBytes` is the caller's own limit; a larger file is refused, not cut.
     */
    read(h: Handle, target: { fileId: FileId; version?: number }, opts: { maxBytes: number }) {
      const v = versionOf(h, target.fileId, target.version ?? null)
      if (v.size > opts.maxBytes) fail.notAllowed(text.files.rules.fileTooBig(opts.maxBytes))
      const path = blobs.find(dirs(h.project.id).blobs, v.sha256, v.size)
      if (!path) throw new Error(`file ${v.fileId} version ${v.version}: its blob is missing`)
      return { ...v, path, stream: () => Bun.file(path).stream() }
    },
  }

  /** What the HTTP adapter needs around the bytes themselves. */
  const web = {
    serve,
    serveVisitor,

    /** A signed address → the file, if the login or token that made it could still open it. */
    serveLink(token: string): (ServedFile & Continuing) | null {
      const [body = '', mac = '', extra] = token.split('.')
      if (extra !== undefined || !same(mac, signature(body))) return null
      const payload = linkPayload.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString()))
      if (!payload.success || isPast(payload.data.e, now().getTime())) return null
      const { p, f, v, h, g } = payload.data
      const found = () => {
        const session = deps.resume(g)
        const file = session && serve(session, p, f, v)
        return file && file.sha256 === h ? file : null
      }
      const file = found()
      return file && { ...file, still: () => found() !== null }
    },

    async append(
      session: Session,
      projectId: ProjectId,
      id: UploadId,
      offset: number,
      body: ReadableStream<Uint8Array> | null,
    ): Promise<AppendResult> {
      if (!gate.open(session, projectId, { mode: 'write', role: 'use' }).ok) return { kind: 'gone' }
      const r = uploads.read(dirs(projectId).uploads, id)
      if (!live(r) || r.link || !holds(r, session)) return { kind: 'gone' }
      return append(session, projectId, r, offset, body)
    },

    async appendLink(
      projectId: ProjectId,
      id: UploadId,
      secret: string,
      body: ReadableStream<Uint8Array> | null,
    ): Promise<AppendResult> {
      const r = aina.project(projectId) && uploads.read(dirs(projectId).uploads, id)
      if (!live(r) || !r.link || !same(r.link.hash, sha256(secret))) return { kind: 'gone' }
      const session = deps.resume(r.link.grantee)
      if (!session || !gate.open(session, projectId, { mode: 'write', role: 'use' }).ok) return { kind: 'gone' }
      return append(session, projectId, r, null, body)
    },

    /** The clock now, for the write that lists a finished upload. null when the project is out of reach. */
    basis(session: Session, projectId: ProjectId): number | null {
      const h = gate.open(session, projectId, { mode: 'read', role: 'view' })
      return h.ok ? h.value.view().basis() : null
    },

    /** The file is listed; the upload, and its link, are spent. An app that asks again is told `answer`. */
    settle(projectId: ProjectId, id: UploadId, answer: string): Promise<void> {
      guards.delete(id)
      const dir = dirs(projectId).uploads
      const r = uploads.read(dir, id)
      return r?.app ? uploads.listed(dir, id, answer, idleFrom(r)) : uploads.remove(dir, id)
    },

    /** What `settle` was given, for whoever may still send to that upload: they may never have heard it. */
    answered(session: Session, projectId: ProjectId, id: UploadId): string | null {
      if (!gate.open(session, projectId, { mode: 'write', role: 'use' }).ok) return null
      const r = uploads.read(dirs(projectId).uploads, id)
      return r?.state.kind === 'listed' && !isPast(r.expiresAt, now().getTime()) && holds(r, session)
        ? r.state.answer
        : null
    },
  }

  return {
    project,
    web,
    /** The project was deleted: whoever is sending it a file is cut off. */
    async forget(_id: ProjectId, at: ReturnType<DataPaths['project']>): Promise<void> {
      for (const r of uploads.list(at.uploads)) guards.delete(r.id)
      await uploads.forget(at.uploads)
      blobs.forget(at.blobs)
    },
    /** Removes expired uploads and links in every project. Run at start and every few minutes. */
    async sweep(): Promise<number> {
      let removed = 0
      for (const { id } of aina.projectSummaries()) {
        // Sweeping one takes a while, and the next, or this one, can be deleted in the meantime.
        if (aina.wasDeleted(id)) continue
        try {
          removed += await uploads.sweep(dirs(id).uploads, now().getTime())
        } catch (e) {
          if (!aina.wasDeleted(id)) throw e
        }
      }
      return removed
    },
  }
}

export type Files = ReturnType<typeof createFiles>
