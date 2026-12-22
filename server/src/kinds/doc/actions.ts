/**
 * Docs (decision 15-1). People's editors save changed blocks as JSON; agents read and write Markdown,
 * which the server turns into blocks inside the write transaction. Either way the version check is
 * per block (decision 03): two people editing different paragraphs never reject each other.
 */
import { defineAction, type ReadView, type WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { MAX_BLOCK_JSON, parseBlock } from './blocks'
import { carryIds, dependOn, docNode, loadDoc, type Rendered, rendered, type Stored, writeRun } from './document'
import { documentMarkdown, parseMarkdown, readerMarkdown, type TitleOf } from './markdown'
import { applySave } from './save'
import { docBlocksTable } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const exampleBlock = '3f0c1b8e-5d2a-4c7e-9a41-2b6f0d9c8e17'

const BlockIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, { message: text.doc.issues.blockId })
/** An agent's Markdown for one edit. A whole long chapter fits; a whole book should be split. */
const MarkdownSchema = z.string().max(200_000)
const target = { projectId: ProjectIdSchema, basis: BasisSchema, nodeId: NodeIdSchema }

function parsedOrFail(markdown: string, path: string) {
  const r = parseMarkdown(markdown)
  if (!r.ok) return fail.invalid(r.issues.map((i) => ({ path: `${path}.${i.path}`, message: i.message })))
  return r.blocks
}

function indexOfBlock(doc: readonly Stored[], blockId: string, path: string): number {
  const i = doc.findIndex((s) => s.row.block_id === blockId)
  if (i === -1) fail.invalid([{ path, message: text.doc.issues.noSuchBlock(blockId) }])
  return i
}

/** The title of the node an embed points at, for this reader; null for one it cannot see and one that is not there. */
const titlesIn =
  (view: ReadView): TitleOf =>
  (nodeId) =>
    view.findNode(nodeId as NodeId)?.title ?? null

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

/** Replaces `doc[start..end)` with the blocks parsed from `markdown`, keeping ids per `carryIds`. */
function replaceRegion(tx: WriteTx, nodeId: NodeId, doc: Stored[], start: number, end: number, markdown: string) {
  const old = doc.slice(start, end)
  dependOn(tx, nodeId, old)
  const fresh = markdown.trim() === '' ? [] : parsedOrFail(markdown, 'markdown')
  return writeRun(tx, nodeId, doc, { start, end }, carryIds(old, fresh))
}

export const readDoc = defineAction({
  name: 'doc.read',
  summary: text.doc.actions.read,
  mcp: { tool: 'read_doc' },
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    const node = docNode(view, input.nodeId)
    const doc = loadDoc(view, input.nodeId)
    const { markdown, spans } = markdownOf(view, doc)
    return { nodeId: node.id, title: node.title, basis: view.basis(), markdown, blocks: spans }
  },
})

export const replaceSpan = defineAction({
  name: 'doc.replace_span',
  summary: text.doc.actions.replaceSpan,
  mcp: { tool: 'edit_doc' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, find: z.string().min(1).max(200_000), replace: MarkdownSchema }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    find: '第二天去嵐山。',
    replace: '第二天去奈良。',
  },
  run(tx, input) {
    docNode(tx, input.nodeId)
    const doc = loadDoc(tx, input.nodeId)
    const { markdown, spans } = markdownOf(tx, doc)
    const at = markdown.indexOf(input.find)
    if (at === -1) fail.invalid([{ path: 'find', message: text.doc.issues.findMissing }])
    const count = markdown.split(input.find).length - 1
    if (count > 1) fail.invalid([{ path: 'find', message: text.doc.issues.findAmbiguous(count) }])
    const end = at + input.find.length
    const touched = spans.flatMap((s, i) =>
      (s.end > at && s.start < end) || (s.start === s.end && s.start > at && s.start < end) ? [i] : [],
    )
    const first = touched[0] ?? spans.findIndex((s) => s.start >= at)
    const last = touched.at(-1) ?? first - 1
    const regionStart = spans[first]?.start ?? at
    const regionEnd = spans[last]?.end ?? end
    const before = markdown.slice(regionStart, regionEnd)
    const after = markdown.slice(regionStart, at) + input.replace + markdown.slice(end, regionEnd)
    if (after === before) return report(tx, input.nodeId, { written: [], removed: [] })
    return report(tx, input.nodeId, replaceRegion(tx, input.nodeId, doc, first, last + 1, after))
  },
})

export const insertBlocks = defineAction({
  name: 'doc.insert_blocks',
  summary: text.doc.actions.insert,
  mcp: { tool: 'insert_doc' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, afterBlockId: BlockIdSchema.nullable(), markdown: MarkdownSchema.min(1) }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, afterBlockId: null, markdown: '## 第三天\n' },
  run(tx, input) {
    docNode(tx, input.nodeId)
    const doc = loadDoc(tx, input.nodeId)
    const at = input.afterBlockId === null ? 0 : indexOfBlock(doc, input.afterBlockId, 'afterBlockId') + 1
    const fresh = parsedOrFail(input.markdown, 'markdown')
    return report(
      tx,
      input.nodeId,
      writeRun(
        tx,
        input.nodeId,
        doc,
        { start: at, end: at },
        fresh.map((block) => ({ ...rendered(block), old: null })),
      ),
    )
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
    markdown: '第二天去奈良。',
  },
  run(tx, input) {
    docNode(tx, input.nodeId)
    const doc = loadDoc(tx, input.nodeId)
    const i = indexOfBlock(doc, input.blockId, 'blockId')
    return report(tx, input.nodeId, replaceRegion(tx, input.nodeId, doc, i, i + 1, input.markdown))
  },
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
          content: [{ type: 'text', text: '第一天去伏見稻荷。', styles: {} }],
          children: [],
        }),
      },
    ],
    deletes: [],
  },
  run(tx, input) {
    docNode(tx, input.nodeId)
    const sent = new Map<string, Rendered>()
    for (const [n, p] of input.puts.entries()) {
      if (p.content === undefined && p.after === undefined) {
        fail.invalid([{ path: `puts.${n}`, message: text.doc.issues.putNeedsSomething }])
      }
      if (p.content === undefined) continue
      const r = parseBlock(p.content)
      if (!r.ok) return fail.invalid(r.issues.map((i) => ({ path: `puts.${n}.content.${i.path}`, message: i.message })))
      if (r.block.id !== p.blockId)
        fail.invalid([{ path: `puts.${n}.content.id`, message: text.doc.issues.idMismatch }])
      sent.set(p.blockId, rendered(r.block))
    }
    applySave(tx, input.nodeId, sent, input.puts, input.deletes)
    return { saved: input.puts.length, deleted: input.deletes.length }
  },
})
