import type { NodeId } from '../../core/ids'
import { z } from '../../core/schema'
import { defineTable, type RowRule, type RuleReader, type TableDef } from '../../core/table'
import { text } from '../../core/text'
import { parseBlock, parseFileUrl, plainTextOf } from './blocks'
import { withoutUnseen } from './unseen'

export type BlockRow = { node_id: string; block_id: string; pos: string; content: string; md: string }

/**
 * A row holds one valid block under its own id. Checked by the committer on every write, undo
 * included, so no path stores JSON the editor or the Markdown serializer cannot read back.
 */
const validBlock: RowRule<BlockRow> = ({ after }) => {
  if (!after) return null
  const r = parseBlock(after.content)
  if (!r.ok) return text.doc.rules.invalidBlock
  return r.block.id === after.block_id ? null : text.doc.rules.invalidBlock
}

/** Every id in each doc a write touched, with the rows it is in. One write's reader is one object. */
const idsOfWrite = new WeakMap<RuleReader, Map<string, Map<string, string[]>>>()

const idsIn = (content: string): string[] => {
  const ids: string[] = []
  const walk = (b: { id: string; children?: { id: string }[] }) => {
    ids.push(b.id)
    for (const c of b.children ?? []) walk(c)
  }
  walk(JSON.parse(content))
  return ids
}

function idsInDoc(read: RuleReader, nodeId: string): Map<string, string[]> {
  const docs = idsOfWrite.get(read) ?? new Map<string, Map<string, string[]>>()
  idsOfWrite.set(read, docs)
  const known = docs.get(nodeId)
  if (known) return known
  const rowsOf = new Map<string, string[]>()
  for (const row of read.list(docBlocksTable, { node_id: nodeId }))
    for (const id of idsIn(row.content)) rowsOf.set(id, [...(rowsOf.get(id) ?? []), row.block_id])
  docs.set(nodeId, rowsOf)
  return rowsOf
}

/**
 * An id names one block in the whole doc, blocks inside list items included. The editor finds blocks
 * by id, so two with the same one would be edited, moved and deleted as if they were one. The table's
 * key only keeps the ids of top-level blocks apart.
 */
const uniqueIds: RowRule<BlockRow> = ({ after }, read) => {
  if (!after) return null
  const rowsOf = idsInDoc(read, after.node_id)
  return idsIn(after.content).every((id) => rowsOf.get(id)?.length === 1) ? null : text.doc.rules.duplicateId
}

export const docBlocksTable: TableDef<BlockRow> = defineTable({
  name: '_aina_doc_blocks',
  key: ['node_id', 'block_id'],
  columns: {
    node_id: z.string(),
    block_id: z.string(),
    pos: z.string(),
    content: z.string(),
    md: z.string(),
  },
  node: (r) => r.node_id as NodeId,
  shown: (r, to) => withoutUnseen(r, (id) => to.findNode(id as NodeId) !== null),
  search: (r) => {
    const parsed = parseBlock(r.content)
    return parsed.ok ? plainTextOf(parsed.block) : null
  },
  files: {
    in: 'content',
    of: (r) => {
      const parsed = parseBlock(r.content)
      const file = parsed.ok && parsed.block.type === 'image' ? parseFileUrl(parsed.block.props.url) : null
      return file ? [{ id: file.fileId, version: file.version }] : []
    },
  },
  rules: [validBlock, uniqueIds],
})
