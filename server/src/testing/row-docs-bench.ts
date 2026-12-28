/**
 * What reading a project costs when the rows of a database have documents (decision 81), against the same
 * project where they have none. Run: bun src/testing/row-docs-bench.ts
 */
import { writeMetaFor } from '../actions/services'
import { commit } from '../changes/committer'
import { type NodeId, newId } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { firstTableId } from '../kinds/database/ids'
import { dbRowsTable, rowDocsTable } from '../kinds/database/tables'
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const DOCS = Number(process.env.DOCS ?? 5000)
const RUNS = Number(process.env.RUNS ?? 21)

async function measure(withDocs: boolean) {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const make = async (kind: string, title: string) =>
    (
      await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
        ...{ projectId, basis: await basis(), parentId: null, kind, title },
      })
    ).id
  const nodeId = await make('database', '書單')
  const page = await make('doc', '隨手記')
  const opened = w.aina.gate.open(ann.session, projectId, { mode: 'write', role: 'use' })
  if (!opened.ok) throw new Error(opened.error.code)
  commit(opened.value, writeMetaFor(w.aina.aina, ann.session, 'test.seed', {}), 'unchecked', (tx) => {
    for (let i = 0; i < DOCS; i++) {
      const rowId = `row_${String(i).padStart(26, '0')}`
      const cells = JSON.stringify({ col_name: `第 ${i} 本書` })
      tx.put(dbRowsTable, { node_id: nodeId, table_id: firstTableId(nodeId), row_id: rowId, pos: rowId, cells })
      if (!withDocs) continue
      const id = newId.node()
      tx.put(nodesTable, {
        ...{ id, parent_id: nodeId, kind: 'doc', title: `第 ${i} 本書`, icon: null, pos: rowId },
        ...{ agent_hidden: 0 as const, deleted_at: null },
      })
      tx.put(rowDocsTable, { node_id: nodeId, row_id: rowId, doc_id: id })
    }
  })

  const time = async (action: string, input: object) => {
    const taken: number[] = []
    let bytes = 0
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now()
      const value = await w.ok(ann.session, action, input)
      taken.push(performance.now() - started)
      if (action === 'search.query' && (value as { hits: unknown[] }).hits.length === 0)
        throw new Error('found nothing')
      bytes = JSON.stringify(value).length
    }
    return { ms: taken.sort((a, b) => a - b)[Math.floor(RUNS / 2)] ?? 0, kb: bytes / 1024 }
  }
  const out = {
    'doc.read of a page (the tree is loaded)': await time('doc.read', { projectId, nodeId: page }),
    'projects.get for an agent': await time('projects.get', { projectId }),
    'projects.get for the web': await time('projects.get', { projectId, rowDocs: true }),
    'database.rows, first load': await time('database.rows', { projectId, nodeId }),
    'database.query, 100 rows': await time('database.query', { projectId, nodeId }),
    'projects.versions (the poll)': await time('projects.versions', { trees: [projectId] }),
    'search.query': await time('search.query', { query: '4321' }),
  }
  w.close()
  return out
}

const without = await measure(false)
const withDocs = await measure(true)
console.log(`${DOCS} rows, median of ${RUNS} runs`)
for (const name of Object.keys(without) as (keyof typeof without)[]) {
  const [a, b] = [without[name], withDocs[name]]
  console.log(`${name}: ${a.ms.toFixed(1)} -> ${b.ms.toFixed(1)} ms, ${a.kb.toFixed(1)} -> ${b.kb.toFixed(1)} KB`)
}
cleanupTempDirs()
