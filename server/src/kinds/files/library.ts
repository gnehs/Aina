import type { ReadView } from '../../actions/define'
import type { FileRef } from '../../actions/file-refs'
import type { FileVersion } from '../../actions/files'
import type { ActorSnapshot } from '../../core/actor'
import { fail } from '../../core/errors'
import { familyOf } from '../../core/filetype'
import type { FileId } from '../../core/ids'
import { FileIdSchema } from '../../core/schema'
import { type FileRow, filesTable, readTags, type VersionRow, versionsTable } from './tables'

const versionOf = (view: ReadView, fileId: string, version: number): VersionRow | null =>
  view.get(versionsTable, { file_id: fileId, version })

/** Handed to actions/file-refs.ts for the pictures of a doc. */
export const mimeOfVersion = (view: ReadView, fileId: string, version: number): string | null =>
  versionOf(view, fileId, version)?.mime ?? null

/** A file that is in the library now. One in the trash is only reachable through `trashed`. */
export function liveFile(view: ReadView, id: FileId) {
  const row = view.get(filesTable, { file_id: id })
  return row && row.deleted_at === null ? row : fail.notFound()
}

export function trashedFile(view: ReadView, id: FileId) {
  const row = view.get(filesTable, { file_id: id })
  return row && row.deleted_at !== null ? row : fail.notFound()
}

export const liveAt = (view: ReadView, folder: string, name: string) =>
  view.list(filesTable, { folder, name, deleted_at: null })[0] ?? null

/** The files directly in a folder. For many names at once, this and a Map instead of `liveAt` for each. */
export const liveIn = (view: ReadView, folder: string) => view.list(filesTable, { folder, deleted_at: null })

export function currentVersion(view: ReadView, file: FileRow): VersionRow {
  const v = versionOf(view, file.file_id, file.version)
  if (!v) throw new Error(`file ${file.file_id}: version ${file.version} has no row`)
  return v
}

/** Handed to actions/files.ts, which may not import kinds/. A deleted file has no downloads. */
export function locateFile(view: ReadView, fileId: FileId, version: number | null): FileVersion | null {
  const file = view.get(filesTable, { file_id: fileId })
  if (!file || file.deleted_at !== null) return null
  const v = versionOf(view, fileId, version ?? file.version)
  return v && { fileId, version: v.version, name: file.name, sha256: v.sha256, size: v.size, mime: v.mime }
}

const uploader = (v: VersionRow) => JSON.parse(v.created_by) as ActorSnapshot

export function describeVersion(v: VersionRow) {
  return {
    version: v.version,
    size: v.size,
    mime: v.mime,
    family: familyOf(v.mime),
    sha256: v.sha256,
    at: v.created_at,
    by: uploader(v),
  }
}

export function describeFile(file: FileRow, v: VersionRow) {
  return {
    id: FileIdSchema.parse(file.file_id),
    folder: file.folder,
    name: file.name,
    version: file.version,
    size: v.size,
    mime: v.mime,
    family: familyOf(v.mime),
    tags: readTags(file),
    /** When this version was uploaded, and by whom. Renames and tags are in the history. */
    updatedAt: v.created_at,
    updatedBy: uploader(v),
    deletedAt: file.deleted_at,
  }
}

export type FileInfo = ReturnType<typeof describeFile>

const collator = new Intl.Collator('zh-Hant', { numeric: true })

export const inFolder = (folder: string, base: string) =>
  base === '' || folder === base || folder.startsWith(`${base}/`)

/** The library, or its trash, by folder and name. */
export function listFiles(
  view: ReadView,
  want: { readonly deleted: boolean; readonly folder: string; readonly query: string },
): FileInfo[] {
  const versions = new Map(view.list(versionsTable).map((v) => [`${v.file_id} ${v.version}`, v]))
  const words = want.query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)
  return view
    .list(filesTable)
    .filter((f) => (f.deleted_at !== null) === want.deleted && inFolder(f.folder, want.folder))
    .filter((f) => {
      const haystack = `${f.name}\n${f.tags}`.toLowerCase()
      return words.every((w) => haystack.includes(w))
    })
    .map((f) => describeFile(f, versions.get(`${f.file_id} ${f.version}`) ?? currentVersion(view, f)))
    .sort((a, b) => collator.compare(a.folder, b.folder) || collator.compare(a.name, b.name))
}

/** Handed to actions/file-refs.ts for the cells that name files. */
export function refsOfFiles(view: ReadView, ids: ReadonlySet<string> | null): FileRef[] {
  const few = ids !== null && ids.size <= 300
  const rows = few
    ? [...ids].flatMap((file_id) => view.get(filesTable, { file_id }) ?? [])
    : view.list(filesTable).filter((f) => (ids ? ids.has(f.file_id) : f.deleted_at === null))
  const versions = new Map(few ? [] : view.list(versionsTable).map((v) => [`${v.file_id} ${v.version}`, v]))
  return rows.map((f) => {
    const { mime, size } = versions.get(`${f.file_id} ${f.version}`) ?? currentVersion(view, f)
    const file = { folder: f.folder, version: f.version, mime, size, gone: f.deleted_at !== null }
    return { id: f.file_id, name: f.name, file }
  })
}
