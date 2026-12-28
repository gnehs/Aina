/** The document of a row (decision 81): making one, and renaming it, which is writing the row's first column. */
import { defineAction, type ReadView, type WriteTx } from '../../actions/define'
import { docContent, type NodeInit, type RowDoc } from '../../actions/kinds'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { addNode } from '../../tree/actions'
import { databaseNode, findTable, loadColumns, tableIn } from './load'
import { cellText, titleHolds } from './model'
import { writeRows } from './rows'
import { cellsOf, dbRowsTable, rowDocsTable, rowDocTitle } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const RowIdSchema = z.string().regex(/^row_[0-9A-Za-z]{1,40}$/, { message: text.database.issues.rowId })

/** The row and its table, both there for this caller. */
function rowOf(view: ReadView, nodeId: NodeId, rowId: string) {
  databaseNode(view, nodeId)
  const row = view.get(dbRowsTable, { node_id: nodeId, row_id: rowId })
  const table = row && findTable(view, row.table_id)
  return row && table ? { row, table } : fail.notFound()
}

/** The one it has, unless that is in the trash or no longer under the database, where another takes its place. */
function refuseSecond(view: ReadView, nodeId: NodeId, rowId: string) {
  const had = view.get(rowDocsTable, { node_id: nodeId, row_id: rowId })
  if (!had) return
  // Its id is blank for a reader who may not see it, and then there is nothing to say of it.
  const node = had.doc_id ? view.storedNode(had.doc_id as NodeId) : null
  if (node && (node.deleted_at || node.parent_id !== nodeId)) return
  fail.notAllowed(node ? text.database.rules.rowDocIs(node.id) : text.database.rules.rowHasDoc)
}

export const addRowDoc = defineAction({
  name: 'database.add_doc',
  summary: text.database.actions.addDoc,
  mcp: { tool: 'add_row_doc' },
  app: true,
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    projectId: ProjectIdSchema,
    basis: BasisSchema,
    nodeId: NodeIdSchema,
    rowId: RowIdSchema,
    /** As much as one edit of a document takes. */
    markdown: z.string().max(200_000).optional(),
  }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, rowId: 'row_01JEXAMPLE0000000000000000' },
  async prepare(view, input, ctx) {
    rowOf(view, input.nodeId, input.rowId)
    refuseSecond(view, input.nodeId, input.rowId)
    return input.markdown ? docContent().prepare(view, ctx, input.markdown) : null
  },
  run(tx, input, write: NodeInit | null) {
    const { row, table } = rowOf(tx, input.nodeId, input.rowId)
    refuseSecond(tx, input.nodeId, input.rowId)
    const [first] = loadColumns(tx, table)
    const title = rowDocTitle(first, cellsOf(row))
    const { id } = addNode(tx, { parentId: input.nodeId, kind: 'doc', title })
    tx.put(rowDocsTable, { node_id: input.nodeId, row_id: input.rowId, doc_id: id })
    write?.(tx, id)
    return { docId: id }
  },
})

export function renameRowDoc(tx: WriteTx, { databaseId, tableId, rowId }: RowDoc, title: string): void {
  const table = tableIn(tx, databaseId, tableId)
  const [first] = loadColumns(tx, table)
  const column =
    first?.type === 'text' || first?.type === 'url'
      ? first
      : fail.notAllowed(text.database.rules.rowDocTitle(first?.name ?? ''))
  const row = tx.get(dbRowsTable, { node_id: databaseId, row_id: rowId })
  const said = row ? cellText(cellsOf(row)[column.id], column) : ''
  if (!titleHolds(said)) fail.notAllowed(text.database.rules.rowDocLongTitle(column.name))
  const rows = [{ rowId, cells: { [column.id]: title } }]
  const { log } = writeRows(tx, table, { rows, deletes: [], addOptions: false })
  log.write(tx)
}
