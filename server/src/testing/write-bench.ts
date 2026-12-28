/**
 * What a write costs beside other content of the project, and what it leaves for the next search.
 * Every line ends with what was checked, so that a refused or an empty write is not taken for a fast one.
 * Run: bun src/testing/write-bench.ts
 */
import type { NodeId } from '../core/ids'
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const RUNS = Number(process.env.RUNS ?? 9)
/** How often the same cell is changed before searching again. */
const EDITS = Number(process.env.EDITS ?? 300)
const BESIDE = (process.env.BESIDE ?? '0,10000,50000').split(',').filter(Boolean).map(Number)

type Input = Record<string, unknown>
const words = (n: number, seed: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(0x4e00 + ((i * 7 + seed * 31) % 3000))).join('')

async function project() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const ok = <T>(action: string, input: Input) => w.ok<T>(ann.session, action, { projectId, ...input })
  const write = async <T>(action: string, input: Input) => ok<T>(action, { ...input, basis: await basis() })
  const table = async (title: string, columns: Input[], rows: number, cells: (i: number) => Input) => {
    const { id: nodeId } = await write<{ id: NodeId }>('tree.create_node', { parentId: null, kind: 'database', title })
    if (columns.length) await write('database.change_schema', { nodeId, ops: columns })
    for (let at = 0; at < rows; at += 1000) {
      const some = Array.from({ length: Math.min(1000, rows - at) }, (_, k) => at + k)
      const made = some.map((i) => ({ rowId: `row_${i}`, create: true, cells: cells(i) }))
      await write('database.write_rows', { nodeId, rows: made })
    }
    return nodeId
  }
  const found = async (query: string) =>
    (await w.ok<{ hits: unknown[] }>(ann.session, 'search.query', { query })).hits.length
  const close = () => {
    w.close()
    cleanupTempDirs()
  }
  return { ok, write, table, found, close }
}

async function time(label: string, runs: number, fn: (run: number) => Promise<unknown>) {
  const ms: number[] = []
  let said: unknown
  for (let i = 0; i < runs; i++) {
    const from = performance.now()
    said = await fn(i)
    ms.push(performance.now() - from)
  }
  ms.sort((a, b) => a - b)
  const [low, mid, high] = [ms[0], ms[Math.floor(runs / 2)], ms.at(-1)].map((n) => n?.toFixed(2))
  console.log(`${label}\t${mid}\t${low}\t${high}\t${JSON.stringify(said)}`)
}

console.log('what\tmedian ms\tmin\tmax\tchecked')
for (const n of BESIDE) {
  const p = await project()
  const text = [{ op: 'add', name: '備註', type: 'text' }]
  if (n) await p.table('大的', text, n, (i) => ({ 名稱: `第 ${i} 筆`, 備註: words(60, i) }))
  const small = await p.table('小的', text, 100, (i) => ({ 名稱: `小 ${i}`, 備註: words(20, i) }))
  let edits = 0
  const edit = async () => {
    const rows = [{ rowId: 'row_5', cells: { 備註: `改過 ${edits++}` } }]
    return (await p.write<{ rows: unknown[] }>('database.write_rows', { nodeId: small, rows })).rows.length
  }
  const search = () => p.found(words(3, 5))
  await time(`one cell beside ${n} rows`, RUNS * 5, edit)
  await time(`the project's version beside ${n} rows`, RUNS * 5, () => p.ok('projects.get', {}).then(() => 1))
  await time(`search beside ${n} rows`, RUNS * 3, search)
  for (let i = 0; i < EDITS; i++) await edit()
  await time(`search after ${EDITS} edits beside ${n} rows`, RUNS * 3, search)
  await time(`one cell after ${EDITS} edits beside ${n} rows`, RUNS * 5, edit)
  await time('its words are found', 1, () => p.found(`改過 ${edits - 1}`))
  p.close()
}
{
  const p = await project()
  const names = Array.from({ length: 8 }, (_, c) => `欄${c}`)
  const cells = (i: number) =>
    Object.fromEntries(names.map((name, c) => [name, c % 2 ? (i * (c + 3)) % 5000 : words(12, i + c)]))
  const add = names.map((name, c) => ({ op: 'add', name, type: c % 2 ? 'number' : 'text' }))
  const nodeId = await p.table('全部', add, 20_000, cells)
  await time('1,000 rows, every cell', RUNS, (run) =>
    p
      .write('database.write_rows', {
        nodeId,
        rows: Array.from({ length: 1000 }, (_, i) => ({ rowId: `row_${i}`, cells: cells(i + run + 1) })),
      })
      .then(() => 1),
  )
  const retype = (type: string) =>
    p.write('database.change_schema', { nodeId, ops: [{ op: 'retype', column: '欄1', type }] })
  await time('a column of 20,000 numbers to text and back', RUNS - (RUNS % 2), (run) =>
    retype(run % 2 ? 'number' : 'text').then(() => 1),
  )
  // The first one also makes the project's first restore point; the others make a small one each.
  const text = names.filter((_, c) => c % 2 === 0)
  await time('delete a column of 20,000 texts', text.length, (run) =>
    p
      .write('database.change_schema', { nodeId, discard: true, ops: [{ op: 'delete', column: text[run] }] })
      .then(() => 1),
  )
  await time('no word of them is found', 1, () => p.found(words(3, 5)))
  p.close()
}
