/** Files of the library as sheets, databases and docs. The file itself always stays where it is. */
import { defineAction, type PrepareContext, type ReadView, type WriteTx } from '../actions/define'
import type { FileVersion } from '../actions/files'
import { principalOf } from '../core/actor'
import { fail } from '../core/errors'
import { cleanName } from '../core/filename'
import { type FileId, idPrefix, type NodeId, newId, type UserId } from '../core/ids'
import { imageSizeOf } from '../core/image-size'
import { say } from '../core/saying'
import { BasisSchema, FileIdSchema, NodeIdSchema, ProjectIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'
import { writeAll } from '../kinds/database/describe'
import {
  databaseNode,
  freeTableName,
  loadColumns,
  loadTables,
  type NewTable,
  newTable,
  startDatabase,
  startTable,
  tableIn,
} from '../kinds/database/load'
import { type Column, limits as databaseLimits, plainTypes, searchText } from '../kinds/database/model'
import { columnOrFail, writeRows } from '../kinds/database/rows'
import { fileUrl, imageMarkdown } from '../kinds/doc/blocks'
import { type Rendered, writeRun } from '../kinds/doc/document'
import { adopted } from '../kinds/doc/markdown-worker'
import { addVersion } from '../kinds/files/actions'
import { liveFile, liveIn } from '../kinds/files/library'
import { filesTable } from '../kinds/files/tables'
import { putSheet, type TabModel } from '../kinds/sheet/snapshot'
import { addNode } from '../tree/actions'
import type { Mapping } from './mapping'
import { mergePlan } from './merge'
import { answered, child, choices, given, type Opened, openFile, together } from './read'
import {
  encodings,
  type Source as FileSource,
  type ImportKind,
  importKinds,
  type Lost,
  type TableHead,
  type TableOptions,
  type WantedTable,
} from './shape'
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
        type: z.enum(plainTypes),
      }),
    )
    .min(1)
    .max(databaseLimits.columns)
    .optional(),
})
const file = { projectId: ProjectIdSchema, fileId: FileIdSchema, encoding: z.enum(encodings).optional() }
/** `into`, not `as`: that names the persona that writes (docs/decisions/44). */
const what = { ...file, into: z.enum(importKinds).optional() }
/** Each becomes a table of its own, called `name` or what the tab is called. */
const Tables = z
  .array(TableSchema.extend({ name: z.string().trim().min(1).max(databaseLimits.name).optional() }))
  .min(1)
  .max(databaseLimits.tables)
  .optional()

/** `options`: the input that only means something for a database, when it was given. */
function kindFor({ source }: Opened, as: ImportKind | undefined, options: 'table' | 'tables' | null): ImportKind {
  const possible = choices[source.format]
  const kind = as ?? possible[0] ?? fail.notFound()
  if (!possible.includes(kind)) fail.invalid([{ path: 'into', message: t.issues.cannot(t.issues.kinds[kind]) }])
  if (options && kind !== 'database') {
    fail.invalid([{ path: options, message: t.issues.optionsOnlyInTables(options) }])
  }
  return kind
}

/** What a spreadsheet program calls a tab nobody named. */
const unnamedTab = /^(?:sheet|工作表|シート)\s*\d*$/i

/** Tables of the file as they are to be made. `title` names the one of a file that has no name for it. */
async function readTables(
  source: FileSource,
  owner: UserId,
  wanted: readonly WantedTable[] | undefined,
  title: string,
): Promise<{ readonly tables: readonly NewTable[]; readonly lost: readonly Lost[] }> {
  const { value, lost } = answered(await child.run('tables', owner, { source, wanted: wanted ?? null }, given(source)))
  const taken: { name: string }[] = []
  let chars = 0
  const tables = value.map((read, n): NewTable => {
    const given = read.name ?? read.tab.trim()
    const only = value.length === 1 && read.name === null && (given === '' || unnamedTab.test(given))
    const name = freeTableName(taken, only ? title : given || text.database.defaults.table(n + 1))
    taken.push({ name })
    chars += read.rows.reduce((n, cells) => n + searchText(cells).length, 0)
    const columns = read.built.map((b, i): Column => {
      const { name = '', type = 'text' } = read.columns[i] ?? {}
      return { ...b, name, type }
    })
    return { name, columns, rows: read.rows }
  })
  if (chars > databaseLimits.write) fail.notAllowed(t.unreadable.tooMuchText)
  return { tables, lost }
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
  look: 'look',
  link: 'docLink',
  image: 'docImage',
  media: 'media',
  mergedCells: 'mergedCells',
  block: 'block',
} as const satisfies Record<string, keyof typeof t.lost>

async function readSheet(source: Opened['source'], owner: UserId) {
  const book = answered(await child.run('book', owner, source, given(source)))
  const tabs = modelsOf(book.value)
  const { fresh, lost } = await calculated(tabs, owner)
  return { tabs, fresh, lost: together(book.lost, lost) }
}

/** `address` gives each picture the address its block shows it at. */
async function readDoc(source: Opened['source'], owner: UserId, address: (index: number) => string) {
  const doc = answered(await child.run('document', owner, source, given(source)))
  const { body, pictures, encoding } = doc.value
  const images = Object.fromEntries(pictures.map((_, i) => [`aina-picture:${i}`, address(i)]))
  const format = source.format === 'markdown' || source.format === 'text' ? source.format : 'html'
  const { blocks, unfit } = await adopted(owner, { body, format, images })
  if (blocks.length === 0) fail.notAllowed(t.unreadable.empty)
  const lost = Object.entries(unfitText).flatMap(([k, word]): Lost[] => {
    const count = unfit[k as keyof typeof unfitText]
    return count ? [{ what: t.lost[word], count, where: [] }] : []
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
  /** `table`: which tab to look at, and how to read it. */
  input: z.object({ ...what, table: TableSchema.optional() }),
  example: { projectId: exampleProject, fileId: exampleFile, into: 'database', table: { headerRow: 1 } },
  async run({ handle, view, services }, input) {
    const opened = openFile({ handle, services }, input.fileId, input.encoding)
    const kind = kindFor(opened, input.into, input.table ? 'table' : null)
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
        const r = answered(
          await child.run('peek', owner, { source: opened.source, options: input.table ?? {} }, given(opened.source)),
        )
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
  | { readonly kind: 'database'; readonly tables: readonly NewTable[] }
  | { readonly kind: 'doc'; readonly blocks: readonly Rendered[]; readonly pictures: readonly Picture[] }
type Prepared = { readonly file: FileVersion; readonly content: Content; readonly lost: readonly Lost[] }

type Asked = {
  readonly into?: ImportKind | undefined
  readonly tables?: readonly WantedTable[] | undefined
  readonly title?: string | undefined
}

async function prepareContent(opened: Opened, input: Asked, ctx: PrepareContext): Promise<Omit<Prepared, 'file'>> {
  const { source } = opened
  const kind = kindFor(opened, input.into, input.tables ? 'tables' : null)
  switch (kind) {
    case 'sheet': {
      const { tabs, fresh, lost } = await readSheet(source, ctx.principal)
      return { content: { kind, tabs, fresh }, lost }
    }
    case 'database': {
      const title = input.title ?? titleOf(opened.file)
      const { tables, lost } = await readTables(source, ctx.principal, input.tables, title)
      return { content: { kind, tables }, lost }
    }
    case 'doc': {
      const ids: FileId[] = []
      const { blocks, pictures, lost } = await readDoc(source, ctx.principal, (i) => {
        const id = newId.file()
        ids[i] = id
        return fileUrl(id, 1)
      })
      const created_by = JSON.stringify(ctx.by)
      const sizes = new Map<string, { naturalWidth: number; naturalHeight: number }>()
      const kept = pictures.map((p, i): Picture => {
        const bytes = Buffer.from(p.base64, 'base64')
        const stored = ctx.services.files.keep(ctx.handle, bytes)
        const fileId = ids[i] ?? newId.file()
        const found = imageSizeOf(bytes)
        if (found?.width && found.height) {
          sizes.set(fileUrl(fileId, 1), { naturalWidth: found.width, naturalHeight: found.height })
        }
        return { fileId, name: p.name, ...stored, created_by }
      })
      return { content: { kind, blocks: blocks.map((b) => withSize(b, sizes)), pictures: kept }, lost }
    }
  }
}

/** A picture block with its picture's size, so the page keeps the room before it loads. */
function withSize(
  item: Rendered,
  sizes: ReadonlyMap<string, { naturalWidth: number; naturalHeight: number }>,
): Rendered {
  const { block } = item
  const size = block.type === 'image' ? sizes.get(block.props.url) : undefined
  if (block.type !== 'image' || !size) return item
  const props = { ...block.props, ...size }
  return { block: { ...block, props }, md: imageMarkdown(props) }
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
      startDatabase(tx, nodeId, content.tables)
      return content.tables.reduce((n, t) => n + (t.rows?.length ?? 0), 0)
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
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...what,
    tables: Tables,
    basis: BasisSchema,
    parentId: NodeIdSchema.nullable(),
    afterId: NodeIdSchema.nullable().optional(),
    title: TitleSchema.optional(),
  }),
  example: { projectId: exampleProject, basis: 0, fileId: exampleFile, parentId: null, into: 'database' },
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

export const importTables = defineAction({
  name: 'import.tables',
  summary: t.actions.tables,
  mcp: { tool: 'import_tables' },
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...file, basis: BasisSchema, nodeId: NodeIdSchema, tables: Tables }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, fileId: exampleFile },
  async prepare(view, input, ctx) {
    databaseNode(view, input.nodeId)
    const opened = openFile(ctx, input.fileId, input.encoding)
    kindFor(opened, 'database', null)
    const { name } = opened.file
    return { name, ...(await readTables(opened.source, ctx.principal, input.tables, titleOf(opened.file))) }
  },
  run(tx, { nodeId, tables: asked }, { name: file, tables, lost }) {
    databaseNode(tx, nodeId)
    const made = tables.map(({ name, columns, rows = [] }, i) => {
      // A name someone chose is taken or refused; one that came with the file gives way.
      const free = asked?.[i]?.name === undefined ? freeTableName(loadTables(tx, nodeId), name) : name
      const table = newTable(tx, nodeId, free, { path: `tables.${i}` })
      startTable(tx, table, columns, rows)
      return { table: table.name, tableId: table.id, rows: rows.length }
    })
    const said = made.map((m) => say('database', 'importTable', file, m.table, m.rows))
    writeAll(tx, said, [])
    return { nodeId, tables: made, lost }
  },
})

const into = {
  ...file,
  nodeId: NodeIdSchema,
  /** The table the rows go into; `table` is about the one in the file. */
  intoTable: z.string().trim().min(1).max(databaseLimits.name).optional(),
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
  readonly intoTable?: string | undefined
  readonly fileId: FileId
  readonly encoding?: Parameters<typeof openFile>[2]
  readonly table?: TableOptions | undefined
  readonly mapping?: Mapping | undefined
  readonly match: string | null
}

const plainColumn = ({ id, name, type, options }: Column): Column => ({ id, name, type, options })

async function readInto(view: ReadView, input: IntoInput, ctx: Parameters<typeof openFile>[0], owner: UserId) {
  const into = tableIn(view, input.nodeId, input.intoTable, 'intoTable')
  const opened = openFile(ctx, input.fileId, input.encoding)
  if (!choices[opened.source.format].includes('database')) {
    fail.notAllowed(t.issues.cannot(t.issues.kinds.database))
  }
  const columns = loadColumns(view, into).map(plainColumn)
  const mapping =
    input.mapping?.map((m, i) => ({
      source: m.source,
      column: columnOrFail(view, input.nodeId, columns, m.column, `mapping.${i}.column`).id,
    })) ?? null
  const options = input.table ?? {}
  const { value, lost } = answered(
    await child.run('rows', owner, { source: opened.source, options, columns, mapping }, given(opened.source)),
  )
  const match = input.match === null ? null : columnOrFail(view, input.nodeId, columns, input.match, 'match')
  if (match?.type === 'bool') fail.invalid([{ path: 'match', message: t.issues.matchBool }])
  if (match && value.mapping.length > 0 && !value.mapping.some((m) => m.column === match.id)) {
    fail.invalid([{ path: 'match', message: t.issues.matchNotMapped(match.name) }])
  }
  return { into, file: opened.file, read: value, match: match?.id ?? null, columns, lost }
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
  example: {
    projectId: exampleProject,
    nodeId: exampleNode,
    fileId: exampleFile,
    match: text.examples.columns.name,
  },
  async run({ handle, view, services }, input) {
    const basis = view.basis()
    const r = await readInto(view, input, { handle, services }, principalOf(handle.session.actor))
    const plan = mergePlan(view, r.into, r.read.rows, r.match)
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
  run(tx, input, { into, read, match, lost }) {
    if (read.mapping.length === 0) fail.invalid([{ path: 'mapping', message: t.issues.noMapping }])
    // The one that was read: by its name it could be another by now. `readInto` said it relies on the name.
    const table = tableIn(tx, input.nodeId, into.id, 'intoTable')
    const plan = mergePlan(tx, table, read.rows, match)
    writeRows(tx, table, { rows: plan.writes, deletes: [], addOptions: true }).log.write(tx)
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
