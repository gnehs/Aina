/**
 * How long one waits for what is done in a child process (isolate/): the first time, when the child has to be
 * started, and after that. Then a start of the real server, until it answers, and what it holds in memory.
 * Run: bun src/testing/children-bench.ts
 */
import { join } from 'node:path'
import { isolates } from '../isolate/pool'
import { usageOf } from '../isolate/usage'
import { filesClient } from './files'
import { cleanupTempDirs, tempDir } from './tmp'
import { createWorld } from './world'

const RUNS = Number(process.env.RUNS ?? 5)

const w = createWorld()
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const files = filesClient(w, ann, projectId)
const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
const write = async <T>(action: string, input: object) =>
  w.ok<T>(ann.session, action, { projectId, basis: await basis(), ...input })
const node = async (kind: string, title: string) =>
  (await write<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id

const round = (ms: number) => ms.toFixed(ms < 20 ? 1 : 0)
function report(label: string, first: number[], next: number[]) {
  const say = (ms: number[]) => {
    ms.sort((a, b) => a - b)
    return `${round(ms[ms.length >> 1] ?? 0)} (${round(ms[0] ?? 0)}–${round(ms.at(-1) ?? 0)})`.padStart(18)
  }
  console.log(`${label.padEnd(44)} first ${say(first)}   next ${say(next)} ms`)
}

/** `check` sees that the work was done. */
async function bench<T>(label: string, work: (i: number) => Promise<T>, check: (out: T) => boolean) {
  const [first, next]: [number[], number[]] = [[], []]
  let i = 0
  const once = async (into: number[]) => {
    const input = i++
    const t = performance.now()
    const out = await work(input)
    into.push(performance.now() - t)
    if (!check(out)) throw new Error(`${label}: not what was asked for, ${JSON.stringify(out).slice(0, 300)}`)
  }
  for (let run = 0; run < RUNS; run++) {
    isolates.stop()
    await once(first)
    for (let j = 0; j < 3; j++) await once(next)
  }
  report(label, first, next)
}

await isolates.check()
const paragraph = (i: number) =>
  i % 50 === 0
    ? `## 第 ${i / 50 + 1} 章`
    : `第 ${i} 段：今天去**京都**，再走到[嵐山](https://example.com/${i})，晚上吃附近的小店。`
const long = Array.from({ length: 2000 }, (_, i) => paragraph(i)).join('\n\n')

const insert = (nodeId: string, markdown: string) =>
  write<{ blocks: unknown[] }>('doc.insert_blocks', { nodeId, afterBlockId: null, markdown })
const wrote = (count: number) => (r: unknown) => JSON.stringify(r).split('"id"').length - 1 >= count
const short = await node('doc', '短文件')
await bench('doc: write 3 paragraphs', (i) => insert(short, `## 第 ${i} 天\n\n去**清水寺**。\n\n- 買門票`), wrote(3))
const longDocs = await Promise.all(Array.from({ length: RUNS * 4 }, (_, i) => i)).then(async (all) => {
  const ids: string[] = []
  for (const i of all) ids.push(await node('doc', `長文件 ${i}`))
  return ids
})
await bench('doc: write 2000 paragraphs', (i) => insert(longDocs[i] ?? '', long), wrote(2000))
await bench(
  'doc: change one of 2000 paragraphs',
  (i) =>
    write('doc.replace_span', {
      nodeId: longDocs[0],
      find: `第 ${i + 1} 段：今天去`,
      replace: `第 ${i + 1} 段：明天去`,
    }),
  wrote(1),
)

const sheet = await node('sheet', '預算')
await bench(
  'sheet: write 40 rows, 40 of them formulas',
  (i) =>
    write<{ recomputed: number }>('sheet.edit_range', {
      nodeId: sheet,
      range: 'A1:C40',
      values: Array.from({ length: 40 }, (_, r) => [r + i, r * 3, `=SUM(A${r + 1}:B${r + 1})*2`]),
    }),
  (r) => r.recomputed === 40,
)

const database = await node('database', '開銷')
await write('database.change_schema', { nodeId: database, ops: [{ op: 'add', name: '金額', type: 'number' }] })
await write('database.write_rows', {
  nodeId: database,
  rows: Array.from({ length: 200 }, (_, i) => ({ cells: { 名稱: `第 ${i} 筆`, 金額: i } })),
})
await bench(
  'database.sql over 200 rows',
  () => w.ok<{ rows: unknown[][] }>(ann.session, 'database.sql', { projectId, sql: 'SELECT sum("金額") FROM "開銷"' }),
  (r) => r.rows[0]?.[0] === 19_900,
)

const exported = (nodeId: string, format: string) => () =>
  w.ok<{ size: number; url: string }>(ann.session, 'export.run', { projectId, nodeId, format })
await bench('export a doc as docx', exported(short, 'docx'), (r) => r.size > 1000)
await bench('export a database as xlsx', exported(database, 'xlsx'), (r) => r.size > 1000)
const { url } = await exported(database, 'xlsx')()
const xlsx = await files.upload('開銷.xlsx', new Uint8Array(await (await files.curl(url)).arrayBuffer()))
await bench(
  'import an xlsx of 200 rows',
  () => files.write<{ amount: number }>('import.run', { fileId: xlsx.id, parentId: null, into: 'database' }),
  (r) => r.amount === 200,
)
w.close()
isolates.stop()

/** The images have no `ps` that takes a process, and a Mac has no /proc. */
const heldBy = (pid: number) =>
  usageOf(pid)?.rssMb ?? Number(Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(pid)]).stdout.toString()) / 1024

const [starts, held]: [number[], number[]] = [[], []]
for (let i = 0; i < RUNS; i++) {
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  const t = performance.now()
  const server = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'main.ts')], {
    env: { ...process.env, AINA_DATA: tempDir(), PORT: String(port), AINA_ORIGIN: '' },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  const up = () =>
    fetch(`http://localhost:${port}/healthz`)
      .then((r) => r.ok)
      .catch(() => false)
  while (!(await up())) {
    if (server.exitCode !== null) throw new Error('the server did not start')
    await Bun.sleep(5)
  }
  starts.push(performance.now() - t)
  await Bun.sleep(300)
  held.push(heldBy(server.pid))
  server.kill()
  await server.exited
}
starts.sort((a, b) => a - b)
held.sort((a, b) => a - b)
const middle = RUNS >> 1
console.log(
  `server on an empty folder, until /healthz answers: ${round(starts[middle] ?? 0)} (${round(starts[0] ?? 0)}–${round(starts.at(-1) ?? 0)}) ms, holds ${round(held[middle] ?? 0)} MB`,
)
cleanupTempDirs()
process.exit(0)
