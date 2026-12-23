/** What every feature that needs a child answers, as JSON. For a machine without locks (no-locks.ts). */
import { readdirSync } from 'node:fs'
import { writePng } from '../account/avatar/png'
import { isolates } from '../isolate/pool'
import { checkout, createNode, overview, serveWorld } from './apps'
import { filesClient } from './files'
import { fakeNpm } from './npm'
import { createWorld } from './world'

const w = createWorld()
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const files = filesClient(w, ann, projectId)
const basis = async () => ({ basis: (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis })
const said = (action: string, input: object) => saidOf(action, { projectId, ...input })
const saidOf = async (action: string, input: object) => {
  const r = await w.invoke(ann.session, action, input)
  if (!r.ok) return r.error.code === 'invalid' ? r.error.issues[0]?.message : r.error.message
  return (r.value as { calculation?: { message: string } }).calculation?.message ?? 'ok'
}
const node = async (kind: string) => {
  const input = { projectId, ...(await basis()), parentId: null, kind, title: kind }
  return (await w.ok<{ id: string }>(ann.session, 'tree.create_node', input)).id
}
const [sheet, database, doc] = [await node('sheet'), await node('database'), await node('doc')]
const onePixel = writePng(1, new Uint8Array([200, 80, 40, 255])).toString('base64')
const file = await files.upload('a.csv', 'a,b\n1,2\n')

/** An app that uses a package, pushed as an agent pushes it, to an Aina that has an npm to ask. */
const npm = fakeNpm()
npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = 1' })
const served = serveWorld({ npm: npm.url })
const ben = served.world.user('小賓')
const place = await served.world.createProject(ben)
const app = await createNode(served.world, ben.session, place, 'app', '行程')
const agent = served.world.agent(ben, '小幫手')
const repo = await checkout(served, place, served.world.agentToken(agent))
const { folder } = await overview(served.world, served.world.agentSession(agent), place, app)
repo.write({
  ...npm.repo({ left: '1.0.0' }),
  [`${folder}/src/main.tsx`]: "import left from 'left'\nconsole.log(left)\n",
})
const pushed = await repo.push()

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
  build: pushed.out,
  avatar: await saidOf('account.set_avatar', { image: onePixel }),
  // Nothing of this needs a child.
  tree: await said('tree.create_node', { ...(await basis()), parentId: null, kind: 'doc', title: 'x' }),
}
const kept = readdirSync(served.world.dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tgz'))
console.log(JSON.stringify({ answers, left: isolates.processes().length, asked: npm.asked.map((r) => r.path), kept }))
w.close()
await served.close()
await npm.stop()
process.exit(0)
