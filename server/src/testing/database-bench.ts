/**
 * Server-side numbers for a big table: filling it, the web's first load and polls, an agent's query,
 * a one-cell save and a type change over every row. Run: bun src/testing/database-bench.ts
 */
import type { NodeId } from '../core/ids'
import { firstTableId } from '../kinds/database/ids'
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const ROWS = Number(process.env.ROWS ?? 10_000)
const RUNS = Number(process.env.RUNS ?? 9)

const w = createWorld()
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
const { id: nodeId } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
  projectId,
  basis: await basis(),
  parentId: null,
  kind: 'database',
  title: '開銷',
})
const target = { projectId, nodeId }
await w.ok(ann.session, 'database.change_schema', {
  ...target,
  basis: await basis(),
  ops: [
    { op: 'add', name: '預算', type: 'number' },
    { op: 'add', name: '標籤', type: 'multi', options: ['必去', '雨天', '晚上', '小孩'] },
    { op: 'add', name: '去過', type: 'bool' },
    { op: 'add', name: '網站', type: 'url' },
    { op: 'add', name: '備註', type: 'text' },
    { op: 'add_options', column: '類別', options: ['景點', '美食', '住宿', '交通'] },
  ],
})

const pick = <T>(list: readonly T[], i: number) => list[i % list.length] as T
const row = (i: number) => ({
  名稱: `${pick(['清水寺', '嵐山', '錦市場', '伏見稻荷', '金閣寺'], i * 7)} ${i}`,
  日期: new Date(Date.UTC(2026, 3, 1 + (i % 90))).toISOString().slice(0, 10),
  類別: pick(['景點', '美食', '住宿', '交通'], i),
  預算: (i * 37) % 9000,
  標籤: [pick(['必去', '雨天'], i), pick(['晚上', '小孩'], i)],
  去過: i % 3 === 0,
  網站: `https://example.com/place/${i}`,
  備註: `第 ${i} 筆，先訂位再出發`,
})

async function time<T>(label: string, fn: (run: number) => Promise<T>): Promise<T> {
  const ms: number[] = []
  let out: T | undefined
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now()
    out = await fn(i)
    ms.push(performance.now() - t)
  }
  ms.sort((a, b) => a - b)
  const show = (n: number | undefined) => n?.toFixed(1)
  console.log(`${label}: median ${show(ms[Math.floor(RUNS / 2)])} ms (min ${show(ms[0])}, max ${show(ms.at(-1))})`)
  return out as T
}

const filling = performance.now()
for (let from = 0; from < ROWS; from += 1000) {
  const rows = Array.from({ length: Math.min(1000, ROWS - from) }, (_, k) => ({ cells: row(from + k) }))
  await w.ok(ann.session, 'database.write_rows', { ...target, basis: await basis(), rows })
}
console.log(`fill ${ROWS} rows, 1000 per write: ${(performance.now() - filling).toFixed(0)} ms`)

const load = await time('database.rows (first load, over HTTP)', () => w.http(ann.session, 'database.rows', target))
console.log(
  `  ${load.status}, ${(load.body.length / 1024).toFixed(0)} KiB, ${(Bun.gzipSync(load.body).length / 1024).toFixed(0)} KiB gzipped`,
)
// What changed is told only of the table it is asked about, which is how the web asks.
const known = { ...target, tableId: firstTableId(nodeId) }
const now = await basis()
await time('database.rows, nothing changed', () => w.ok(ann.session, 'database.rows', { ...known, since: now }))

type Page = { total: number; rows: { rowId: string }[] }
const first = await time('query, first 100 rows', () => w.ok<Page>(ann.session, 'database.query', target))
const found = await time('query: two filters, two sorts, sum and average', () =>
  w.ok<Page>(ann.session, 'database.query', {
    ...target,
    filter: [
      { column: '類別', op: 'eq', value: '美食' },
      { column: '日期', op: 'gte', value: '2026-05-01' },
    ],
    sort: [{ column: '預算', direction: 'desc' }, { column: '名稱' }],
    summaries: [
      { column: '預算', kind: 'sum' },
      { column: '預算', kind: 'avg' },
    ],
  }),
)
console.log(`  ${first.total} and ${found.total} rows matched`)

const rowId = first.rows[50]?.rowId
await time('save one cell', async (i) =>
  w.ok(ann.session, 'database.write_rows', {
    ...target,
    basis: await basis(),
    rows: [{ rowId, cells: { 預算: 10_000 + i } }],
  }),
)
await time('add one row at the end', async (i) =>
  w.ok(ann.session, 'database.write_rows', {
    ...target,
    basis: await basis(),
    rows: [{ cells: { 名稱: `新的 ${i}` } }],
  }),
)
const before = await basis()
await w.ok(ann.session, 'database.write_rows', {
  ...target,
  basis: before,
  rows: [{ rowId, cells: { 預算: 1 } }],
})
const poll = await time('database.rows, one row changed', () =>
  w.http(ann.session, 'database.rows', { ...known, since: before }),
)
console.log(`  ${(poll.body.length / 1024).toFixed(1)} KiB`)
await time('change a column of every row to another type and back', async (i) =>
  w.ok(ann.session, 'database.change_schema', {
    ...target,
    basis: await basis(),
    ops: [{ op: 'retype', column: '預算', type: i % 2 ? 'number' : 'text' }],
  }),
)

w.close()
cleanupTempDirs()
