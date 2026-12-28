/**
 * Docs (decision 15-1). People's editors save changed blocks as JSON; agents read and write Markdown,
 * which an isolate turns into blocks before the write (markdown-worker.ts). Either way the version check is
 * per block (decision 03): two people editing different paragraphs never reject each other.
 */
import { defineAction, type ReadView, type WriteTx } from '../../actions/define'
import { titleWithPart } from '../../actions/kinds'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { align, editedBlocks, sameText } from './agent-edit'
import { type DocBlock, MAX_BLOCK_JSON, parseBlock } from './blocks'
import { dependOn, docNode, loadDoc, type Rendered, type Stored, writeRun } from './document'
import { MAX_MARKDOWN, MAX_SAVE } from './limits'
import { parsed, rendered } from './markdown-worker'
import { checkPictures, sized } from './pictures'
import { applySave } from './save'
import { documentMarkdown, readerMarkdown, type TitleOf } from './serialize'
import { docBlocksTable } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const exampleBlock = '3f0c1b8e-5d2a-4c7e-9a41-2b6f0d9c8e17'

const BlockIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, { message: text.doc.issues.blockId })
/** An agent's Markdown for one edit. */
const MarkdownSchema = z.string().max(MAX_MARKDOWN)
const target = { projectId: ProjectIdSchema, basis: BasisSchema, nodeId: NodeIdSchema }

function indexOfBlock(doc: readonly Stored[], blockId: string, path: string): number {
  const i = doc.findIndex((s) => s.row.block_id === blockId)
  if (i === -1) fail.invalid([{ path, message: text.doc.issues.noSuchBlock(blockId) }])
  return i
}

/** The title of the node an embed points at, for this reader; null for one it cannot see and one that is not there. */
const titlesIn =
  (view: ReadView): TitleOf =>
  (nodeId, part) =>
    titleWithPart(view, nodeId as NodeId, part)

/** The doc as this reader sees it. */
const markdownOf = (view: ReadView, doc: readonly Stored[]) =>
  documentMarkdown(
    doc.map((s) => ({ block: s.block, md: s.row.md })),
    titlesIn(view),
  )

/** What an agent's write reports back, so it can check what changed (spec §12). */
function report(view: ReadView, nodeId: NodeId, r: { written: readonly Stored[]; removed: string[] }) {
  const titleOf = titlesIn(view)
  return {
    nodeId,
    changed: r.written.length > 0 || r.removed.length > 0,
    written: r.written.map(({ block, row }) => ({
      id: row.block_id,
      markdown: readerMarkdown(block, row.md, titleOf),
    })),
    removed: r.removed,
  }
}

/** An edit worked out before the write: the blocks it rewrites and what goes in their place. Null changes nothing. */
type Edit = { readonly ids: readonly string[]; readonly fresh: readonly Rendered[] } | null

/**
 * Puts the prepared blocks where the ones they rewrite are now. Everything rewritten is depended on, so
 * a block changed, deleted or slipped in between since the caller's basis, or since the edit was worked
 * out, turns the write into a conflict.
 */
function applyEdit(tx: WriteTx, nodeId: NodeId, edit: Edit) {
  docNode(tx, nodeId)
  if (!edit) return report(tx, nodeId, { written: [], removed: [] })
  const doc = loadDoc(tx, nodeId)
  const wanted = new Set(edit.ids)
  const at = doc.flatMap((s, i) => (wanted.delete(s.row.block_id) ? [i] : []))
  const [start, end] = [at[0] ?? doc.length, (at.at(-1) ?? doc.length - 1) + 1]
  const old = doc.slice(start, end)
  checkPictures(tx, doc, edit.fresh)
  dependOn(tx, nodeId, old)
  for (const block_id of wanted) tx.depend(docBlocksTable, { node_id: nodeId, block_id })
  const follows = doc[start - 1]?.block.type === 'numberedListItem'
  return report(tx, nodeId, writeRun(tx, nodeId, doc, { start, end }, align(old, edit.fresh, follows)))
}

export const readDoc = defineAction({
  name: 'doc.read',
  summary: text.doc.actions.read,
  mcp: { tool: 'read_doc' },
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    const node = docNode(view, input.nodeId)
    const doc = loadDoc(view, input.nodeId)
    const { markdown, spans } = markdownOf(view, doc)
    const at = view.rowDoc(input.nodeId)
    const database = at && view.findNode(at.databaseId)
    return {
      ...{ nodeId: node.id, title: node.title, basis: view.basis(), markdown, blocks: spans },
      // Whose document this is, for one that a database row has.
      ...(at && database ? { row: { ...at, databaseTitle: database.title } } : {}),
    }
  },
})

export const replaceSpan = defineAction({
  name: 'doc.replace_span',
  summary: text.doc.actions.replaceSpan,
  mcp: { tool: 'edit_doc' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, find: z.string().min(1).max(MAX_MARKDOWN), replace: MarkdownSchema }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    find: text.examples.paragraphBefore,
    replace: text.examples.paragraph,
  },
  async prepare(view, input, ctx): Promise<Edit> {
    docNode(view, input.nodeId)
    const { markdown, spans } = markdownOf(view, loadDoc(view, input.nodeId))
    const at = markdown.indexOf(input.find)
    if (at === -1) fail.invalid([{ path: 'find', message: text.doc.issues.findMissing }])
    const count = markdown.split(input.find).length - 1
    if (count > 1) fail.invalid([{ path: 'find', message: text.doc.issues.findAmbiguous(count) }])
    const edit = editedBlocks(markdown, spans, at, input.find.length, input.replace)
    if (sameText(edit.after, edit.before)) return null
    const ids = spans.slice(edit.first, edit.last + 1).map((s) => s.id)
    return { ids, fresh: await sized(view, ctx, await parsed(ctx.principal, edit.after, 'replace')) }
  },
  run: (tx, input, edit) => applyEdit(tx, input.nodeId, edit),
})

export const insertBlocks = defineAction({
  name: 'doc.insert_blocks',
  summary: text.doc.actions.insert,
  mcp: { tool: 'insert_doc' },
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, afterBlockId: BlockIdSchema.nullable(), markdown: MarkdownSchema.min(1) }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    afterBlockId: null,
    markdown: text.examples.heading,
  },
  async prepare(view, input, ctx) {
    docNode(view, input.nodeId)
    if (input.afterBlockId !== null) indexOfBlock(loadDoc(view, input.nodeId), input.afterBlockId, 'afterBlockId')
    return sized(view, ctx, await parsed(ctx.principal, input.markdown, 'markdown'))
  },
  run(tx, input, fresh) {
    docNode(tx, input.nodeId)
    const doc = loadDoc(tx, input.nodeId)
    const at = input.afterBlockId === null ? 0 : indexOfBlock(doc, input.afterBlockId, 'afterBlockId') + 1
    const follows = doc[at - 1]?.block.type === 'numberedListItem'
    checkPictures(tx, doc, fresh)
    const items = align([], fresh, follows)
    return report(tx, input.nodeId, writeRun(tx, input.nodeId, doc, { start: at, end: at }, items))
  },
})

export const replaceBlock = defineAction({
  name: 'doc.replace_block',
  summary: text.doc.actions.replaceBlock,
  mcp: { tool: 'replace_doc_block' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, blockId: BlockIdSchema, markdown: MarkdownSchema }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    blockId: exampleBlock,
    markdown: text.examples.paragraph,
  },
  async prepare(view, input, ctx): Promise<Edit> {
    docNode(view, input.nodeId)
    const doc = loadDoc(view, input.nodeId)
    const i = indexOfBlock(doc, input.blockId, 'blockId')
    const { markdown, spans } = markdownOf(view, doc)
    if (sameText(markdown.slice(spans[i]?.start, spans[i]?.end), input.markdown)) return null
    return {
      ids: [input.blockId],
      fresh: await sized(view, ctx, await parsed(ctx.principal, input.markdown, 'markdown')),
    }
  },
  run: (tx, input, edit) => applyEdit(tx, input.nodeId, edit),
})

export const deleteBlocks = defineAction({
  name: 'doc.delete_blocks',
  summary: text.doc.actions.deleteBlocks,
  mcp: { tool: 'delete_doc_blocks' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, blockIds: z.array(BlockIdSchema).min(1).max(1000) }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, blockIds: [exampleBlock] },
  run(tx, input) {
    docNode(tx, input.nodeId)
    const there = new Set(loadDoc(tx, input.nodeId).map((s) => s.row.block_id))
    const wanted = [...new Set(input.blockIds)]
    const removed = wanted.filter((id) => there.has(id))
    const missing = wanted.filter((id) => !there.has(id))
    for (const id of removed) tx.del(docBlocksTable, { node_id: input.nodeId, block_id: id })
    return { ...report(tx, input.nodeId, { written: [], removed }), missing }
  },
})

/**
 * The editor's view of a doc: every block's id and version in order, and the content of those that
 * changed after `since`. With `since` equal to the project clock nothing changed and nothing is sent.
 * A version the caller holds that differs and comes without content (a rewind puts back old versions)
 * means: ask again without `since`.
 */
export const docBlocks = defineAction({
  name: 'doc.blocks',
  summary: text.doc.actions.blocks,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    projectId: ProjectIdSchema,
    nodeId: NodeIdSchema,
    since: z.number().int().nonnegative().optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    docNode(view, input.nodeId)
    const basis = view.basis()
    if (input.since === basis) return { basis, unchanged: true as const }
    const doc = loadDoc(view, input.nodeId)
    const since = input.since ?? -1
    return {
      basis,
      unchanged: false as const,
      ids: doc.map((s) => s.row.block_id),
      revs: doc.map((s) => s.row._rev),
      blocks: doc.filter((s) => s.row._rev > since).map((s) => ({ id: s.row.block_id, content: s.row.content })),
    }
  },
})

const PutSchema = z.strictObject({
  blockId: BlockIdSchema,
  /** The block's JSON. Left out when only its place changes. */
  content: z.string().max(MAX_BLOCK_JSON).optional(),
  /** The block it now follows, null for first. Left out when its place does not change. */
  after: BlockIdSchema.nullable().optional(),
})

export const putBlocks = defineAction({
  name: 'doc.put_blocks',
  summary: text.doc.actions.putBlocks,
  mcp: null,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    puts: z.array(PutSchema).max(2000),
    deletes: z.array(BlockIdSchema).max(5000),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    puts: [
      {
        blockId: exampleBlock,
        after: null,
        content: JSON.stringify({
          id: exampleBlock,
          type: 'paragraph',
          props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
          content: [],
          children: [],
        }),
      },
    ],
    deletes: [],
  },
  async prepare(view, input, { principal }) {
    docNode(view, input.nodeId)
    const chars = input.puts.reduce((n, p) => n + (p.content?.length ?? 0), 0)
    if (chars > MAX_SAVE) fail.invalid([{ path: 'puts', message: text.doc.issues.saveTooBig(MAX_SAVE) }])
    const blocks: DocBlock[] = []
    for (const [n, p] of input.puts.entries()) {
      if (p.content === undefined && p.after === undefined) {
        fail.invalid([{ path: `puts.${n}`, message: text.doc.issues.putNeedsSomething }])
      }
      if (p.content === undefined) continue
      const r = parseBlock(p.content)
      if (!r.ok) return fail.invalid(r.issues.map((i) => ({ path: `puts.${n}.content.${i.path}`, message: i.message })))
      if (r.block.id !== p.blockId)
        fail.invalid([{ path: `puts.${n}.content.id`, message: text.doc.issues.idMismatch }])
      blocks.push(r.block)
    }
    const sent = await rendered(principal, blocks, chars, 'puts')
    return new Map(sent.map((r) => [r.block.id, r]))
  },
  run(tx, input, sent) {
    docNode(tx, input.nodeId)
    checkPictures(tx, loadDoc(tx, input.nodeId), sent.values(), text.doc.issues.notAPictureToPerson)
    applySave(tx, input.nodeId, sent, input.puts, input.deletes)
    return { saved: input.puts.length, deleted: input.deletes.length }
  },
})
