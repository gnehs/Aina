import { libraryTables, placeIn } from '../../core/apps'
import { folderProblem, inFolder, nameProblem, nameRules, tagProblem } from '../../core/filename'
import type { NodeId } from '../../core/ids'
import { languages } from '../../core/languages'
import { z } from '../../core/schema'
import { inLanguage } from '../../core/speaking'
import { defineTable, type RowOf, type RowRule } from '../../core/table'
import { text } from '../../core/text'

export type FileRow = {
  file_id: string
  folder: string
  name: string
  version: number
  tags: string
  deleted_at: string | null
}
export type VersionRow = {
  file_id: string
  version: number
  sha256: string
  size: number
  mime: string
  created_at: string
  created_by: string
}

export const readTags = (row: Pick<FileRow, 'tags'>): string[] => JSON.parse(row.tags) as string[]

/** Trimmed, one spelling each, no repeats. Their order is the person's. */
export const writeTags = (tags: readonly string[]): string =>
  JSON.stringify([...new Set(tags.map((t) => t.normalize('NFC').trim()))])

const wellFormed: RowRule<FileRow> = ({ after }) => {
  if (!after) return null
  const problem = nameProblem(after.name) ?? folderProblem(after.folder)
  if (problem) return problem
  const tags = readTags(after)
  if (tags.length > nameRules.tags) return text.files.issues.tooManyTags(nameRules.tags)
  return tags.map(tagProblem).find((p) => p !== null) ?? null
}

/** One live file per folder and name: a name is how people and agents say which file they mean. */
const uniqueName: RowRule<FileRow> = ({ before, after }, read) => {
  if (!after || after.deleted_at !== null) return null
  if (before && before.deleted_at === null && before.folder === after.folder && before.name === after.name) return null
  const same = read.list(filesTable, { folder: after.folder, name: after.name, deleted_at: null })
  return same.some((f) => f.file_id !== after.file_id) ? text.files.rules.nameTaken(after.name) : null
}

const currentVersionExists: RowRule<FileRow> = ({ after }, read) => {
  if (!after) return null
  const current = read.get(versionsTable, { file_id: after.file_id, version: after.version })
  return current ? null : text.files.rules.versionMissing
}

const noStrayVersions: RowRule<FileRow> = ({ before, after }, read) => {
  if (after || !before) return null
  return read.list(versionsTable, { file_id: before.file_id }).length > 0 ? text.files.rules.hasNewerVersions : null
}

export const filesTable = defineTable({
  name: libraryTables.files,
  key: ['file_id'],
  columns: {
    file_id: z.string(),
    folder: z.string(),
    name: z.string(),
    version: z.number().int().positive(),
    tags: z.string(),
    deleted_at: z.string().nullable(),
  },
  node: null,
  folder: (r) => r.folder,
  shown: (r, to) => ({ ...r, folder: placeIn(to.appFolder(), r.folder) }),
  search: (r) => (r.deleted_at === null ? [r.name, ...readTags(r)].join('\n') : null),
  /** The version they see is the file's version to them, and where it is kept says something only of the library. */
  throughLink(r, library) {
    const versions = library.versionsOf(r.file_id)
    if (!versions || r.deleted_at !== null) return null
    const version = versions.has(r.version) ? r.version : Math.max(...versions)
    return library.whole ? { ...r, version } : { ...r, version, folder: '', tags: writeTags([]) }
  },
  rules: [wellFormed, uniqueName, currentVersionExists, noStrayVersions],
})

const neverChanges: RowRule<VersionRow> = ({ before, after }) =>
  before && after ? text.files.rules.versionFixed : null

const notCurrent: RowRule<VersionRow> = ({ before, after }, read) => {
  if (after || !before) return null
  const file = read.get(filesTable, { file_id: before.file_id })
  return file?.version === before.version ? text.files.rules.versionMissing : null
}

const belongsToFile: RowRule<VersionRow> = ({ after }, read) =>
  after && !read.get(filesTable, { file_id: after.file_id }) ? text.files.rules.versionMissing : null

export const versionsTable = defineTable({
  name: '_aina_file_versions',
  key: ['file_id', 'version'],
  columns: {
    file_id: z.string(),
    version: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.number().int().nonnegative(),
    mime: z.string(),
    created_at: z.string(),
    created_by: z.string(),
  },
  node: null,
  folder: (r, read) => read.get(filesTable, { file_id: r.file_id })?.folder ?? null,
  throughLink: (r, library) =>
    library.versionsOf(r.file_id)?.has(r.version) ? { ...r, created_by: JSON.stringify(null) } : null,
  rules: [neverChanges, notCurrent, belongsToFile],
})

/** Where Aina itself puts files, in whichever language it was asked. An app with a folder of that name would get what others save there. */
export const reservedFolders: readonly string[] = languages.flatMap((l) =>
  inLanguage(l, () => [text.exports.folder, text.browser.downloadFolder]),
)

const appFolderColumns = { folder_id: z.string(), node_id: z.string(), folder: z.string() }
type AppFolderRow = RowOf<typeof appFolderColumns>

/**
 * An app may change every file in its folder, so the folder never becomes one that holds files of
 * someone else, whichever write puts it there. Those the same write moves along are its own.
 */
const holdsOnlyItsOwn: RowRule<AppFolderRow> = ({ before, after }, read) => {
  const t = text.files.rules
  const live = { deleted_at: null }
  if (!after) {
    const left = before && read.list(filesTable, live).some((f) => inFolder(f.folder, before.folder))
    return left ? t.appFolderInUse : null
  }
  if (before?.folder === after.folder && before.node_id === after.node_id) return null
  if (after.folder === '') return text.files.issues.folderBlank
  if (reservedFolders.includes(after.folder)) return t.appFolderReserved(after.folder)
  const problem = folderProblem(after.folder)
  if (problem) return problem
  const others = read.list(appFoldersTable, {}).filter((a) => a.folder_id !== after.folder_id)
  if (others.some((a) => a.node_id === after.node_id)) return t.appFolderReplaced(after.folder)
  const taken =
    others.some((a) => a.folder === after.folder) ||
    read.listSince(filesTable, live, 0).some((f) => inFolder(f.folder, after.folder))
  return taken ? t.appFolderTaken(after.folder) : null
}

/**
 * The folder each app keeps its files in. A folder is only what the files in it say (docs/decisions/25),
 * so whatever moves one moves this row along. It belongs to no node, as the files do: an agent that may
 * not see the app may still move the folder, and is not told whose it is.
 */
export const appFoldersTable = defineTable({
  name: libraryTables.appFolders,
  key: ['folder_id'],
  columns: appFolderColumns,
  node: null,
  folder: (r) => r.folder,
  shown: (r, to) => ({
    ...r,
    node_id: to.findNode(r.node_id as NodeId) ? r.node_id : '',
    folder: placeIn(to.appFolder(), r.folder),
  }),
  rules: [holdsOnlyItsOwn],
})
