import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Session } from '../../core/actor'
import type { NodeId, ProjectId } from '../../core/ids'
import { beforeRelease } from '../../testing/before-release'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterAll(cleanupTempDirs)

type Answer = {
  basis: number
  columns: string[]
  rows: unknown[][]
  total: number
  more: boolean
  tables: { sql: string; nodeId: string }[]
}
type Tables = {
  databases: {
    database: string
    nodeId: string
    tables: { table: string; tableId: string; sql: string; columns: { name: string }[] }[]
  }[]
}

const reason = { reason: '記帳' }

async function setup() {
  const w = createWorld()
  const ann = w.user('ann')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const basis = async (project: ProjectId = projectId) =>
    (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
  const database = async (title: string, columns: { name: string; type: string }[] = [], project = projectId) => {
    const { id } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
      ...{ projectId: project, basis: await basis(project), parentId: null, kind: 'database', title },
    })
    if (columns.length) {
      const ops = columns.map((c) => ({ op: 'add', ...c }))
      const target = { projectId: project, nodeId: id, basis: await basis(project) }
      await w.ok(ann.session, 'database.change_schema', { ...target, ops })
    }
    return id
  }
  const fill = async (nodeId: NodeId, rows: Record<string, unknown>[], project = projectId) =>
    w.ok(ann.session, 'database.write_rows', {
      ...{ projectId: project, nodeId, basis: await basis(project), addOptions: true },
      rows: rows.map((cells) => ({ cells })),
    })
  const sql = (text: string, input: Record<string, unknown> = {}, who: Session = agent) =>
    w.ok<Answer>(who, 'database.sql', { projectId, sql: text, ...input })
  const rows = async (text: string) => (await sql(text)).rows
  const refused = async (text: string) => {
    const r = await w.invoke(agent, 'database.sql', { projectId, sql: text })
    if (r.ok) throw new Error(`it answered: ${JSON.stringify(r.value)}`)
    return JSON.stringify(r.error)
  }
  return { w, ann, agent, projectId, basis, database, fill, sql, rows, refused }
}

test('joins more single tables than SQLite attaches, each named before its columns', async () => {
  const s = await setup()
  const titles = Array.from({ length: 12 }, (_, i) => `庫${String.fromCharCode(0x7532 + i)}`)
  for (const title of titles) await s.fill(await s.database(title), [{ 名稱: `${title}的` }])
  const all = `SELECT ${titles.map((t) => `${t}.名稱`).join(', ')} FROM ${titles.join(' CROSS JOIN ')}`
  expect(await s.rows(all)).toEqual([titles.map((t) => `${t}的`)])
  s.w.close()
})

async function trip() {
  const s = await setup()
  const spending = await s.database('開銷', [
    { name: '金額', type: 'number' },
    { name: '景點', type: 'text' },
    { name: '已付', type: 'bool' },
    { name: '誰', type: 'multi' },
  ])
  const places = await s.database('景點', [{ name: '門票', type: 'number' }])
  await s.fill(spending, [
    { 名稱: '午餐', 日期: '2026-04-01', 類別: '餐飲', 金額: 5, 景點: '嵐山', 已付: true, 誰: ['小安', 'Bob'] },
    { 名稱: '晚餐', 日期: '2026-04-02T18:30', 類別: '餐飲', 金額: 2, 景點: '清水寺' },
    { 名稱: '票', 類別: '門票', 金額: 500, 景點: '清水寺', 誰: ['小安'] },
  ])
  await s.fill(places, [{ 名稱: '清水寺', 門票: 500 }, { 名稱: '嵐山' }])
  return { ...s, spending, places }
}

describe('asking', () => {
  test('several databases are tables of one another', async () => {
    const { w, rows, sql } = await trip()
    expect(await rows('SELECT "類別", SUM("金額") AS 合計 FROM "開銷" GROUP BY "類別" ORDER BY 合計')).toEqual([
      ['餐飲', 7],
      ['門票', 500],
    ])
    const joined = await sql(
      'SELECT p."名稱", COUNT(*) n, SUM(s."金額") FROM 開銷 s JOIN 景點 p ON p."名稱" = s."景點" GROUP BY 1 ORDER BY n DESC',
    )
    expect(joined.columns).toEqual(['名稱', 'n', 'SUM(s.`金額`)'])
    expect(joined.rows).toEqual([
      ['清水寺', 2, 502],
      ['嵐山', 1, 5],
    ])
    expect(joined.tables.map((t) => t.sql)).toEqual(['"開銷"', '"景點"'])
    w.close()
  })

  test('every type reads as its description says', async () => {
    const { w, rows } = await trip()
    expect(await rows('SELECT "名稱", "日期", "金額" / 2, "已付", "誰" FROM "開銷"')).toEqual([
      ['午餐', '2026-04-01', 2.5, 1, '["小安","Bob"]'],
      ['晚餐', '2026-04-02T18:30', 1, 0, null],
      ['票', null, 250, 0, '["小安"]'],
    ])
    expect(await rows(`SELECT j.value, COUNT(*) FROM "開銷", json_each("誰") j GROUP BY 1 ORDER BY 2 DESC`)).toEqual([
      ['小安', 2],
      ['Bob', 1],
    ])
    w.close()
  })

  test('two columns of one name both come back, and the rest of a long answer is counted', async () => {
    const { w, sql } = await trip()
    const both = await sql('SELECT * FROM "開銷" JOIN "景點" ON "景點"."名稱" = "開銷"."景點"')
    expect(both.columns.filter((c) => c === '_row_id')).toHaveLength(2)
    expect(both.rows[0]).toHaveLength(both.columns.length)
    const some = await sql('SELECT "名稱" FROM "開銷"', { limit: 2 })
    expect(some).toMatchObject({ rows: [['午餐'], ['晚餐']], total: 3, more: true })
    w.close()
  })

  test('a row found this way can be changed with write_rows, unless somebody changed it since', async () => {
    const { w, agent, projectId, spending, sql } = await trip()
    const found = await sql(`SELECT _row_id FROM "開銷" WHERE "名稱" = '晚餐'`)
    const change = (金額: number) => ({
      ...{ projectId, nodeId: spending, basis: found.basis, ...reason },
      rows: [{ rowId: found.rows[0]?.[0], cells: { 金額 } }],
    })
    await w.ok(agent, 'database.write_rows', change(3))
    expect((await sql(`SELECT "金額" FROM "開銷" WHERE "名稱" = '晚餐'`)).rows).toEqual([[3]])
    const late = await w.invoke(agent, 'database.write_rows', change(4))
    expect(late.ok ? null : late.error.code).toBe('conflict')
    w.close()
  })
})

describe('names', () => {
  test('list_tables gives the names that work, also for databases with one title, none or a reserved one', async () => {
    const { w, agent, projectId, database, rows } = await setup()
    const one = await database('行程')
    const ids = [one, await database('行程'), await database('sqlite_x'), await database(one)]
    await database('say "hi" `a`')
    const { databases } = await w.ok<Tables>(agent, 'database.tables', { projectId })
    expect(databases.map((d) => d.tables.map((t) => t.sql))).toEqual([
      [`"行程 (${ids[0]})"`],
      [`"行程 (${ids[1]})"`],
      [`"${ids[2]}"`],
      [`"${ids[3]}"`],
      ['"say ""hi"" `a`"'],
    ])
    for (const { nodeId, tables } of databases) {
      for (const name of [tables[0]?.sql, tables[0]?.tableId, nodeId, `${tables[0]?.sql}."資料表 1"`]) {
        expect(await rows(`SELECT COUNT(*) FROM ${name}`)).toEqual([[0]])
      }
    }
    w.close()
  })

  test('columns that differ only in case, or are called like the row id, each keep a name', async () => {
    const { w, agent, projectId, database, fill, sql } = await setup()
    const id = await database('t', [
      { name: '_row_id', type: 'text' },
      { name: 'Ab', type: 'text' },
    ])
    await fill(id, [{ _row_id: 'mine', Ab: 'x' }])
    const { databases } = await w.ok<Tables>(agent, 'database.tables', { projectId })
    const names = databases[0]?.tables[0]?.columns.map((c) => c.name) ?? []
    const r = await sql(`SELECT ${names.map((n) => `"${n}"`).join(', ')} FROM t`)
    expect(r.rows).toEqual([[null, null, null, 'mine', 'x']])
    w.close()
  })

  test('a mistyped name is an error that says what there is, never an empty answer', async () => {
    const { w, refused } = await trip()
    const column = await refused(`SELECT * FROM "開銷" WHERE "類別名" = '餐飲'`)
    expect(column).toContain('no such column: 類別名')
    expect(column).toContain('金額')
    const table = await refused('SELECT * FROM "支出"')
    expect(table).toContain('no such table: 支出')
    expect(table).toContain('開銷')
    expect(table).toContain('景點')
    w.close()
  })
})

describe('what a query cannot reach', () => {
  test('files, other projects, and databases it may not see', async () => {
    const { w, ann, agent, projectId, spending, sql, rows, refused, database, fill } = await trip()
    const file = join(tempDir(), 'x.db')
    for (const text of [
      `ATTACH '${file}' AS x`,
      `SELECT 1; ATTACH '${file}' AS x`,
      `VACUUM INTO '${file}'`,
      `SELECT load_extension('${file}')`,
      `SELECT * FROM pragma_attach('${file}')`,
      `SELECT readfile('/etc/hosts')`,
      `SELECT writefile('${file}', 'x')`,
      `SELECT * FROM (ATTACH '${file}' AS x)`,
      `WITH x AS (SELECT 1) INSERT INTO "開銷" SELECT * FROM "開銷"`,
      `WITH x AS (SELECT 1) DELETE FROM "開銷"`,
    ]) {
      await refused(text)
    }
    expect(existsSync(file)).toBe(false)
    expect(await rows('SELECT file FROM pragma_database_list')).toEqual([['']])
    expect(await rows('SELECT COUNT(*) FROM "開銷"')).toEqual([[3]])

    const other = await w.createProject(ann)
    await fill(await database('薪水', [], other), [{ 名稱: '機密' }], other)
    expect(await refused('SELECT * FROM "薪水"')).toContain('no such table')
    w.hide(ann, projectId, spending)
    for (const name of ['"開銷"', spending]) {
      const said = await refused(`SELECT * FROM ${name}`)
      expect(said).toContain('no such table')
      expect(said.replace(`no such table: ${name.replaceAll('"', '')}`, '')).not.toContain('開銷')
    }
    expect((await sql('SELECT COUNT(*) FROM "開銷"', {}, ann.session)).rows).toEqual([[3]])
    expect((await w.ok<Tables>(agent, 'database.tables', { projectId })).databases.map((d) => d.database)).toEqual([
      '景點',
    ])
    w.close()
  })

  test('the next query: nothing of one is left for another', async () => {
    const { w, rows, refused } = await trip()
    await rows('SELECT * FROM "開銷"')
    await refused('SELECT * FROM temp.x')
    expect(await rows('SELECT name FROM sqlite_schema')).toEqual([])
    w.close()
  })

  const forever = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT'
  test('more than its share: one that fills the memory is stopped, and the next one runs', async () => {
    const { w, rows, refused } = await trip()
    expect(await refused(`${forever} randomblob(1000000) FROM n`)).toMatch(/查太久|記憶體/)
    expect(await rows('SELECT COUNT(*) FROM "開銷"')).toEqual([[3]])
    w.close()
  }, 30_000)

  // All the time a query may take has to run out.
  beforeRelease(
    'more than its share: one that never ends is stopped, and the next one runs',
    async () => {
      const { w, rows, refused } = await trip()
      expect(await refused(`${forever} COUNT(*) FROM n`)).toContain('查太久')
      expect(await rows('SELECT COUNT(*) FROM "開銷"')).toEqual([[3]])
      w.close()
    },
    30_000,
  )

  test('a long answer stops at a size an agent can read', async () => {
    const { w, sql } = await trip()
    const r = await sql(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400) SELECT printf('%.*c', 10000, 'x') FROM n",
      { limit: 500 },
    )
    expect(r).toMatchObject({ total: 400, more: true })
    expect(r.rows.length).toBeLessThan(60)
    w.close()
  })
})

test('what a query found is not handed over once the project was made private while it ran', async () => {
  const { w, ann, projectId, agent, database } = await setup()
  await database('記帳', [{ name: '金額', type: 'number' }])
  const ask = () => w.invoke(agent, 'database.sql', { projectId, sql: 'SELECT count(*) FROM 記帳' })
  expect((await ask()).ok).toBe(true)
  const running = ask()
  w.letAgents(ann, projectId, 'private')
  const during = await running
  expect(during).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(during).toEqual(await w.invoke(agent, 'database.sql', { projectId: w.unknownProjectId(), sql: 'SELECT 1' }))
  w.close()
})
