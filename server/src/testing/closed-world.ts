/** What every feature that needs a child answers, as JSON. For a machine without locks (no-locks.ts). */
import { build } from '../apps/build'
import { isolates } from '../isolate/pool'
import { filesClient } from './files'
import { createWorld } from './world'

const w = createWorld()
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const files = filesClient(w, ann, projectId)
const basis = async () => ({ basis: (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis })
const said = async (action: string, input: object) => {
  const r = await w.invoke(ann.session, action, { projectId, ...input })
  if (!r.ok) return r.error.code === 'invalid' ? r.error.issues[0]?.message : r.error.message
  return (r.value as { calculation?: { message: string } }).calculation?.message ?? 'ok'
}
const node = async (kind: string) => {
  const input = { projectId, ...(await basis()), parentId: null, kind, title: kind }
  return (await w.ok<{ id: string }>(ann.session, 'tree.create_node', input)).id
}
const [sheet, database, doc] = [await node('sheet'), await node('database'), await node('doc')]
const file = await files.upload('a.csv', 'a,b\n1,2\n')
const source = { path: 'apps/a/src/main.tsx', encoding: 'utf8' as const, content: 'export {}' }

const built = await build(ann.id, { root: 'apps/a', files: [source] })
const answers = {
  import: await said('import.run', { ...(await basis()), fileId: file.id, parentId: null }),
  export: await said('export.run', { nodeId: database, format: 'csv' }),
  sheet: await said('sheet.edit_range', {
    ...(await basis()),
    nodeId: sheet,
    range: 'A1',
    values: [['=1+1']],
  }),
  sql: await said('database.sql', { sql: 'SELECT 1' }),
  doc: await said('doc.insert_blocks', { ...(await basis()), nodeId: doc, afterBlockId: null, markdown: '**a**' }),
  build: built.ok ? 'ok' : built.issues[0]?.message,
  // Nothing of this needs a child.
  tree: await said('tree.create_node', { ...(await basis()), parentId: null, kind: 'doc', title: 'x' }),
}
console.log(JSON.stringify({ answers, left: isolates.processes().length }))
w.close()
process.exit(0)
