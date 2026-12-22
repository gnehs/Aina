/**
 * How long putting a 200,000-cell sheet back from a restore point takes, and how long it holds the
 * server, by how much of the sheet differs. Run:
 *   bun src/testing/restore-bench.ts [rows] [columns]
 */
import { join } from 'node:path'
import { writeMetaFor } from '../actions/services'
import { commit, type WriteTx } from '../changes/committer'
import type { NodeId } from '../core/ids'
import { putLayout } from '../kinds/sheet/snapshot'
import { cellsTable } from '../kinds/sheet/tables'
import { cleanupTempDirs, tempDir } from './tmp'
import { createWorld } from './world'

const [rows, columns] = [Number(process.argv[2] ?? 10_000), Number(process.argv[3] ?? 20)]
const w = createWorld(join(tempDir('aina-restore-bench'), 'data'))
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
const { id } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
  ...{ projectId, parentId: null, kind: 'sheet', title: '二十萬格', basis: await basis() },
})
const nodeId = id as NodeId
const write = (body: (tx: WriteTx) => void) => {
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'write', role: 'use' })
  if (!h.ok) throw new Error(h.error.code)
  commit(h.value, writeMetaFor(w.aina.aina, ann.session, 'bench', {}), 'unchecked', body)
}
const cell = (r: number, c: number) => ({ node_id: nodeId, tab_id: 'sheet1', row_id: r, col_id: c })
const fill = (said: string, upTo: number) =>
  write((tx) => {
    for (let r = 1; r <= upTo; r++)
      for (let c = 1; c <= columns; c++)
        tx.put(cellsTable, { ...cell(r, c), cell: JSON.stringify({ v: `${said} ${r}-${c}`, t: 1 }) })
  })

/** Wall time of `run`, the processor time it took, and the longest stretch in which nothing else in the server could. */
async function held(what: string, run: () => Promise<unknown>) {
  let [last, longest] = [performance.now(), 0]
  const tick = () => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
  }
  const timer = setInterval(tick, 1)
  await Bun.sleep(5)
  const used = process.cpuUsage()
  const from = performance.now()
  last = from
  await run()
  tick()
  clearInterval(timer)
  const { user, system } = process.cpuUsage(used)
  const cpu = (user + system) / 1000
  console.log(
    `${what}\t${(last - from).toFixed(0)} ms\tprocessor ${cpu.toFixed(0)} ms\tlongest hold ${longest.toFixed(0)} ms`,
  )
}

write((tx) => {
  const rowIds = Array.from({ length: rows }, (_, i) => i + 1)
  putLayout(tx, { node_id: nodeId, tab_id: 'sheet1', axis: 'row' }, rowIds)
})
await held('fill the sheet', async () => fill('那時', rows))
const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
const ref = { projectId, pointId: point.id, nodeId }
const restore = async () => {
  const r = await w.ok<{ placed: string }>(ann.session, 'timemachine.restore_node', { ...ref, basis: await basis() })
  if (r.placed !== 'kept') throw new Error(r.placed)
}
await held('look: title and place', () => w.ok(ann.session, 'timemachine.node_at', ref))
await held('look: the sheet', () =>
  w.ok(ann.session, 'timemachine.read_at', { projectId, pointId: point.id, action: 'sheet.load', input: { nodeId } }),
)
await held('restore, nothing differs', restore)
fill('現在', 5)
await held(`restore, ${5 * columns} cells differ`, restore)
fill('現在', rows)
await held('restore, every cell differs', restore)
write((tx) => {
  for (let r = 1; r <= rows; r++) for (let c = 1; c <= columns; c++) tx.del(cellsTable, cell(r, c))
})
await held('restore, the sheet was emptied', restore)
w.close()
cleanupTempDirs()
