/**
 * The project's file library. These actions arrange the list; the bytes themselves travel over the
 * HTTP routes in adapters/files.ts and are kept by actions/files.ts. A file enters the list only
 * through finish_upload, whose `prepare` has the complete content in place before the row is written.
 */
import { defineAction, type ReadView, visitorRead, type WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import {
  cleanFolder,
  cleanName,
  createNamer,
  folderProblem,
  inFolder,
  nameProblem,
  nameRules,
  tagProblem,
} from '../../core/filename'
import { type FileId, idPrefix, newId, type UploadId } from '../../core/ids'
import { BasisSchema, FileIdSchema, ProjectIdSchema, UploadIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import {
  appFolders,
  currentVersion,
  describeFile,
  describeVersion,
  type FileInfo,
  listFiles as listLibrary,
  liveAt,
  liveFile,
  liveIn,
  placeFor,
  placeUnder,
  refuseIfFull,
  trashedFile,
  under,
} from './library'
import { appFoldersTable, type FileRow, filesTable, readTags, versionsTable, writeTags } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleFile = `${idPrefix.file}01JEXAMPLE0000000000000000`

const checked = (problem: (s: string) => string | null, clean: (s: string) => string) =>
  z
    .string()
    .max(4000)
    .transform((raw, ctx) => {
      const value = clean(raw.normalize('NFC'))
      const message = problem(value)
      if (message === null) return value
      ctx.addIssue({ code: 'custom', message })
      return z.NEVER
    })
export const NameSchema = checked(nameProblem, (s) => s.trim())
/** 「/報告/2026/」 and 「報告/2026」 are the same folder. */
export const FolderSchema = checked(folderProblem, (s) => s.replace(/^\/+|\/+$/g, ''))
const TagSchema = checked(tagProblem, (s) => s.trim())
/** As many as one listing returns, so everything on screen can be selected and moved at once. */
const MAX_LISTED = 20_000
const FileIdsSchema = z.array(FileIdSchema).min(1).max(MAX_LISTED)
const project = { projectId: ProjectIdSchema }

/** The file an app's upload becomes. The same upload finished twice is the same file. */
const fileOf = (id: UploadId): FileId => `${idPrefix.file}${id.slice(idPrefix.upload.length)}` as FileId
const target = { ...project, basis: BasisSchema }

/** The file as whoever asks is told of it: an app hears of places inside its own folder. */
const told = (view: ReadView, f: FileInfo): FileInfo => ({ ...f, folder: placeFor(view, f.folder) })

/** What someone is told of a file who has an app's link: not who uploaded it. */
const toVisitors = ({ updatedBy: _, deletedAt: __, ...file }: FileInfo) => file

const OwnFiles = z.object({
  ...project,
  folder: FolderSchema.optional(),
  query: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  offset: z.number().int().min(0).optional(),
  since: BasisSchema.optional(),
})

function ownFiles(view: ReadView, input: z.output<typeof OwnFiles>) {
  const own = view.appFolder() ?? fail.notFound()
  const basis = view.basis()
  if (input.since === basis) return { basis, unchanged: true as const }
  const from = input.offset ?? 0
  const all =
    own.path === null
      ? []
      : listLibrary(view, { deleted: false, folder: under(own.path, input.folder ?? ''), query: input.query ?? '' })
  const mine = all.filter((f) => own.holds(f.folder))
  return {
    basis,
    unchanged: false as const,
    total: mine.length,
    files: mine.slice(from, from + (input.limit ?? 200)).map((f) => told(view, f)),
  }
}

export const listOwnFiles = defineAction({
  name: 'files.list_own',
  summary: text.files.actions.listOwn,
  mcp: null,
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: OwnFiles,
  example: { projectId: exampleProject, folder: text.examples.photos },
  run: ownFiles,
})

/** `files.list_own` for whoever has the app's link. Until its owner agrees they are not told that there are any. */
export const ownFilesForVisitors = visitorRead({
  input: OwnFiles,
  example: listOwnFiles.example,
  run(view, input) {
    const own = ownFiles(view, input)
    return own.unchanged ? own : { ...own, files: own.files.map(toVisitors) }
  },
})

export const startOwnUpload = defineAction({
  name: 'files.start_own_upload',
  summary: text.files.actions.startOwnUpload,
  mcp: null,
  app: true,
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'use',
  mutates: true,
  input: z.object({
    ...project,
    folder: FolderSchema.optional(),
    name: z.string().max(4000),
    size: z.number().int().nonnegative(),
    /** Whether a file of that name gets a new version instead of a neighbour. */
    replace: z.boolean().optional(),
  }),
  example: {
    projectId: exampleProject,
    folder: text.examples.photos,
    name: text.examples.picture,
    size: 120_000,
  },
  run: ({ handle, meta, services }, input) =>
    services.files.startOwnUpload(handle, meta, {
      folder: input.folder ?? '',
      name: cleanName(input.name),
      size: input.size,
      replace: input.replace ?? false,
    }),
})

const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

/**
 * A file's name is whatever its uploader chose, and may be that of a file the agent has where it stands.
 * The shell looks, not curl: --no-clobber saves under another name without saying so, and before 7.83
 * is an unknown option. -f and not --fail-with-body, which would leave the error in the file.
 */
export function downloadCommand(name: string, url: string): string {
  const to = quoted(`./${name}`)
  const taken = `echo ${quoted(text.files.curlTaken)} >&2; false`
  return `if [ -e ${to} ] || [ -L ${to} ]; then ${taken}; else curl -fsS -o ${to} ${quoted(url)}; fi`
}

/** Ask for a shell command that has the address in it, in place of the address. */
export const CurlSchema = z.boolean().optional()

/** The address is the secret, so an answer has it once: by itself, or inside the command that was asked for. */
export function addressed<T extends object>(rest: T, url: string, curl: string | null) {
  const out: T & { url?: string; curl?: string } = curl === null ? { ...rest, url } : { ...rest, curl }
  return out
}

const listInput = z.object({
  ...project,
  folder: FolderSchema.optional(),
  query: z.string().max(200).optional(),
  deleted: z.boolean().optional(),
  limit: z.number().int().min(1).max(MAX_LISTED).optional(),
  offset: z.number().int().min(0).optional(),
  since: BasisSchema.optional(),
})

function listed(view: ReadView, input: z.output<typeof listInput>) {
  const basis = view.basis()
  if (input.since === basis) return { basis, unchanged: true as const }
  const all = listLibrary(view, {
    deleted: input.deleted ?? false,
    folder: input.folder ?? '',
    query: input.query ?? '',
  })
  const from = input.offset ?? 0
  return {
    basis,
    unchanged: false as const,
    total: all.length,
    files: all.slice(from, from + (input.limit ?? 200)),
    /** Folders that apps keep their files in. None through a view link: which app has which is not shown. */
    appFolders: appFolders(view),
  }
}

export const listFiles = defineAction({
  name: 'files.list',
  summary: text.files.actions.list,
  mcp: { tool: 'list_files' },
  app: 'files',
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: listInput,
  example: { projectId: exampleProject, folder: text.examples.contracts, query: text.examples.lease },
  run({ view, handle, services }, input) {
    const found = listed(view, input)
    if (found.unchanged) return found
    const seen = services.pictures(handle)
    const files = found.files.map((f) => ({ ...f, updatedBy: f.updatedBy && seen.actor(f.updatedBy) }))
    return { ...found, files, usage: services.files.limits(handle) }
  },
})

/** `files.list` for whoever has a view link: the files it shows, and not how full the library is. */
export const filesThroughLink = visitorRead({
  input: listInput,
  example: listFiles.example,
  run(view, input) {
    const found = listed(view, input)
    return found.unchanged ? found : { ...found, usage: null }
  },
})

/** `files.list` for whoever has an app's link: all files or none, and not who uploaded a file, what is in the trash, or how full it is. */
export const filesForVisitors = visitorRead({
  input: listFiles.input.pick({ projectId: true, folder: true, query: true, limit: true, offset: true }),
  example: listFiles.example,
  run(view, input) {
    if (!view.wholeProject()) return fail.notFound()
    const all = listLibrary(view, { deleted: false, folder: input.folder ?? '', query: input.query ?? '' })
    const from = input.offset ?? 0
    return {
      basis: view.basis(),
      total: all.length,
      files: all.slice(from, from + (input.limit ?? 200)).map(toVisitors),
    }
  },
})

export const getFile = defineAction({
  name: 'files.get',
  summary: text.files.actions.get,
  mcp: { tool: 'get_file' },
  app: 'files',
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({ ...project, fileId: FileIdSchema }),
  example: { projectId: exampleProject, fileId: exampleFile },
  run({ view, handle, services }, input) {
    const file = liveFile(view, input.fileId)
    const seen = services.pictures(handle)
    const versions = view
      .list(versionsTable, { file_id: file.file_id })
      .map(describeVersion)
      .map((v) => ({ ...v, by: v.by && seen.actor(v.by) }))
      .reverse()
    return { basis: view.basis(), file: describeFile(file, currentVersion(view, file)), versions }
  },
})

export const downloadUrl = defineAction({
  name: 'files.download_url',
  summary: text.files.actions.downloadUrl,
  mcp: { tool: 'get_download_url' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({
    ...project,
    fileId: FileIdSchema,
    version: z.number().int().positive().optional(),
    curl: CurlSchema,
  }),
  example: { projectId: exampleProject, fileId: exampleFile },
  run({ handle, services }, input) {
    const { url, expiresAt, fileId, version, name, size, mime, sha256 } = services.files.createDownloadUrl(
      handle,
      input.fileId,
      input.version ?? null,
    )
    const file = { expiresAt, fileId, version, name, size, mime, sha256 }
    return addressed(file, url, input.curl ? downloadCommand(name, url) : null)
  },
})

export const uploadUrl = defineAction({
  name: 'files.upload_url',
  summary: text.files.actions.uploadUrl,
  mcp: { tool: 'create_upload_url' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'use',
  mutates: true,
  input: z.object({
    ...project,
    folder: FolderSchema.optional(),
    name: NameSchema,
    maxBytes: z.number().int().positive().optional(),
    sha256: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, { message: text.files.issues.sha256 })
      .toLowerCase()
      .optional(),
    curl: CurlSchema,
  }),
  example: {
    projectId: exampleProject,
    folder: text.examples.reports,
    name: text.examples.report,
    maxBytes: 5_000_000,
  },
  run({ view, handle, meta, services }, input) {
    const folder = input.folder ?? ''
    const existing = liveAt(view, folder, input.name)
    const replaces = existing && { fileId: FileIdSchema.parse(existing.file_id), version: existing.version }
    const made = services.files.createUploadUrl(handle, meta, {
      folder,
      name: input.name,
      maxBytes: input.maxBytes ?? null,
      sha256: input.sha256 ?? null,
      replaces,
    })
    const { url, ...link } = made
    const curl = input.curl ? `curl --fail-with-body -sS -T ${quoted(text.files.curlSource)} ${quoted(url)}` : null
    return addressed(
      { ...link, folder, name: input.name, replaces, note: text.files.uploadNote(existing !== null) },
      url,
      curl,
    )
  },
})

export const startUpload = defineAction({
  name: 'files.start_upload',
  summary: text.files.actions.startUpload,
  mcp: null,
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'use',
  mutates: true,
  input: z.object({
    ...project,
    folder: z.string().max(4000),
    name: z.string().max(4000),
    size: z.number().int().nonnegative(),
  }),
  example: { projectId: exampleProject, folder: '', name: text.examples.photo, size: 120_000 },
  run({ handle, meta, services }, input) {
    const folder = cleanFolder(input.folder)
    const problem = folderProblem(folder)
    if (problem) fail.invalid([{ path: 'folder', message: problem }])
    return services.files.startUpload(handle, meta, { folder, name: cleanName(input.name), size: input.size })
  },
})

export const cancelUpload = defineAction({
  name: 'files.cancel_upload',
  summary: text.files.actions.cancelUpload,
  mcp: null,
  app: true,
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'use',
  mutates: true,
  input: z.object({ ...project, uploadId: UploadIdSchema }),
  example: { projectId: exampleProject, uploadId: `${idPrefix.upload}01JEXAMPLE0000000000000000` },
  async run({ handle, services }, input) {
    await services.files.cancelUpload(handle, input.uploadId)
    return {}
  },
})

/**
 * Lists a received file. The same name in the same folder gets a new version; content identical to
 * the current version changes nothing, so finishing twice is harmless. An app's file keeps its own place
 * beside one of the same name, unless it asked to replace it.
 */
export const finishUpload = defineAction({
  name: 'files.upload',
  summary: text.files.actions.finishUpload,
  mcp: null,
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, uploadId: UploadIdSchema }),
  example: { projectId: exampleProject, basis: 0, uploadId: `${idPrefix.upload}01JEXAMPLE0000000000000000` },
  prepare: (_view, input, ctx) => ctx.services.files.seal(ctx.handle, input.uploadId),
  run(tx, input, received) {
    const { sha256, size, mime, app } = received
    // Only now, in the write itself, is it settled where an app's folder is.
    const folder = app ? placeUnder(tx, app, received.folder) : received.folder
    const existing = app && !app.replace ? null : liveAt(tx, folder, received.name)
    const id = app ? fileOf(input.uploadId) : newId.file()
    const done = app && tx.get(filesTable, { file_id: id })
    if (done) return told(tx, describeFile(done, currentVersion(tx, done)))
    if (app && !existing) refuseIfFull(tx)
    const name = app && !existing ? createNamer(liveIn(tx, folder).map((f) => f.name))(received.name) : received.name
    const { replaces } = received
    if (replaces !== undefined) {
      const asPromised = replaces
        ? existing?.file_id === replaces.fileId && existing.version === replaces.version
        : existing === null
      if (!asPromised) fail.notAllowed(text.files.rules.changedSinceLink(name))
    }
    if (existing && currentVersion(tx, existing).sha256 === sha256) {
      return told(tx, describeFile(existing, currentVersion(tx, existing)))
    }
    const file = existing ?? { file_id: id, folder, name, version: 0, tags: '[]', deleted_at: null }
    return told(tx, addVersion(tx, file, { sha256, size, mime, created_by: JSON.stringify(received.by) }))
  },
})

export function addVersion(
  tx: WriteTx,
  file: FileRow,
  body: { sha256: string; size: number; mime: string; created_by: string },
) {
  const row = { ...file, version: file.version + 1 }
  const v = { file_id: file.file_id, version: row.version, ...body, created_at: new Date().toISOString() }
  tx.put(versionsTable, v)
  tx.put(filesTable, row)
  return describeFile(row, v)
}

/** An older version's content becomes the newest version, so nothing in between is lost. */
export const restoreVersion = defineAction({
  name: 'files.restore_version',
  summary: text.files.actions.restoreVersion,
  mcp: { tool: 'restore_file_version' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, fileId: FileIdSchema, version: z.number().int().positive() }),
  example: { projectId: exampleProject, basis: 0, fileId: exampleFile, version: 1 },
  run(tx, input) {
    const file = liveFile(tx, input.fileId)
    const old = tx.get(versionsTable, { file_id: file.file_id, version: input.version }) ?? fail.notFound()
    if (old.sha256 === currentVersion(tx, file).sha256) fail.notAllowed(text.files.rules.alreadyCurrent)
    const { sha256, size, mime, created_by } = old
    return addVersion(tx, file, { sha256, size, mime, created_by })
  },
})

export const renameFile = defineAction({
  name: 'files.rename',
  summary: text.files.actions.rename,
  mcp: { tool: 'rename_file' },
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, fileId: FileIdSchema, name: NameSchema }),
  example: { projectId: exampleProject, basis: 0, fileId: exampleFile, name: text.examples.signedLease },
  run(tx, input) {
    const file = { ...liveFile(tx, input.fileId), name: input.name }
    tx.put(filesTable, file)
    return told(tx, describeFile(file, currentVersion(tx, file)))
  },
})

const each = (tx: WriteTx, ids: readonly FileId[], find: typeof liveFile, change: (f: FileRow) => FileRow) => {
  const files = [...new Set(ids)].map((id) => {
    const file = change(find(tx, id))
    tx.put(filesTable, file)
    return { id: file.file_id, folder: placeFor(tx, file.folder), name: file.name }
  })
  return { count: files.length, files }
}

export const moveFiles = defineAction({
  name: 'files.move',
  summary: text.files.actions.move,
  mcp: { tool: 'move_files' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, fileIds: FileIdsSchema, folder: FolderSchema }),
  example: {
    projectId: exampleProject,
    basis: 0,
    fileIds: [exampleFile],
    folder: text.examples.contractsOfYear,
  },
  run(tx, input) {
    // The table's rule says the same, but asks once per file for every file of that name: with a
    // thousand files called index.html, a million rows.
    const holder = new Map(liveIn(tx, input.folder).map((f) => [f.name, f.file_id]))
    return each(tx, input.fileIds, liveFile, (f) => {
      if ((holder.get(f.name) ?? f.file_id) !== f.file_id) fail.notAllowed(text.files.rules.nameTaken(f.name))
      holder.set(f.name, f.file_id)
      return { ...f, folder: input.folder }
    })
  },
})

/** A folder is the files in it, so renaming or moving one rewrites where they are. */
export const moveFolder = defineAction({
  name: 'files.move_folder',
  summary: text.files.actions.moveFolder,
  mcp: { tool: 'move_folder' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, from: FolderSchema, to: FolderSchema }),
  example: {
    projectId: exampleProject,
    basis: 0,
    from: text.examples.contracts,
    to: text.examples.contractsMoved,
  },
  run(tx, input) {
    const { from, to } = input
    const moved = (folder: string) => {
      const rest = folder.slice(from.length)
      return to === '' ? rest.slice(1) : to + rest
    }
    if (from === '') fail.invalid([{ path: 'from', message: text.files.issues.folderBlank }])
    if (to !== from && inFolder(to, from)) fail.notAllowed(text.files.rules.folderIntoItself)
    const inside = tx.list(filesTable, { deleted_at: null }).filter((f) => inFolder(f.folder, from))
    if (inside.length === 0) fail.notFound()
    for (const f of inside) tx.put(filesTable, { ...f, folder: moved(f.folder) })
    for (const a of tx.list(appFoldersTable).filter((a) => inFolder(a.folder, from))) {
      const folder = moved(a.folder)
      // Emptied out at the top: there is no folder left to keep for the app.
      if (folder === '') tx.del(appFoldersTable, a)
      else tx.put(appFoldersTable, { ...a, folder })
    }
    return { count: inside.length }
  },
})

export const tagFiles = defineAction({
  name: 'files.tag',
  summary: text.files.actions.tag,
  mcp: { tool: 'tag_files' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    fileIds: FileIdsSchema,
    add: z.array(TagSchema).max(nameRules.tags).optional(),
    remove: z.array(z.string().max(200)).max(nameRules.tags).optional(),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    fileIds: [exampleFile],
    add: [text.examples.signed],
    remove: [text.examples.unsigned],
  },
  run: (tx, input) =>
    each(tx, input.fileIds, liveFile, (f) => {
      const kept = readTags(f).filter((t) => !input.remove?.includes(t))
      return { ...f, tags: writeTags([...kept, ...(input.add ?? [])]) }
    }),
})

export const deleteFiles = defineAction({
  name: 'files.delete',
  summary: text.files.actions.delete,
  mcp: { tool: 'delete_files' },
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, fileIds: FileIdsSchema }),
  example: { projectId: exampleProject, basis: 0, fileIds: [exampleFile] },
  run(tx, input) {
    const at = new Date().toISOString()
    return each(tx, input.fileIds, liveFile, (f) => ({ ...f, deleted_at: at }))
  },
})

/** Back where it was. If its name was taken meanwhile, it comes back as 「名稱 (2)」. */
export const restoreFiles = defineAction({
  name: 'files.restore',
  summary: text.files.actions.restore,
  mcp: { tool: 'restore_files' },
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, fileIds: FileIdsSchema }),
  example: { projectId: exampleProject, basis: 0, fileIds: [exampleFile] },
  run(tx, input) {
    const namers = new Map<string, (name: string) => string>()
    const namerFor = (folder: string) => {
      const known = namers.get(folder) ?? createNamer(liveIn(tx, folder).map((f) => f.name))
      namers.set(folder, known)
      return known
    }
    return each(tx, input.fileIds, trashedFile, (f) => ({ ...f, deleted_at: null, name: namerFor(f.folder)(f.name) }))
  },
})
