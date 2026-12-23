import type { NodeId } from '../core/ids'
import { z } from '../core/schema'
import { defineTable, type RowOf, type RowRule } from '../core/table'
import { text } from '../core/text'
import type { Lost } from './shape'

const LostSchema = z.array(
  z.strictObject({
    what: z.string().max(500),
    count: z.number().int().positive(),
    where: z.array(z.string().max(500)).max(20),
  }),
)
const columns = {
  node_id: z.string(),
  file_id: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  at: z.string(),
  lost: z.string(),
}
type ImportRow = RowOf<typeof columns>

export const readLost = (row: Pick<ImportRow, 'lost'>): readonly Lost[] => LostSchema.parse(JSON.parse(row.lost))

const wellFormed: RowRule<ImportRow> = ({ after }) => {
  if (!after) return null
  try {
    readLost(after)
    return null
  } catch {
    return text.imports.rules.badSource
  }
}

/** Where a node made by an import came from. Rows added to a database later are in the history instead. */
export const importsTable = defineTable({
  name: '_aina_imports',
  key: ['node_id'],
  columns,
  node: (r) => r.node_id as NodeId,
  shown: 'asStored',
  /** It names the file the page was made from, which the page itself does not. */
  throughLink: () => null,
  rules: [wellFormed],
})
