import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { BlockNoteEditor, blockToNode, nodeToBlock } from '@blocknote/core'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { bytesOf, filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'
import type { Lost } from './shape'

afterEach(cleanupTempDirs)

const fixture = (name: string) => Bun.file(join(import.meta.dir, 'fixtures', name)).bytes()
const big5 = Uint8Array.from([
  ...bytesOf('id,'),
  ...[0xa9, 0x6d, 0xa6, 0x57],
  ...bytesOf('\r\n1,'),
  ...[0xb3, 0x5c, 0xbb, 0x5c, 0xa5, 0x5c],
  ...bytesOf('\r\n'),
])

type Table = {
  as: 'database'
  encoding: string | null
  tab: string
  headerRow: number | null
  columns: { source: number; name: string; type: string; options: string[] }[]
  total: number
  sample: string[][]
}
type Preview<P> = { basis: number; choices: string[]; format: string; title: string; preview: P; lost: Lost[] }
type Ran = { nodeId: string; title: string; kind: string; amount: number; lost: Lost[] }
type Queried = { rows: { rowId: string; cells: Record<string, unknown> }[]; total: number }

async function setup(site: Parameters<typeof createWorld>[1] = {}) {
  const w = createWorld(undefined, site)
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const files = filesClient(w, ann, projectId)
  const upload = (name: string, body: string | Uint8Array) => files.upload(name, body)
  return {
    w,
    ann,
    projectId,
    files,
    upload,
    async preview<P = Table>(name: string, body: string | Uint8Array, input: object = {}): Promise<Preview<P>> {
      const file = await upload(name, body)
      return w.ok(ann.session, 'import.preview', { projectId, fileId: file.id, ...input })
    },
    async run(name: string, body: string | Uint8Array, input: object = {}): Promise<Ran> {
      const file = await upload(name, body)
      return files.write('import.run', { fileId: file.id, parentId: null, ...input })
    },
    async refused(name: string, body: string | Uint8Array, input: object = {}): Promise<string> {
      const file = await upload(name, body)
      const r = await w.invoke(ann.session, 'import.preview', { projectId, fileId: file.id, ...input })
      return r.ok ? 'ok' : r.error.code === 'invalid' ? (r.error.issues[0]?.message ?? '') : r.error.message
    },
    rows: async (nodeId: string) => w.ok<Queried>(ann.session, 'database.query', { projectId, nodeId, limit: 500 }),
    range: async (nodeId: string, tab: string, range: string) =>
      JSON.stringify(await w.ok(ann.session, 'sheet.read', { projectId, nodeId, tab, range })),
    doc: async (nodeId: string) =>
      (await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId, nodeId })).markdown,
  }
}
const said = (lost: readonly Lost[]) => lost.map((l) => l.what)
const tree = async (w: World, who: TestUser, projectId: string) =>
  (
    await w.ok<{ tree: { id: string; title: string; parentId: string | null; pos: string }[] }>(
      who.session,
      'projects.get',
      { projectId },
    )
  ).tree

test('a CSV becomes a database: numbers count, phone numbers and postal codes keep their zeros, ROC dates stay text', async () => {
  const s = await setup()
  const csv =
    '姓名,電話,郵遞區號,金額,到職日,生日\n王小明,0912345678,100,"1,200",2026/4/1,79/3/5\n陳大文,0223456789,007,-3.5,2026-04-15,80/12/31\n'
  const p = await s.preview('客戶.csv', csv)
  expect(p.preview.columns.map((c) => c.type)).toEqual(['text', 'text', 'text', 'number', 'date', 'text'])
  expect(said(p.lost)).toEqual(['看起來是民國年的日期，先當成文字'])
  const made = await s.run('客戶.csv', csv)
  expect(made).toMatchObject({ title: '客戶', kind: 'database', amount: 2 })
  expect((await s.rows(made.nodeId)).rows.map((r) => r.cells)).toEqual([
    { 姓名: '王小明', 電話: '0912345678', 郵遞區號: '100', 金額: 1200, 到職日: '2026-04-01', 生日: '79/3/5' },
    { 姓名: '陳大文', 電話: '0223456789', 郵遞區號: '007', 金額: -3.5, 到職日: '2026-04-15', 生日: '80/12/31' },
  ])
  s.w.close()
})

test('Big5 is read as Big5, and a wrong guess can be put right', async () => {
  const s = await setup()
  const p = await s.preview('舊系統.csv', big5)
  expect(p.preview).toMatchObject({ encoding: 'big5', sample: [['1', '許蓋功']] })
  expect(p.preview.columns.map((c) => c.name)).toEqual(['id', '姓名'])
  const wrong = await s.preview('舊系統.csv', big5, { encoding: 'gb18030' })
  expect(wrong.preview.columns[1]?.name).not.toBe('姓名')
  s.w.close()
})

test('the header row, the columns, their names and types are as asked', async () => {
  const s = await setup()
  const csv = '報表,,\n,,\n品名,數量,備註\n蘋果,3,紅\n香蕉,5,黃\n'
  expect((await s.preview('a.csv', csv)).preview.headerRow).toBe(3)
  const columns = [
    { source: 2, name: '庫存', type: 'text' },
    { source: 1, name: '水果', type: 'select' },
  ]
  const made = await s.run('a.csv', csv, { tables: [{ headerRow: 3, columns }] })
  expect((await s.rows(made.nodeId)).rows.map((r) => r.cells)).toEqual([
    { 庫存: '3', 水果: '蘋果' },
    { 庫存: '5', 水果: '香蕉' },
  ])
  expect(said(made.lost)).toContain('沒有匯入的欄')
  const none = await s.preview('a.csv', '1,2\n3,4\n', { table: { headerRow: null } })
  expect(none.preview).toMatchObject({ total: 2, columns: [{ name: '欄 A' }, { name: '欄 B' }] })
  s.w.close()
})

test('a workbook keeps its looks, merges, dropdowns, checkboxes, notes and formulas, and says what it lost', async () => {
  const s = await setup()
  const made = await s.run('行程.xlsx', await fixture('plan.xlsx'))
  expect(said(made.lost)).toEqual(['條件式格式'])
  const book = await s.w.ok<{ snapshot: unknown }>(s.ann.session, 'sheet.load', {
    projectId: s.projectId,
    nodeId: made.nodeId,
  })
  const shown = JSON.stringify(book)
  expect(shown).toContain('"startColumn":0,"endColumn":4')
  expect(shown).toContain('#4472C4')
  expect(shown).toContain('早點去，人比較少')
  expect(shown).toContain('checkbox')
  expect(shown).toContain('伏見稻荷')
  const totals = await s.range(made.nodeId, '行程', 'A14:E14')
  expect(totals).toContain('55000')
  expect(totals).toContain('SUM(C4:C13)')
  expect(await s.range(made.nodeId, '行程', 'E4:E4')).toContain('0755512000')
  s.w.close()
})

test('a value the file shows and Aina works out differently is listed with its place', async () => {
  const s = await setup()
  const made = await s.run('trip.xlsx', await fixture('trip.xlsx'))
  expect(made.lost).toEqual([{ what: '重新計算後和檔案裡不同的值', count: 1, where: ['清單!F11'] }])
  s.w.close()
})

/** plan.xlsx with one of its parts rewritten. */
async function edited(part: string, change: (xml: string) => string, from = 'plan.xlsx'): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await fixture(from))
  const xml = await zip.file(part)?.async('string')
  if (xml === undefined) throw new Error(`no ${part}`)
  zip.file(part, change(xml))
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
const firstSheet = 'xl/worksheets/sheet1.xml'

test('a formula Aina cannot do keeps the answer from the file, and what builds on it still works', async () => {
  const s = await setup()
  const bytes = await edited(firstSheet, (xml) =>
    xml
      .replace(/(<c r="E14"[^>]*>)<f>[^<]*<\/f><v\s*\/?>(?:<\/v>)?/, '$1<f>NOSUCHFN(C4)</f><v>77</v>')
      .replace(/(<c r="D14"[^>]*>)<f>[^<]*<\/f><v\s*\/?>(?:<\/v>)?/, '$1<f>E14+1</f><v>78</v>'),
  )
  const made = await s.run('a.xlsx', bytes)
  expect(made.lost.find((l) => l.what.startsWith('Aina 算不出來'))).toMatchObject({ count: 1, where: ['行程!E14'] })
  const row = await s.range(made.nodeId, '行程', 'D14:E14')
  expect(row).toContain('E14+1')
  expect(row).toContain('78')
  expect(row).toContain('77')
  expect(row).not.toContain('#NAME?')
  s.w.close()
})

test('a workbook as a database takes one tab, its header row and its computed values', async () => {
  const s = await setup()
  const p = await s.preview<Table>('trip.xlsx', await fixture('trip.xlsx'), {
    into: 'database',
    table: { tab: '清單' },
  })
  expect(p.preview.columns.map((c) => [c.name, c.type])).toEqual([
    ['項目', 'text'],
    ['完成', 'text'],
    ['類別', 'text'],
    ['電話', 'text'],
    ['日期', 'date'],
    ['金額', 'text'],
    ['郵遞區號', 'text'],
  ])
  expect(
    await s.refused('trip.xlsx', await fixture('trip.xlsx'), { into: 'database', table: { tab: '沒有' } }),
  ).toContain('行程、清單')
  s.w.close()
})

test('a Word file becomes a doc with its pictures in the library beside it', async () => {
  const s = await setup()
  const made = await s.run('報告.docx', await fixture('report.docx'), { title: '報告' })
  const markdown = await s.doc(made.nodeId)
  expect(markdown).toContain('# 第一章')
  expect(markdown).toContain('**粗體**')
  expect(said(made.lost)).toEqual(['頁首', '文字顏色、底色或底線', '表格裡的合併儲存格，拆成一格一格'])
  const picture = /aina:\/\/file\/(fl_\w+)\/1/.exec(markdown)?.[1]
  const { files } = await s.files.list()
  const stored = files.find((f) => f.id === picture)
  expect(stored).toMatchObject({ folder: '報告的圖片', mime: 'image/png' })
  if (!stored) throw new Error('no picture')
  expect((await s.files.content(stored)).status).toBe(200)

  // A second time makes a folder of its own, and undoing it takes the pictures along.
  await s.run('報告.docx', await fixture('report.docx'), { title: '報告' })
  const folders = async () => [...new Set((await s.files.list()).files.map((f) => f.folder))].sort()
  expect(await folders()).toEqual(['', '報告的圖片', '報告的圖片 2'])
  const { changes } = await s.w.ok<{ changes: { id: string }[] }>(s.ann.session, 'history.list_changes', {
    projectId: s.projectId,
  })
  await s.w.ok(s.ann.session, 'history.undo', { projectId: s.projectId, changeId: changes[0]?.id })
  expect(await folders()).toEqual(['', '報告的圖片'])
  s.w.close()
})

test('a document brought in reads the same once the editor has opened it, so opening it is no change', async () => {
  const s = await setup()
  const editor = BlockNoteEditor.create({ links: { isValidLink: () => true } })
  const inline = (block: unknown) => {
    const found: unknown[] = []
    JSON.stringify(block, (key, value) => {
      if (key === 'content' && Array.isArray(value)) found.push(value)
      return value
    })
    return found
  }
  const looks =
    '一般 <u>底線</u> 後面\n\n<span style="color:red">紅</span>字 [壞<u>連</u>結](javascript:alert(1))，好\n'
  const files: [string, string | Uint8Array][] = [
    ['a.md', looks],
    ['a.html', '<p>一般 <u>底線</u> 後面</p><ul><li><u>甲</u>乙</li></ul><table><tr><td><u>丙</u>丁</td></tr></table>'],
    ['r.docx', await fixture('report.docx')],
  ]
  for (const [name, body] of files) {
    const { nodeId } = await s.run(name, body)
    const { blocks } = await s.w.ok<{ blocks: { content: string }[] }>(s.ann.session, 'doc.blocks', {
      projectId: s.projectId,
      nodeId,
    })
    expect(blocks.length).toBeGreaterThan(0)
    for (const { content } of blocks) {
      const stored = JSON.parse(content)
      const node = blockToNode(stored, editor.pmSchema)
      const opened = nodeToBlock(node, node)
      expect(inline(opened), name).toEqual(inline(stored))
    }
  }
  s.w.close()
})

test('a document that opens with its title gives it to the page and does not say it twice', async () => {
  const s = await setup()
  const body = '# 京都 **十日**\n\n## 第一天\n'
  expect((await s.preview('a.md', body)).title).toBe('京都 十日')
  const made = await s.run('a.md', body)
  expect([made.title, await s.doc(made.nodeId)]).toEqual(['京都 十日', '## 第一天\n'])
  const named = await s.run('a.md', body, { title: '別的名字' })
  expect(await s.doc(named.nodeId)).toBe('# 京都 **十日**\n\n## 第一天\n')
  s.w.close()
})

test('Markdown, HTML and plain text become docs with nothing in them that could run', async () => {
  const s = await setup()
  const md = await s.run(
    'a.md',
    '---\ntitle: x\n---\n# 標題\n\n[別頁](./b.md) [壞](javascript:alert(1)) ![圖](img/a.png)\n\n- [x] 完成\n',
  )
  expect(await s.doc(md.nodeId)).toBe('別頁 壞\n\n圖\n\n* [x] 完成\n')
  expect(said(md.lost)).toEqual(['最前面的屬性設定', '不能開的連結，留下文字', '不在檔案裡的圖片'])
  const dated = await s.run('b.md', '20261224. 聖誕夜\n\n- 甲\n')
  expect(await s.doc(dated.nodeId)).toBe('20261224\\. 聖誕夜\n\n* 甲\n')
  const html = await s.run(
    'a.html',
    '<title>t</title><style>p{}</style><script>alert(1)</script><h1 onclick="x()">你好</h1><iframe src="https://x.test"></iframe><p><a href="data:text/html,x">連</a><img src=x onerror=alert(1)></p>',
  )
  expect(await s.doc(html.nodeId)).toBe('連\n')
  const txt = await s.run('a.txt', '第一行\n第二行\n\n*星號* # 不是標題\n')
  expect(await s.doc(txt.nodeId)).toBe('第一行\\\n第二行\n\n\\*星號\\* # 不是標題\n')
  s.w.close()
})

test('what is made goes where it was asked, remembers its file, and undoes in one step', async () => {
  const s = await setup()
  const first = await s.run('一.txt', '一')
  await s.run('三.txt', '三')
  const second = await s.run('二.txt', '二', { afterId: first.nodeId })
  const child = await s.run('子.txt', '子', { parentId: first.nodeId, title: '自己取的' })
  const nodes = await tree(s.w, s.ann, s.projectId)
  const top = nodes.filter((n) => n.parentId === null).sort((a, b) => (a.pos < b.pos ? -1 : 1))
  expect(top.map((n) => n.title)).toEqual(['一', '二', '三'])
  expect(nodes.find((n) => n.id === child.nodeId)).toMatchObject({ parentId: first.nodeId, title: '自己取的' })

  const source = async () =>
    s.w.ok<{ source: { name: string; kept: boolean; fileId: string } | null }>(s.ann.session, 'import.source', {
      projectId: s.projectId,
      nodeId: second.nodeId,
    })
  const { source: from } = await source()
  expect(from).toMatchObject({ name: '二.txt', kept: true })
  await s.files.write('files.delete', { fileIds: [from?.fileId] })
  expect((await source()).source).toMatchObject({ name: '二.txt', kept: false })

  const { changes } = await s.w.ok<{ changes: { id: string; detail?: unknown }[] }>(
    s.ann.session,
    'history.list_changes',
    { projectId: s.projectId },
  )
  expect(JSON.stringify(changes)).toContain('"change":"imported"')
  const made = await s.run('四.csv', 'a,b\n1,2\n')
  const { changes: now } = await s.w.ok<{ changes: { id: string }[] }>(s.ann.session, 'history.list_changes', {
    projectId: s.projectId,
  })
  await s.w.ok(s.ann.session, 'history.undo', { projectId: s.projectId, changeId: now[0]?.id })
  expect((await tree(s.w, s.ann, s.projectId)).some((n) => n.id === made.nodeId)).toBe(false)
  expect((await s.files.list()).files.map((f) => f.name)).toContain('四.csv')
  s.w.close()
})

async function people(s: Awaited<ReturnType<typeof setup>>) {
  const { nodeId } = await s.run('名單.csv', '編號,姓名,金額,到職日\nA1,小明,100,2026-01-01\nA2,小華,200,2026-01-02\n')
  const into = (name: string, body: string, input: object) =>
    s.upload(name, body).then((f) => ({ projectId: s.projectId, nodeId, fileId: f.id, ...input }))
  return { nodeId, into }
}

test('rows go into a database at its end, or change the ones with the same key', async () => {
  const s = await setup()
  const { nodeId, into } = await people(s)
  const csv = '姓名,編號,金額,沒有的欄\n小明,a1,150,x\n小華,A2,200,x\n小美,A3,,x\n,,,\n小美,A3,300,x\n'
  const plan = await s.w.ok(s.ann.session, 'import.preview_rows', await into('更新.csv', csv, { match: '編號' }))
  expect(plan).toMatchObject({
    added: 1,
    updated: 1,
    unchanged: 1,
    mapping: [
      { source: 1, column: '姓名' },
      { source: 2, column: '編號' },
      { source: 3, column: '金額' },
    ],
  })
  const before = await s.rows(nodeId)
  const done = await s.files.write<{ lost: Lost[] }>('import.rows', await into('更新.csv', csv, { match: '編號' }))
  expect(done).toMatchObject({ added: 1, updated: 1, unchanged: 1 })
  expect(said(done.lost)).toEqual(['沒有匯入的欄', '檔案裡重複的列，用最後一筆'])
  const after = await s.rows(nodeId)
  expect(after.rows.map((r) => r.cells)).toEqual([
    { 編號: 'a1', 姓名: '小明', 金額: 150, 到職日: '2026-01-01' },
    { 編號: 'A2', 姓名: '小華', 金額: 200, 到職日: '2026-01-02' },
    { 編號: 'A3', 姓名: '小美', 金額: 300 },
  ])
  expect(after.rows.slice(0, 2).map((r) => r.rowId)).toEqual(before.rows.map((r) => r.rowId))
  const { points } = await s.w.ok<{ points: unknown[] }>(s.ann.session, 'timemachine.list_restore_points', {
    projectId: s.projectId,
  })
  expect(points.length).toBeGreaterThan(0)

  await s.files.write('import.rows', await into('再來.csv', '姓名\n小王\n', {}))
  expect((await s.rows(nodeId)).total).toBe(4)
  s.w.close()
})

test('columns go where the mapping says, and one that fits nothing is refused', async () => {
  const s = await setup()
  const { nodeId, into } = await people(s)
  const mapping = [{ source: 2, column: '姓名' }]
  await s.files.write('import.rows', await into('b.csv', 'x,y\n1,小李\n', { mapping }))
  expect((await s.rows(nodeId)).rows.at(-1)?.cells).toEqual({ 姓名: '小李' })
  const code = async (input: object) => {
    const r = await s.w.invoke(s.ann.session, 'import.preview_rows', input)
    return r.ok ? 'ok' : r.error.code === 'invalid' ? r.error.issues[0]?.path : r.error.code
  }
  const strange = await into('b.csv', 'x,y\n1,2\n', {})
  expect(await s.w.ok(s.ann.session, 'import.preview_rows', strange)).toMatchObject({
    mapping: [],
    added: 0,
    preview: { columns: [{ name: 'x' }, { name: 'y' }] },
  })
  const run = await s.w.invoke(s.ann.session, 'import.rows', { ...strange, basis: await s.files.basis() })
  expect(run.ok ? 'ok' : run.error.code).toBe('invalid')
  expect(await code(await into('b.csv', '姓名\n1\n', { match: '編號' }))).toBe('match')
  expect(await code(await into('b.csv', '姓名\n1\n', { mapping: [{ source: 1, column: '沒有' }] }))).toBe(
    'mapping.0.column',
  )
  s.w.close()
})

test('someone changing a row meanwhile is not written over', async () => {
  const s = await setup()
  const { nodeId, into } = await people(s)
  const input = await into('c.csv', '編號,金額\nA1,999\n', { match: '編號' })
  const { basis } = await s.w.ok<{ basis: number }>(s.ann.session, 'import.preview_rows', input)
  const rowId = (await s.rows(nodeId)).rows[0]?.rowId
  await s.files.write('database.write_rows', { nodeId, rows: [{ rowId, cells: { 金額: 1 } }] })
  const r = await s.w.invoke(s.ann.session, 'import.rows', { ...input, basis })
  expect(r.ok ? 'ok' : r.error.code).toBe('conflict')
  expect((await s.rows(nodeId)).rows[0]?.cells.金額).toBe(1)
  s.w.close()
})

test('nobody imports what they cannot see or where they cannot write', async () => {
  const s = await setup()
  const bob = s.w.user('小波')
  const file = await s.upload('a.csv', 'a,b\n1,2\n')
  const attempt = async (who: TestUser, action: string, extra: object = {}) => {
    const r = await s.w.invoke(who.session, action, { projectId: s.projectId, fileId: file.id, ...extra })
    return r.ok ? 'ok' : r.error.code
  }
  const run = { basis: 0, parentId: null }
  expect([await attempt(bob, 'import.preview'), await attempt(bob, 'import.run', run)]).toEqual([
    'not_found',
    'not_found',
  ])
  s.w.grant(bob, s.projectId, 'view', s.ann)
  expect([await attempt(bob, 'import.preview'), await attempt(bob, 'import.run', run)]).toEqual([
    'forbidden',
    'forbidden',
  ])
  expect(await attempt(s.ann, 'import.run', { ...run, parentId: s.w.unknownNodeId() })).toBe('not_found')
  // A file of another project is not there either.
  const other = await s.w.createProject(s.ann, '別的')
  const r = await s.w.invoke(s.ann.session, 'import.preview', { projectId: other, fileId: file.id })
  expect(r.ok ? 'ok' : r.error.code).toBe('not_found')
  s.w.close()
})

test('an agent previews and imports with its tools', async () => {
  const s = await setup()
  const file = await s.upload('a.csv', '名稱,數量\n蘋果,3\n')
  const agent = s.w.agent(s.ann, 'Rakazo')
  const mcp = await s.w.mcp(s.w.agentSession(agent))
  const seen = await mcp.call('preview_import', { projectId: s.projectId, fileId: file.id })
  expect(seen).toMatchObject({ isError: false })
  const { basis } = (JSON.parse(seen.text) as { value: { basis: number } }).value
  const input = { projectId: s.projectId, basis, fileId: file.id, parentId: null, reason: '使用者要匯入' }
  const made = await mcp.call('import_file', input)
  expect(made).toMatchObject({ isError: false })
  expect(made.text).toContain('"kind":"database"')
  await mcp.close()
  s.w.close()
})

/** Changes what a ZIP says one of its files unpacks to. */
function lying(zip: Uint8Array, size: number): Uint8Array {
  const out = zip.slice()
  const view = new DataView(out.buffer)
  for (let i = 0; i < out.length - 4; i++)
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size, true)
  return out
}

test('files that are broken, locked, too large or not what they say are refused in words, and nothing is left behind', async () => {
  const s = await setup()
  const plan = await fixture('plan.xlsx')
  const old = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(600)])
  expect(await s.refused('舊.xls', old)).toContain('有密碼，或是舊版')
  expect(await s.refused('假.xlsx', '這不是 Excel')).toContain('這種檔案不能匯入')
  expect(await s.refused('圖.png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toContain('不能匯入')
  expect(await s.refused('斷.xlsx', plan.slice(0, plan.length - 400))).not.toBe('ok')
  expect(await s.refused('半個.xlsx', plan.slice(0, 3000))).toContain('損毀')
  expect(await s.refused('炸彈.xlsx', lying(plan, 0x7fffffff))).toContain('太大')
  expect(await s.refused('空.csv', '')).toContain('沒有內容')
  expect(await s.refused('空.txt', ' \n\n ')).toContain('沒有內容')
  const nodes = await tree(s.w, s.ann, s.projectId)
  expect(nodes).toEqual([])
  s.w.close()
})

test('a workbook that claims a huge area costs only what is in it', async () => {
  const s = await setup()
  const claims = (xml: string) =>
    xml
      .replace(/<dimension[^>]*>/, '<dimension ref="A1:XFD1048576"/>')
      .replace(/<cols>.*<\/cols>/s, '<cols><col min="1" max="16384" width="9" style="1" customWidth="1"/></cols>')
      .replace(/<mergeCells.*<\/mergeCells>/s, '<mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>')
  const started = performance.now()
  const answer = await s.refused('大.xlsx', await edited(firstSheet, claims))
  expect(performance.now() - started).toBeLessThan(20_000)
  expect(answer).toBeString()
  const far = await edited(firstSheet, (xml) =>
    xml.replace('</sheetData>', '<row r="1048576"><c r="XFD1048576"><v>1</v></c></row></sheetData>'),
  )
  expect(await s.refused('遠.xlsx', far)).toContain('太大')
  s.w.close()
})

test('names from a file that mean something to JavaScript are only names', async () => {
  const s = await setup()
  const csv = '__proto__,constructor,toString\n甲,乙,丙\n甲,乙,丙\n甲,乙,丙\n甲,乙,丙\n'
  const made = await s.run('a.csv', csv)
  const { rows } = await s.rows(made.nodeId)
  expect(Object.values(rows[0]?.cells ?? {}).length).toBeGreaterThanOrEqual(2)
  expect(({} as { 甲?: unknown }).甲).toBeUndefined()
  s.w.close()
})

test('an answer names the first rows that changed and counts the rest', async () => {
  const s = await setup()
  const rows = Array.from({ length: 1000 }, (_, i) => `${i},${i}`).join('\n')
  const file = await s.upload('a.csv', `甲,乙\n${rows}\n`)
  const basis = await s.files.basis()
  const input = { projectId: s.projectId, fileId: file.id, basis, parentId: null }
  const r = await s.w.invoke(s.ann.session, 'import.run', input)
  if (!r.ok) throw new Error(r.error.message)
  expect(r.change?.total).toBeGreaterThan(1000)
  expect(r.change?.rows).toHaveLength(200)
  s.w.close()
})

describe('a workbook with several worksheets', () => {
  const book = async () => {
    const b = new ExcelJS.Workbook()
    b.addWorksheet('景點').addRows([
      ['名稱', '門票'],
      ['清水寺', 500],
      ['嵐山', 0],
    ])
    b.addWorksheet('美食').addRows([['店名'], ['錦市場']])
    b.addWorksheet('選單', { state: 'hidden' }).addRows([['分類'], ['藏起來的']])
    b.addWorksheet('空的')
    return new Uint8Array(await b.xlsx.writeBuffer())
  }
  const tablesOf = async (s: Awaited<ReturnType<typeof setup>>, nodeId: string) => {
    const { databases } = await s.w.ok<{
      databases: { nodeId: string; tables: { table: string; rows: number; columns: { name: string }[] }[] }[]
    }>(s.ann.session, 'database.tables', { projectId: s.projectId })
    const found = databases.find((d) => d.nodeId === nodeId)?.tables ?? []
    return found.map((t) => [t.table, t.rows, t.columns.map((c) => c.name)])
  }

  test('becomes one database with a table for each that is shown and has something', async () => {
    const s = await setup()
    const made = await s.run('京都.xlsx', await book(), { into: 'database' })
    expect(made).toMatchObject({ title: '京都', amount: 3 })
    expect(await tablesOf(s, made.nodeId)).toEqual([
      ['景點', 2, ['名稱', '門票']],
      ['美食', 1, ['店名']],
    ])
    const only = await s.run('京都.xlsx', await book(), { into: 'database', tables: [{ tab: '選單', name: '分類' }] })
    expect(await tablesOf(s, only.nodeId)).toEqual([['分類', 1, ['分類']]])
    s.w.close()
  })

  test('rows go into the table that had the name when the caller looked, or nowhere', async () => {
    const s = await setup()
    const { projectId } = s
    const { nodeId } = await s.run('花費.csv', '名稱\n午餐\n', { into: 'database' })
    const tables = (ops: object[]) => s.files.write('database.change_tables', { nodeId, ops })
    const [[first = ''] = []] = await tablesOf(s, nodeId)
    await tables([{ op: 'add', name: '訂單' }])
    const file = await s.upload('更多.csv', '名稱\n蘋果\n')
    const { basis } = await s.w.ok<{ basis: number }>(s.ann.session, 'projects.get', { projectId })
    await tables([{ op: 'rename', table: '訂單', name: '舊訂單' }])
    await tables([{ op: 'rename', table: first, name: '訂單' }])
    const input = { projectId, nodeId, fileId: file.id, intoTable: '訂單' }
    const r = await s.w.invoke(s.ann.session, 'import.rows', { ...input, basis })
    expect(r.ok ? 'ok' : r.error.code).toBe('conflict')
    expect((await tablesOf(s, nodeId)).map(([name, n]) => [name, n])).toEqual([
      ['訂單', 1],
      ['舊訂單', 0],
    ])
    expect(await s.files.write('import.rows', { nodeId, fileId: file.id, intoTable: '訂單' })).toMatchObject({
      added: 1,
    })
    s.w.close()
  })

  test('goes into a database that is there as tables of its own, all in one change, or as rows of one of them', async () => {
    const s = await setup()
    const made = await s.run('京都.xlsx', await book(), { into: 'database' })
    const file = await s.upload('更多.xlsx', await book())
    const at = { nodeId: made.nodeId, fileId: file.id }
    const added = await s.files.write<{ tables: { table: string; rows: number }[] }>('import.tables', at)
    expect(added.tables.map((t) => [t.table, t.rows])).toEqual([
      ['景點 2', 2],
      ['美食 2', 1],
    ])
    const { changes } = await s.w.ok<{ changes: { id: string; detail: unknown }[] }>(
      s.ann.session,
      'history.list_changes',
      { projectId: s.projectId, limit: 1 },
    )
    expect(changes[0]?.detail).toMatchObject({
      change: 'database_tables',
      structure: [expect.stringContaining('景點 2'), expect.stringContaining('美食 2')],
    })
    await s.w.ok(s.ann.session, 'history.undo', { projectId: s.projectId, changeId: changes[0]?.id })
    expect((await tablesOf(s, made.nodeId)).map(([name]) => name)).toEqual(['景點', '美食'])

    const taken = await s.w.invoke(s.ann.session, 'import.tables', {
      ...{ projectId: s.projectId, basis: 1000, ...at },
      tables: [{ tab: '美食', name: '景點' }],
    })
    expect(taken.ok ? 'ok' : taken.error.code).toBe('invalid')

    // With several tables the rows need one said.
    const unsaid = await s.w.invoke(s.ann.session, 'import.preview_rows', { projectId: s.projectId, ...at })
    expect(JSON.stringify(unsaid)).toContain('景點、美食')
    const rows = { ...at, table: { tab: '美食' }, intoTable: '美食' }
    expect(await s.files.write('import.rows', rows)).toMatchObject({ added: 1 })
    expect((await tablesOf(s, made.nodeId)).map(([name, n]) => [name, n])).toEqual([
      ['景點', 2],
      ['美食', 2],
    ])
    s.w.close()
  })
})
