/** The text of a document that something else makes: the document of a database row (actions/kinds.ts). */
import type { DocContent } from '../../actions/kinds'
import { align } from './agent-edit'
import { writeRun } from './document'
import { parsed } from './markdown-worker'
import { checkPictures, sized } from './pictures'
import { docBlocksTable } from './tables'

export const docContent: DocContent = {
  async prepare(view, ctx, markdown) {
    const fresh = await sized(view, ctx, await parsed(ctx.principal, markdown, 'markdown'))
    return (tx, nodeId) => {
      checkPictures(tx, [], fresh)
      writeRun(tx, nodeId, [], { start: 0, end: 0 }, align([], fresh, false))
    }
  },
  writtenSince: (read, nodeId, rev) => read.listSince(docBlocksTable, { node_id: nodeId }, rev).length > 0,
}
