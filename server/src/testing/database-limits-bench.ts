/**
 * The slowest single requests there are on databases filled up to kinds/database/model.ts `limits`:
 * each holds the server's one thread for as long as it says. Run: bun src/testing/database-limits-bench.ts
 */
import type { NodeId } from '../core/ids'
import { limits } from '../kinds/database/model'
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const RUNS = Number(process.env.RUNS ?? 3)
type Input = Record<string, unknown>

/** A project of its own for each table, so one's restore points and search index do not slow another's. */
async function table(name: string, fill: (i: number) => Input, rows: number, perWrite = 1000) {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const place = { projectId, parentId: null, kind: 'database', title: name }
  const { id: nodeId } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', { ...place, basis: await basis() })
  const reads = ['database.query', 'database.rows', 'database.sql']
  const send = async (action: string, input: Input) => {
    const all = {
      projectId,
      ...(action === 'database.sql' ? {} : { nodeId }),
      ...input,
      ...(reads.includes(action) ? {} : { basis: await basis() }),
    }
    const from = performance.now()
    const outcome = await w.invoke(ann.session, action, all)
    return { ms: performance.now() - from, outcome }
  }
  const must = async (action: string, input: Input) => {
    const { outcome } = await send(action, input)
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.error).slice(0, 400))
  }
  const time = async (label: string, action: string, input: Input | ((run: number) => Input), runs = RUNS) => {
    const ms: number[] = []
    let said = ''
    for (let i = 0; i < runs; i++) {
      const r = await send(action, typeof input === 'function' ? input(i) : input)
      ms.push(r.ms)
      said = r.outcome.ok ? '' : ` (refused: ${r.outcome.error.code})`
    }
    ms.sort((a, b) => a - b)
    const [low, mid, high] = [ms[0], ms[Math.floor(runs / 2)], ms.at(-1)].map((n) => n?.toFixed(0))
    console.log(`  ${label}: ${runs > 1 ? `${mid} ms (${low}–${high})` : `${mid} ms`}${said}`)
  }
  const write = (from: number, n: number) => ({
    rows: Array.from({ length: n }, (_, k) => ({ rowId: `row_${from + k}`, create: true, cells: fill(from + k) })),
  })
  const columns = (ops: Input[]) => must('database.change_schema', { ops })
  const tables = (ops: Input[]) => must('database.change_tables', { ops })
  const idOf = async (name: string) => {
    const { tables } = await w.ok<{ tables: { id: string; name: string }[] }>(
      ...([ann.session, 'database.table_names', { projectId, nodeId }] as const),
    )
    return tables.find((t) => t.name === name)?.id
  }
  const fillUp = async () => {
    for (let at = 0; at < rows; at += perWrite) {
      await must('database.write_rows', write(at, Math.min(perWrite, rows - at)))
    }
  }
  console.log(name)
  const close = () => {
    w.close()
    cleanupTempDirs()
  }
  return { time, columns, tables, idOf, fillUp, close }
}

const words = (n: number, seed: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(0x4e00 + ((i * 7 + seed * 31) % 3000))).join('')
const retype = (type: string) => ({ op: 'retype', column: '名稱', type })
const dry = { discard: true, dry_run: true }

{
  const t = await table('50,000 short rows', (i) => ({ 名稱: `${i}` }), limits.rows - 1000)
  await t.fillUp()
  await t.time('a condition as long as allowed, 20 times', 'database.query', {
    match: 'any',
    filter: Array.from({ length: limits.filters }, () => ({ column: '名稱', op: 'contains', value: 'x'.repeat(1000) })),
  })
  await t.time(
    '1,000 new rows, each somewhere else',
    'database.write_rows',
    (run) => ({
      rows: Array.from({ length: 1000 }, (_, i) => ({ after: `row_${i * 47 + run}`, cells: { 名稱: '7' } })),
    }),
    1,
  )
  await t.time('one row too many', 'database.write_rows', { rows: [{ cells: { 名稱: '新' } }] })
  await t.time('move 1,000 rows, each somewhere else', 'database.write_rows', (run) => ({
    rows: Array.from({ length: 1000 }, (_, i) => ({ rowId: `row_${i}`, after: `row_${1000 + i * 47 + run}` })),
  }))
  await t.time('100 type changes', 'database.change_schema', {
    ops: Array.from({ length: 100 }, (_, i) => retype(i % 2 ? 'text' : 'number')),
  })
  await t.time('9 type changes, checked but not saved', 'database.change_schema', {
    ...dry,
    ops: Array.from({ length: 9 }, (_, i) => retype(i % 2 ? 'text' : 'number')),
  })
  await t.time('one type change, saved', 'database.change_schema', (run) => ({
    ops: [retype(run % 2 ? 'text' : 'number')],
  }))
  t.close()
}
{
  const t = await table(
    '50,000 rows of 380 characters',
    (i) => ({ 名稱: `${words(374, 1)}${(i * 7919) % 50_000}` }),
    50_000,
  )
  await t.fillUp()
  await t.time('first load', 'database.rows', {})
  await t.time('20 conditions that match nothing', 'database.query', {
    match: 'any',
    filter: Array.from({ length: limits.filters }, () => ({ column: '名稱', op: 'contains', value: 'x' })),
  })
  await t.time('sort by text that starts the same', 'database.query', { sort: [{ column: '名稱' }] })
  await t.time('a type change nobody agreed to lose for', 'database.change_schema', { ops: [retype('date')] })
  await t.time('a type change, checked but not saved', 'database.change_schema', { ...dry, ops: [retype('date')] })
  await t.time(
    'the same, saved, with the first restore point',
    'database.change_schema',
    {
      discard: true,
      ops: [retype('date')],
    },
    1,
  )
  t.close()
}
{
  const t = await table('1,000 rows of 20,000 characters', (i) => ({ 名稱: words(19_900, i) }), 1000, 100)
  await t.fillUp()
  const some = (n: number, cells: (i: number) => Input) => ({
    rows: Array.from({ length: n }, (_, i) => ({ rowId: `row_${i}`, cells: cells(i) })),
  })
  await t.time('as much new text as one write takes', 'database.write_rows', (run) =>
    some(Math.floor(limits.write / 40_000), (i) => ({ 名稱: words(19_900, i + run + 1) })),
  )
  await t.time(
    'new text for every row',
    'database.write_rows',
    some(1000, (i) => ({ 名稱: words(19_900, i + 9) })),
  )
  await t.time('delete every row', 'database.write_rows', {
    deletes: Array.from({ length: 1000 }, (_, i) => `row_${i}`),
  })
  t.close()
}
{
  const letters = (i: number) => Array.from({ length: 5000 }, (_, k) => ((k * 31 + i) % 46_656).toString(36))
  const t = await table(
    '1,000 rows of 5,000 short words',
    (i) => ({ 名稱: letters(i).join(',').slice(0, 19_000) }),
    1000,
    100,
  )
  await t.fillUp()
  await t.time('to a column of several choices, checked but not saved', 'database.change_schema', {
    ...dry,
    ops: [retype('multi')],
  })
  t.close()
}
{
  const names = Array.from({ length: 200 }, (_, i) => i.toString(36)).join(',')
  const t = await table('25,000 rows of 200 one-letter choices', () => ({ 名稱: names }), 25_000)
  await t.fillUp()
  await t.time('to a column of several choices, which would be too big', 'database.change_schema', {
    ops: [retype('multi')],
  })
  t.close()
}
{
  const t = await table(
    '5,000 rows of 3,900-character addresses',
    (i) => ({ 名稱: `https://example.com/${i}/${words(3880, i)}` }),
    5000,
  )
  await t.fillUp()
  for (const n of [1, 100]) {
    await t.time(`${n} type changes to an address and back, checked but not saved`, 'database.change_schema', {
      ...dry,
      ops: Array.from({ length: n }, (_, i) => retype(i % 2 ? 'text' : 'url')),
    })
  }
  t.close()
}
{
  const cells = (i: number) => Object.fromEntries(Array.from({ length: 97 }, (_, c) => [`C${c}`, c % 2 ? i : 'ab']))
  const t = await table('5,000 rows of 97 columns', cells, 5000)
  await t.columns(Array.from({ length: 97 }, (_, c) => ({ op: 'add', name: `c${c}`, type: c % 2 ? 'number' : 'text' })))
  await t.fillUp()
  await t.time('delete 95 columns, checked but not saved', 'database.change_schema', {
    ...dry,
    ops: Array.from({ length: 95 }, (_, c) => ({ op: 'delete', column: `c${c}` })),
  })
  await t.time('1,000 rows, every cell', 'database.write_rows', (run) => ({
    rows: Array.from({ length: 1000 }, (_, i) => ({ rowId: `row_${i}`, cells: cells(i + run + 1) })),
  }))
  t.close()
}
{
  const t = await table('a table of 100 rows beside one of 50,000', (i) => ({ 名稱: `${words(374, 1)}${i}` }), 50_000)
  await t.fillUp()
  await t.tables([{ op: 'add', name: '小的' }])
  const row = (i: number) => ({ rowId: `row_small${i}`, create: true, cells: { 名稱: `${i}` } })
  await t.time(
    '100 rows into it',
    'database.write_rows',
    { table: '小的', rows: Array.from({ length: 100 }, (_, i) => row(i)) },
    1,
  )
  const tableId = await t.idOf('小的')
  await t.time('its first load', 'database.rows', { tableId })
  await t.time('one cell of it', 'database.write_rows', (run) => ({
    table: '小的',
    rows: [{ rowId: 'row_small1', cells: { 名稱: `${run}改` } }],
  }))
  await t.time('SQL over it', 'database.sql', { sql: 'SELECT COUNT(*) FROM "小的"' })
  await t.time('delete the full one', 'database.change_tables', { ops: [{ op: 'delete', table: '資料表 1' }] }, 1)
  t.close()
}
{
  // As many cells as one table takes, short ones: most of what is stored is the ids of their columns.
  const names = Array.from({ length: 30 }, (_, c) => `欄${c}`)
  const cells = (i: number) =>
    Object.fromEntries(names.map((name, c) => [name, c % 2 ? (i * (c + 3)) % 5000 : words(6, i + c)]))
  const rows = Math.floor(limits.cells / names.length) - 1
  const t = await table(`${rows} rows of ${names.length} columns`, cells, rows)
  await t.columns(names.map((name, c) => ({ op: 'add', name, type: c % 2 ? 'number' : 'text' })))
  await t.fillUp()
  await t.time('first load', 'database.rows', {})
  await t.time('one page', 'database.query', { limit: 500, offset: 1000 })
  await t.time('20 conditions that match nothing', 'database.query', {
    match: 'any',
    filter: Array.from({ length: limits.filters }, (_, i) => ({
      column: names[(i * 2) % names.length],
      op: 'contains',
      value: 'xq',
    })),
  })
  await t.time('one cell', 'database.write_rows', (run) => ({
    rows: [{ rowId: 'row_5', cells: { 欄0: `${run}改改改改改改改` } }],
  }))
  await t.time(
    'delete a full column',
    'database.change_schema',
    { discard: true, ops: [{ op: 'delete', column: '欄0' }] },
    1,
  )
  t.close()
}
