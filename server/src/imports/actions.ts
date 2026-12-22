/** Files of the library as sheets, databases and docs. The file itself always stays where it is. */
import { defineAction, type PrepareContext, type ReadView, type WriteTx } from '../actions/define'
import type { FileVersion } from '../actions/files'
import { principalOf } from '../core/actor'
import { fail } from '../core/errors'
import { cleanName } from '../core/filename'
import { type FileId, idPrefix, type NodeId, newId, type UserId } from '../core/ids'
import { BasisSchema, FileIdSchema, NodeIdSchema, ProjectIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'
import { databaseNode, loadColumns, startDatabase } from '../kinds/database/load'
import { type Column, columnTypes, limits as databaseLimits } from '../kinds/database/model'
import { columnOrFail, writeRows } from '../kinds/database/rows'
import { searchText } from '../kinds/database/tables'
import { fileUrl } from '../kinds/doc/blocks'
import { type Rendered, writeRun } from '../kinds/doc/document'
import { adopted } from '../kinds/doc/markdown-worker'
import { addVersion } from '../kinds/files/actions'
import { liveFile, liveIn } from '../kinds/files/library'
import { filesTable } from '../kinds/files/tables'
import { putSheet, type TabModel } from '../kinds/sheet/snapshot'
import { addNode } from '../tree/actions'
import type { Mapping } from './mapping'
import { mergePlan } from './merge'
import { answered, child, choices, type Opened, openFile, together } from './read'
import { encodings, type ImportKind, importKinds, type Lost, type TableHead, type TableOptions } from './shape'
import { calculated, modelsOf, shownText } from './sheet'
import { importsTable, readLost } from './tables'

const t = text.imports
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const exampleFile = `${idPrefix.file}01JEXAMPLE0000000000000000`

const Source = z.number().int().min(1).max(20_000)
const Place = {
  tab: z.string().max(200).optional(),
  headerRow: z.number().int().min(1).max(100_000).nullable().optional(),
}
const TableSchema = z.strictObject({
  ...Place,
  columns: z
    .array(
      z.strictObject({
        source: Source,
        name: z.string().trim().min(1).max(databaseLimits.name),
        type: z.enum(columnTypes),
      }),
    )
    .min(1)
    .max(databaseLimits.columns)
    .optional(),
})
const what = {
  projectId: ProjectIdSchema,
  fileId: FileIdSchema,
  as: z.enum(importKinds).optional(),
  table: TableSchema.optional(),
  encoding: z.enum(encodings).optional(),
}
type Asked = { readonly as?: ImportKind | undefined; readonly table?: TableOptions | undefined }

function kindFor({ source }: Opened, { as, table }: Asked): ImportKind {
  const possible = choices[source.format]
  const kind = as ?? possible[0] ?? fail.notFound()
  if (!possible.includes(kind)) fail.invalid([{ path: 'as', message: t.issues.cannot(t.issues.kinds[kind]) }])
  if (table && kind !== 'database') fail.invalid([{ path: 'table', message: t.issues.optionsOnlyInTables }])
  return kind
}

const titleOf = ({ name }: FileVersion) =>
  name
    .replace(/\.[^.]{1,10}$/, '')
    .trim()
    .slice(0, 200) || name.trim().slice(0, 200)

/** What a document calls itself, when it opens with that. */
function headingOf(blocks: readonly Rendered[]): string | null {
  const first = blocks[0]?.block
  if (first?.type !== 'heading' || first.props.level !== 1) return null
  const words = first.content.map((c) => (c.type === 'text' ? c.text : c.content.map((x) => x.text).join('')))
  const heading = words.join('').replace(/\s+/g, ' ').trim()
  return heading && heading.length <= 200 ? heading : null
}

const unfitText = {
  look: t.lost.look,
  link: t.lost.docLink,
  image: t.lost.docImage,
  media: t.lost.media,
  mergedCells: t.lost.mergedCells,
  block: t.lost.block,
} as const

async function readSheet(source: Opened['source'], owner: UserId) {
  const book = answered(await child.run('book', owner, source))
  const tabs = modelsOf(book.value)
  const { fresh, lost } = await calculated(tabs, owner)
  return { tabs, fresh, lost: together(book.lost, lost) }
}

/** `address` gives each picture the address its block shows it at. */
async function readDoc(source: Opened['source'], owner: UserId, address: (index: number) => string) {
  const doc = answered(await child.run('document', owner, source))
  const { body, pictures, encoding } = doc.value
  const images = Object.fromEntries(pictures.map((_, i) => [`aina-picture:${i}`, address(i)]))
  const format = source.format === 'markdown' || source.format === 'text' ? source.format : 'html'
  const { blocks, unfit } = await adopted(owner, { body, format, images })
  if (blocks.length === 0) fail.notAllowed(t.unreadable.empty)
  const lost = Object.entries(unfitText).flatMap(([k, words]): Lost[] => {
    const count = unfit[k as keyof typeof unfitText]
    return count ? [{ what: words, count, where: [] }] : []
  })
  // Word says a document is coloured once, and its HTML would say so again.
  return {
    blocks,
    pictures,
    encoding,
    lost: together(
      doc.lost,
      lost.filter((l) => !doc.lost.some((x) => x.what === l.what)),
    ),
  }
}

type SheetSample = {
  readonly name: string
  readonly rows: number
  readonly columns: number
  readonly sample: string[][]
}

function sampleOf(tab: TabModel): SheetSample {
  let [rows, columns] = [0, 0]
  for (const key of tab.cells.keys()) {
    const [r = 0, c = 0] = key.split(',').map(Number)
    ;[rows, columns] = [Math.max(rows, r + 1), Math.max(columns, c + 1)]
  }
  const sample = Array.from({ length: Math.min(rows, 20) }, (_, r) =>
    Array.from({ length: Math.min(columns, 12) }, (_, c) => shownText(tab.cells.get(`${r},${c}`))),
  )
  return { name: tab.name, rows, columns, sample }
}

type Sample =
  | { readonly as: 'sheet'; readonly tabs: readonly SheetSample[] }
  | (TableHead & { readonly as: 'database'; readonly sample: string[][] })
  | {
      readonly as: 'doc'
      readonly encoding: TableHead['encoding']
      readonly blocks: number
      readonly pictures: number
      readonly sample: readonly { readonly type: string; readonly text: string }[]
    }

export const previewImport = defineAction({
  name: 'import.preview',
  summary: t.actions.preview,
  mcp: { tool: 'preview_import' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object(what),
  example: { projectId: exampleProject, fileId: exampleFile, as: 'database', table: { headerRow: 1 } },
  async run({ handle, view, services }, input) {
    const opened = openFile({ handle, services }, input.fileId, input.encoding)
    const kind = kindFor(opened, input)
    const owner = principalOf(handle.session.actor)
    const about = {
      basis: view.basis(),
      file: { id: opened.file.fileId, version: opened.file.version, name: opened.file.name, size: opened.file.size },
      format: opened.source.format,
      choices: choices[opened.source.format],
      title: titleOf(opened.file),
    }
    const done = (preview: Sample, lost: readonly Lost[], title = about.title) => ({ ...about, title, preview, lost })
    switch (kind) {
      case 'sheet': {
        const { tabs, lost } = await readSheet(opened.source, owner)
        return done({ as: 'sheet', tabs: tabs.map(sampleOf) }, lost)
      }
      case 'database': {
        const r = answered(await child.run('peek', owner, { source: opened.source, options: input.table ?? {} }))
        return done({ as: 'database', ...r.value }, r.lost)
      }
      case 'doc': {
        const r = await readDoc(opened.source, owner, () => fileUrl(exampleFile, 1))
        const sample = r.blocks.slice(0, 40).map(({ block, md }) => ({ type: block.type, text: md.slice(0, 500) }))
        const { encoding, pictures, blocks } = r
        const count = { blocks: blocks.length, pictures: pictures.length }
        return done({ as: 'doc', encoding, ...count, sample }, r.lost, headingOf(blocks) ?? undefined)
      }
    }
  },
})

type Picture = {
  readonly fileId: FileId
  readonly name: string
  readonly sha256: string
  readonly size: number
  readonly mime: string
  readonly created_by: string
}
type Content =
  | { readonly kind: 'sheet'; readonly tabs: readonly TabModel[]; readonly fresh: boolean }
  | {
      readonly kind: 'database'
      readonly columns: readonly Column[]
      readonly rows: Parameters<typeof startDatabase>[3] & {}
    }
  | { readonly kind: 'doc'; readonly blocks: readonly Rendered[]; readonly pictures: readonly Picture[] }
type Prepared = { readonly file: FileVersion; readonly content: Content; readonly lost: readonly Lost[] }

async function prepareContent(opened: Opened, input: Asked, ctx: PrepareContext): Promise<Omit<Prepared, 'file'>> {
  const { source } = opened
  const kind = kindFor(opened, input)
  switch (kind) {
    case 'sheet': {
      const { tabs, fresh, lost } = await readSheet(source, ctx.principal)
      return { content: { kind, tabs, fresh }, lost }
    }
    case 'database': {
      const { value, lost } = answered(await child.run('table', ctx.principal, { source, options: input.table ?? {} }))
      const columns = value.built.map((b, i): Column => {
        const { name = '', type = 'text' } = value.columns[i] ?? {}
        return { ...b, name, type }
      })
      const chars = value.rows.reduce((n, cells) => n + searchText(cells).length, 0)
      if (chars > databaseLimits.write) fail.notAllowed(t.unreadable.tooMuchText)
      return { content: { kind, columns, rows: value.rows }, lost }
    }
    case 'doc': {
      const ids: FileId[] = []
      const { blocks, pictures, lost } = await readDoc(source, ctx.principal, (i) => {
        const id = newId.file()
        ids[i] = id
        return fileUrl(id, 1)
      })
      const created_by = JSON.stringify(ctx.by)
      const kept = pictures.map((p, i): Picture => {
        const stored = ctx.services.files.keep(ctx.handle, Buffer.from(p.base64, 'base64'))
        return { fileId: ids[i] ?? newId.file(), name: p.name, ...stored, created_by }
      })
      return { content: { kind, blocks, pictures: kept }, lost }
    }
  }
}

/** The document's pictures in a folder of their own beside it, so its neighbours stay easy to find. */
function putPictures(tx: WriteTx, beside: string, title: string, pictures: readonly Picture[]) {
  if (pictures.length === 0) return
  const base = [beside, cleanName(t.pictureFolder(title)).slice(0, 80)].filter(Boolean).join('/')
  let folder = base
  for (let n = 2; liveIn(tx, folder).length > 0; n++) folder = `${base} ${n}`
  for (const { fileId, name, ...body } of pictures) {
    addVersion(tx, { file_id: fileId, folder, name, version: 0, tags: '[]', deleted_at: null }, body)
  }
}

/** Fills a new node and says how much is in it. */
function fill(tx: WriteTx, nodeId: NodeId, title: string, beside: string, content: Content): number {
  switch (content.kind) {
    case 'sheet':
      putSheet(tx, nodeId, content.tabs, content.fresh)
      return content.tabs.reduce((n, tab) => n + tab.cells.size, 0)
    case 'database':
      startDatabase(tx, nodeId, content.columns, content.rows)
      return content.rows.length
    case 'doc': {
      putPictures(tx, beside, title, content.pictures)
      // The page shows its title already; the document would say it a second time.
      const blocks = headingOf(content.blocks) === title ? content.blocks.slice(1) : content.blocks
      const items = blocks.map((b) => ({ ...b, old: null }))
      writeRun(tx, nodeId, [], { start: 0, end: 0 }, items)
      return items.length
    }
  }
}

export const importFile = defineAction({
  name: 'import.run',
  summary: t.actions.run,
  mcp: { tool: 'import_file' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...what,
    basis: BasisSchema,
    parentId: NodeIdSchema.nullable(),
    afterId: NodeIdSchema.nullable().optional(),
    title: TitleSchema.optional(),
  }),
  example: { projectId: exampleProject, basis: 0, fileId: exampleFile, parentId: null, as: 'database' },
  async prepare(view, input, ctx): Promise<Prepared> {
    // Before minutes of reading: a place that is not there is said at once.
    if (input.parentId !== null) view.node(input.parentId)
    const opened = openFile(ctx, input.fileId, input.encoding)
    return { file: opened.file, ...(await prepareContent(opened, input, ctx)) }
  },
  run(tx, input, { file, content, lost }) {
    const original = liveFile(tx, file.fileId)
    const heading = content.kind === 'doc' ? headingOf(content.blocks) : null
    const title = input.title ?? heading ?? titleOf(file)
    const { id } = addNode(tx, { parentId: input.parentId, afterId: input.afterId, kind: content.kind, title })
    const amount = fill(tx, id, title, original.folder, content)
    const { fileId, version, name } = file
    const at = new Date().toISOString()
    tx.put(importsTable, { node_id: id, file_id: fileId, version, name, at, lost: JSON.stringify(lost) })
    tx.detail({ change: 'imported', fileId, version, name, kind: content.kind, amount })
    return { nodeId: id, title, kind: content.kind, amount, lost }
  },
})

const into = {
  projectId: ProjectIdSchema,
  nodeId: NodeIdSchema,
  fileId: FileIdSchema,
  encoding: z.enum(encodings).optional(),
  table: z.strictObject(Place).optional(),
  mapping: z
    .array(z.strictObject({ source: Source, column: z.string().min(1).max(databaseLimits.name) }))
    .min(1)
    .max(databaseLimits.columns)
    .optional(),
  match: z.string().min(1).max(databaseLimits.name).nullable().default(null),
}
type IntoInput = {
  readonly nodeId: NodeId
  readonly fileId: FileId
  readonly encoding?: Parameters<typeof openFile>[2]
  readonly table?: TableOptions | undefined
  readonly mapping?: Mapping | undefined
  readonly match: string | null
}

const plainColumn = ({ id, name, type, options }: Column): Column => ({ id, name, type, options })

async function readInto(view: ReadView, input: IntoInput, ctx: Parameters<typeof openFile>[0], owner: UserId) {
  databaseNode(view, input.nodeId)
  const opened = openFile(ctx, input.fileId, input.encoding)
  if (!choices[opened.source.format].includes('database')) {
    fail.notAllowed(t.issues.cannot(t.issues.kinds.database))
  }
  const columns = loadColumns(view, input.nodeId).map(plainColumn)
  const mapping =
    input.mapping?.map((m, i) => ({
      source: m.source,
      column: columnOrFail(columns, m.column, `mapping.${i}.column`).id,
    })) ?? null
  const options = input.table ?? {}
  const { value, lost } = answered(await child.run('rows', owner, { source: opened.source, options, columns, mapping }))
  const match = input.match === null ? null : columnOrFail(columns, input.match, 'match')
  if (match?.type === 'bool') fail.invalid([{ path: 'match', message: t.issues.matchBool }])
  if (match && value.mapping.length > 0 && !value.mapping.some((m) => m.column === match.id)) {
    fail.invalid([{ path: 'match', message: t.issues.matchNotMapped(match.name) }])
  }
  return { file: opened.file, read: value, match: match?.id ?? null, columns, lost }
}

export const previewRows = defineAction({
  name: 'import.preview_rows',
  summary: t.actions.previewRows,
  mcp: { tool: 'preview_import_rows' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object(into),
  example: { projectId: exampleProject, nodeId: exampleNode, fileId: exampleFile, match: '名稱' },
  async run({ handle, view, services }, input) {
    const basis = view.basis()
    const r = await readInto(view, input, { handle, services }, principalOf(handle.session.actor))
    const plan = mergePlan(view, input.nodeId, r.read.rows, r.match)
    const { rows: _, mapping, ...head } = r.read
    const nameOf = new Map(r.columns.map((c) => [c.id, c.name]))
    return {
      basis,
      file: { id: r.file.fileId, version: r.file.version, name: r.file.name, size: r.file.size },
      preview: head,
      mapping: mapping.map((m) => ({ source: m.source, column: nameOf.get(m.column) ?? '' })),
      added: plan.added,
      updated: plan.updated,
      unchanged: plan.unchanged,
      lost: together(r.lost, plan.lost),
    }
  },
})

export const importRows = defineAction({
  name: 'import.rows',
  summary: t.actions.rows,
  mcp: { tool: 'import_rows' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...into, basis: BasisSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, fileId: exampleFile },
  prepare: (view, input, ctx) => readInto(view, input, ctx, ctx.principal),
  restorePointBefore: (_view, input) => input.match !== null,
  run(tx, input, { read, match, lost }) {
    if (read.mapping.length === 0) fail.invalid([{ path: 'mapping', message: t.issues.noMapping }])
    databaseNode(tx, input.nodeId)
    const plan = mergePlan(tx, input.nodeId, read.rows, match)
    writeRows(tx, input.nodeId, { rows: plan.writes, deletes: [], addOptions: true })
    const { added, updated, unchanged } = plan
    return { nodeId: input.nodeId, added, updated, unchanged, lost: together(lost, plan.lost) }
  },
})

export const importSource = defineAction({
  name: 'import.source',
  summary: t.actions.source,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    view.node(input.nodeId)
    const row = view.get(importsTable, { node_id: input.nodeId })
    if (!row) return { source: null }
    const file = view.get(filesTable, { file_id: row.file_id })
    return {
      source: {
        fileId: FileIdSchema.parse(row.file_id),
        version: row.version,
        name: row.name,
        at: row.at,
        /** Whether the original is still in the library to be opened. */
        kept: file !== null && file.deleted_at === null,
        lost: readLost(row),
      },
    }
  },
})
