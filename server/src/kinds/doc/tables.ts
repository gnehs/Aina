import type { NodeId } from '../../core/ids'
import { z } from '../../core/schema'
import { defineTable, type RowRule } from '../../core/table'
import { text } from '../../core/text'
import { parseBlock, plainTextOf } from './blocks'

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

export const docBlocksTable = defineTable({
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
  search: (r) => {
    const parsed = parseBlock(r.content)
    return parsed.ok ? plainTextOf(parsed.block) : null
  },
  rules: [validBlock],
})
