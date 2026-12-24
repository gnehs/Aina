import type { FilesShown, ReadView, WriteTx } from '../../actions/define'
import type { FileRef } from '../../actions/file-refs'
import type { FileVersion } from '../../actions/files'
import type { ActorSnapshot } from '../../core/actor'
import { type AppPage, placeIn } from '../../core/apps'
import { fail } from '../../core/errors'
import { cleanName, createNamer, inFolder } from '../../core/filename'
import { familyOf } from '../../core/filetype'
import { type FileId, idPrefix, type NodeId, newId } from '../../core/ids'
import { FileIdSchema } from '../../core/schema'
import { comparing } from '../../core/speaking'
import type { AnyTable, Reach } from '../../core/table'
import { text } from '../../core/text'
import {
  appFoldersTable,
  type FileRow,
  filesTable,
  readTags,
  reservedFolders,
  type VersionRow,
  versionsTable,
} from './tables'

const versionOf = (view: Pick<Reach, 'get'>, fileId: string, version: number): VersionRow | null =>
  view.get(versionsTable, { file_id: fileId, version })

/** Handed to actions/file-refs.ts for the pictures of a doc. */
export const mimeOfVersion = (view: Pick<Reach, 'get'>, fileId: string, version: number): string | null =>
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

export function currentVersion(view: Pick<Reach, 'get'>, file: FileRow): VersionRow {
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

/** null: whoever reads this is not told. */
const uploader = (v: VersionRow) => JSON.parse(v.created_by) as ActorSnapshot | null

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

const inOrder = comparing({ numeric: true })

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
    .sort((a, b) => inOrder(a.folder, b.folder) || inOrder(a.name, b.name))
}

/** Handed to actions/file-refs.ts for the cells that name files. */
export function refsOfFiles(view: Pick<Reach, 'get' | 'list'>, ids: ReadonlySet<string> | null): FileRef[] {
  const few = ids !== null && ids.size <= 300
  const rows = few
    ? [...ids].flatMap((file_id) => view.get(filesTable, { file_id }) ?? [])
    : view.list(filesTable, {}).filter((f) => (ids ? ids.has(f.file_id) : f.deleted_at === null))
  const versions = new Map(few ? [] : view.list(versionsTable, {}).map((v) => [`${v.file_id} ${v.version}`, v]))
  return rows.map((f) => {
    const { mime, size } = versions.get(`${f.file_id} ${f.version}`) ?? currentVersion(view, f)
    const file = { folder: f.folder, version: f.version, mime, size, gone: f.deleted_at !== null }
    return { id: f.file_id, name: f.name, file }
  })
}

/** The folders that belong to an app this reader may see. The others are folders like any other. */
export const appFolders = (view: ReadView) =>
  view.list(appFoldersTable).flatMap(({ folder, node_id }) => {
    const node = view.findNode(node_id as NodeId)
    return node ? [{ folder, nodeId: node.id as NodeId, title: node.title, icon: node.icon }] : []
  })

/** Handed to apps/, which may not import kinds/. */
export const hasFolder = (view: ReadView, app: NodeId): boolean =>
  view.list(appFoldersTable, { node_id: app }).length > 0

/**
 * `folder`, or one beside it when an app has it already: an app may read, change and delete all in its own, and
 * one made before that name was kept (`reservedFolders`) keeps it.
 */
export function folderOfNoApp(tx: WriteTx, folder: string): string {
  const nameFor = createNamer([])
  const theirs = tx.list(appFoldersTable).map((a) => a.folder)
  let free = nameFor(folder)
  while (theirs.some((app) => inFolder(free, app))) free = nameFor(folder)
  return free
}

/** Tests lower it: ten thousand files take minutes to make. */
export const appFileLimits = { files: 10_000 }

/**
 * The app's folder, made when it has none. Called before a file goes in, and handed to actions/files.ts,
 * which may not import kinds/. It is named after the app once: renaming the app later moves no files.
 */
export function claimFolder(tx: WriteTx, page: AppPage): string {
  const own = tx.appFolder() ?? fail.notFound()
  if (own.path !== null) return own.path
  const name = cleanName(page.title?.trim() || text.files.appFolder)
  const nameFor = createNamer(reservedFolders)
  let folder = nameFor(name)
  while (own.taken(folder)) folder = nameFor(name)
  tx.put(appFoldersTable, { folder_id: newId.appFolder(), node_id: page.id, folder })
  return folder
}

/** A place in the app's folder for a file on its way there. One that another app has of its own in there is not. */
export function placeUnder(tx: WriteTx, page: AppPage, folder: string): string {
  const at = under(claimFolder(tx, page), folder)
  if (tx.appFolder()?.holds(at)) return at
  return tx.wholeProject() ? fail.notAllowed(text.apps.rules.notOwnFile) : fail.notFound()
}

/** Room for one more file in the app's folder, whose files this reader sees all of. */
export function refuseIfFull(view: ReadView): void {
  const own = view.appFolder()
  const kept = view.list(filesTable, { deleted_at: null }).filter((f) => own?.holds(f.folder)).length
  if (kept >= appFileLimits.files) fail.notAllowed(text.files.rules.appFolderFull(appFileLimits.files))
}

/** A folder as this reader is told of it. */
export const placeFor = (view: ReadView, folder: string): string => placeIn(view.appFolder(), folder)

/** Back from `placeFor`: a place in the app's folder, as the app says it. */
export const under = (own: string, folder: string): string => (folder === '' ? own : `${own}/${folder}`)

/**
 * What a view link shows of the library: the version each picture in a page is of, the current one of each
 * file in a cell, and with the whole library the current one of every file. Never what is in the trash.
 */
export const createFilesShown =
  (tables: readonly AnyTable[]): FilesShown =>
  (read, whole) => {
    const current = new Map(
      read.list(filesTable).flatMap((f) => (f.deleted_at === null ? [[f.file_id, f.version] as const] : [])),
    )
    const shown = new Map<string, Set<number>>()
    const show = (id: string, version: number | null) => {
      const now = current.get(id)
      if (now === undefined) return
      const versions = shown.get(id) ?? new Set()
      shown.set(id, versions.add(version ?? now))
    }
    if (whole) for (const id of current.keys()) show(id, null)
    for (const table of tables) {
      if (!table.files) continue
      for (const row of read.mentioning(table, table.files.in, idPrefix.file))
        for (const use of table.files.of(row)) show(use.id, use.version)
    }
    return { whole, versionsOf: (id) => shown.get(id) }
  }
