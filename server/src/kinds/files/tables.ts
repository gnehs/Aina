import { folderProblem, nameProblem, nameRules, tagProblem } from '../../core/filename'
import { z } from '../../core/schema'
import { defineTable, type RowRule } from '../../core/table'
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
  name: '_aina_files',
  key: ['file_id'],
  columns: {
    file_id: z.string(),
    folder: z.string(),
    name: z.string(),
    version: z.number().int().positive(),
    tags: z.string(),
    deleted_at: z.string().nullable(),
  },
  node: () => null,
  search: (r) => (r.deleted_at === null ? [r.name, ...readTags(r)].join('\n') : null),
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
  node: () => null,
  rules: [neverChanges, notCurrent, belongsToFile],
})
