import { afterEach, describe, expect, test } from 'bun:test'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { newId } from '../core/ids'
import { openDb } from '../store/sqlite'
import { createNode } from '../testing/apps'
import { filesClient } from '../testing/files'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { defuse } from './csv'
import { exportName } from './filename'
import type { Lost } from './shape'
import { tabNames, writeTableXlsx } from './table'

afterEach(cleanupTempDirs)

type Exported = { url: string; name: string; mime: string; size: number; lost: Lost[] }
type Json = Record<string, unknown>
/** The same person in every test, for whom files are read and written in one process of each kind. */
const annId = newId.user()

async function setup() {
  const w = createWorld()
  const ann = w.user('小安', { id: annId })
  const projectId = await w.createProject(ann)
  const files = filesClient(w, ann, projectId)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const s = {
    w,
    ann,
    projectId,
    files,
    basis,
    write: async <T>(action: string, input: object) =>
      w.ok<T>(ann.session, action, { projectId, basis: await basis(), ...input }),
    async node(kind: 'database' | 'doc', title: string) {
      return (await s.write<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
    },
    async bring(name: string, bytes: Uint8Array, input: object = {}) {
      const f = await files.upload(name, bytes)
      return (await files.write<{ nodeId: string }>('import.run', { fileId: f.id, parentId: null, ...input })).nodeId
    },
    async export(nodeId: string, format: string, input: object = {}) {
      const out = await w.ok<Exported>(ann.session, 'export.run', { projectId, nodeId, format, ...input })
      const res = await files.curl(out.url)
      expect(res.status).toBe(200)
      return { ...out, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers }
    },
    async markdown(nodeId: string) {
      return (await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId, nodeId })).markdown
    },
    async table(nodeId: string) {
      const r = await w.ok<{ columns: { name: string; type: string }[]; rows: { cells: Json }[] }>(
        ann.session,
        'database.query',
        { projectId, nodeId, limit: 500 },
      )
      return { columns: r.columns.map((c) => [c.name, c.type]), rows: r.rows.map((x) => x.cells) }
    },
  }
  return s
}

const said = (lost: readonly Lost[]) => lost.map((l) => l.what)
const text = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)

describe('a database', () => {
  test('text stays text, odd table names become ones Excel opens, and what a cell cannot hold is dropped', async () => {
    const out = join(tempDir('aina-export'), 'odd.xlsx')
    const names = ['a/b:c*d?e[f]g\\h', 'a_b_c_d_e_f_g_h', '長'.repeat(40)]
    const columns = ['1', '2', '3', '4', '5'].map((id) => ({ id, name: id, type: 'text' as const, options: [] }))
    const file = createWriteStream(out)
    const lost = await writeTableXlsx(
      file,
      names.map((name, i) => ({ name, columns, widths: {}, rows: i === 0 ? 1 : 0 })),
      [{ 1: '=HYPERLINK(1)', 2: 'a\u0001b\ud800', 3: 'x'.repeat(33_000), 4: '__proto__', 5: '00123' }],
    )
    await new Promise<void>((done) => file.end(() => done()))
    const read = new ExcelJS.Workbook()
    await read.xlsx.readFile(out)
    const [a, b, c] = read.worksheets
    expect([a?.name, b?.name, c?.name]).toEqual(['a_b_c_d_e_f_g_h', 'a_b_c_d_e_f_g_h (2)', '長'.repeat(31)])
    expect(a?.getCell('A2').type).toBe(ExcelJS.ValueType.String)
    expect(a?.getCell('B2').value).toBe('ab\uFFFD')
    expect(String(a?.getCell('C2').value).length).toBe(32_767)
    expect(a?.getCell('D2').value).toBe('__proto__')
    expect(a?.getCell('E2').value).toBe('00123')
    expect(said(lost)).toContain('為了讓 Excel 打得開而改名的工作表')
    expect(said(lost)).toContain('拿掉了檔案格式放不下的控制字元')
  })

  test('writes linked rows and files by name, and takes the names back in', async () => {
    const s = await setup()
    const places = await s.node('database', '景點')
    const rows = (...names: string[]) => names.map((名稱) => ({ cells: { 名稱 } }))
    await s.write('database.write_rows', { nodeId: places, rows: rows('清水寺', '嵐山', '同名', '同名') })
    await s.files.upload('收據.pdf', 'x')
    const costs = await s.node('database', '開銷')
    const columns = [
      { op: 'add', name: '地點', type: 'relation', database: '景點' },
      { op: 'add', name: '單據', type: 'file' },
      { op: 'delete', column: '日期' },
      { op: 'delete', column: '類別' },
    ]
    await s.write('database.change_schema', { nodeId: costs, ops: columns })
    const cells = { 名稱: '門票', 地點: ['清水寺', '嵐山'], 單據: '收據.pdf' }
    await s.write('database.write_rows', { nodeId: costs, rows: [{ cells }, { cells: { 名稱: '茶' } }] })
    const out = await s.export(costs, 'csv')
    const csv = '\uFEFF名稱,地點,單據\r\n門票,清水寺、嵐山,收據.pdf\r\n茶,,\r\n'
    expect(text(out.bytes)).toBe(csv)
    // Relations of other tables stay out of the file.
    expect(text((await s.export(places, 'csv')).bytes)).toStartWith('\uFEFF名稱,日期,類別\r\n')
    const book = await s.bring('開銷.xlsx', (await s.export(costs, 'xlsx')).bytes, { into: 'database' })
    expect((await s.table(book)).rows[0]).toMatchObject({ 地點: '清水寺、嵐山', 單據: '收據.pdf' })

    const more = `${csv}拉麵,嵐山、錦市場,\r\n紀念品,同名,沒有.pdf\r\n`
    const file = await s.files.upload('更多.csv', more)
    const done = await s.write<{ lost: Lost[] }>('import.rows', { nodeId: costs, fileId: file.id, match: '名稱' })
    expect(done).toMatchObject({ added: 2, updated: 0, unchanged: 2 })
    expect(done.lost.map((l) => [l.what, l.where])).toEqual([
      ['「地點」找不到同名的列或檔案', ['4：錦市場']],
      ['「地點」有好幾個同名的列或檔案，不知道是哪一個', ['5：同名']],
      ['「單據」找不到同名的列或檔案', ['5：沒有.pdf']],
    ])
    const again = await s.export(costs, 'csv')
    expect(text(again.bytes)).toBe(`${csv}拉麵,嵐山,\r\n紀念品,,\r\n`)
  })

  const csv =
    '名稱,金額,到期,完成,分類,標籤,網址\n=1+1,"1,200",2026-04-01,是,甲,"紅,藍",https://example.com\n-12,-3.5,2026-04-15 09:30,否,乙,藍,\n,,,,,,\n__proto__,0,1850-01-01,,甲,,\n'
  const columns = ['text', 'number', 'date', 'bool', 'select', 'multi', 'url'].map((type, i) => ({
    source: i + 1,
    name: ['__proto__', '金額', '到期', '完成', '分類', '標籤', '網址'][i],
    type,
  }))

  test('xlsx has real numbers, dates and booleans, and comes back the same', async () => {
    const s = await setup()
    const id = await s.bring('清單.csv', new TextEncoder().encode(csv), { tables: [{ columns }] })
    const before = await s.table(id)
    const out = await s.export(id, 'xlsx')
    const read = new ExcelJS.Workbook()
    await read.xlsx.load(out.bytes.buffer)
    const row = read.worksheets[0]?.getRow(2)
    expect([1, 2, 3, 4].map((c) => row?.getCell(c).type)).toEqual([
      ExcelJS.ValueType.String,
      ExcelJS.ValueType.Number,
      ExcelJS.ValueType.Date,
      ExcelJS.ValueType.Boolean,
    ])
    const again = await s.bring('清單2.xlsx', out.bytes, { into: 'database', tables: [{ columns }] })
    const after = await s.table(again)
    expect(after.columns).toEqual(before.columns)
    expect(after.rows).toEqual(before.rows)
    s.w.close()
  })

  test('csv defuses text and leaves numbers, and the current view filters, sorts and hides', async () => {
    const s = await setup()
    const id = await s.bring('清單.csv', new TextEncoder().encode(csv), { tables: [{ columns }] })
    const all = text((await s.export(id, 'csv')).bytes).split('\r\n')
    expect(all[0]).toBe('\uFEFF__proto__,金額,到期,完成,分類,標籤,網址')
    expect(all[1]).toBe("'=1+1,1200,2026-04-01,TRUE,甲,紅、藍,https://example.com")
    expect(all[2]).toBe('-12,-3.5,2026-04-15 09:30,FALSE,乙,藍,')
    const { columns: has } = await s.w.ok<{ columns: { id: string; name: string }[] }>(
      s.ann.session,
      'database.query',
      {
        projectId: s.projectId,
        nodeId: id,
      },
    )
    const of = (name: string) => has.find((c) => c.name === name)?.id ?? name
    await s.write('database.change_view', {
      nodeId: id,
      change: { op: 'set' },
      config: {
        filters: [{ column: of('金額'), op: 'not_empty' }],
        sorts: [{ column: of('金額'), desc: false }],
        hidden: ['網址', '標籤', '到期', '完成'].map(of),
      },
    })
    const view = text((await s.export(id, 'csv', { currentView: true })).bytes).split('\r\n')
    expect(view).toEqual(['\uFEFF__proto__,金額,分類', '-12,-3.5,乙', '__proto__,0,甲', "'=1+1,1200,甲", ''])
    s.w.close()
  })
})

test('a database with several tables is one workbook with a sheet for each, or one table by itself', async () => {
  const s = await setup()
  const id = await s.node('database', '京都')
  const add = (name: string, column: string) => ({ op: 'add', name, columns: [{ name: column, type: 'text' }] })
  await s.write('database.change_tables', {
    nodeId: id,
    ops: [{ op: 'rename', table: '資料表 1', name: '景點' }, add('美食', '店名'), add('交通/票', '路線')],
  })
  for (const [table, cells] of [
    ['景點', { 名稱: '清水寺' }],
    ['美食', { 店名: '錦市場' }],
  ] as const) {
    await s.write('database.write_rows', { nodeId: id, table, rows: [{ cells }] })
  }
  const all = await s.export(id, 'xlsx')
  expect(all.name).toBe('京都.xlsx')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(all.bytes.buffer)
  expect(book.worksheets.map((w) => [w.name, w.getCell('A1').text, w.getCell('A2').text])).toEqual([
    ['景點', '名稱', '清水寺'],
    ['美食', '店名', '錦市場'],
    ['交通_票', '路線', ''],
  ])
  const back = await s.bring('京都.xlsx', all.bytes, { into: 'database' })
  const { tables } = await s.w.ok<{ tables: { name: string }[] }>(s.ann.session, 'database.table_names', {
    ...{ projectId: s.projectId, nodeId: back },
  })
  expect(tables.map((t) => t.name)).toEqual(['景點', '美食', '交通_票'])

  const one = await s.export(id, 'csv', { table: '美食' })
  expect([one.name, text(one.bytes)]).toEqual(['京都 - 美食.csv', '\uFEFF店名\r\n錦市場\r\n'])
  // A CSV file holds one table: how many were left out is said.
  const first = await s.export(id, 'csv')
  expect(text(first.bytes)).toStartWith('\uFEFF名稱')
  expect(first.lost).toContainEqual(expect.objectContaining({ what: '沒有放進這個檔案的其他資料表', count: 2 }))
  // A view is of one table.
  const unsaid = await s.w.invoke(s.ann.session, 'export.run', {
    ...{ projectId: s.projectId, nodeId: id, format: 'xlsx', currentView: true },
  })
  expect(JSON.stringify(unsaid)).toContain('景點、美食、交通/票')
  s.w.close()
})

const png = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEElEQVR4nGP4z8DwnwEIAA0GAf9d0LlPAAAAAElFTkSuQmCC'),
  (c) => c.charCodeAt(0),
)

describe('a document', () => {
  const body = [
    '# 行程',
    '第一段有**粗體**、*斜體*、~~刪掉~~、`code` 和[連結](https://example.com/a_b)。',
    '## 清單',
    '* 一\n  * 一之一\n* 二',
    '1. 甲\n2. 乙\n   1. 乙一',
    '* [x] 訂機票\n* [ ] 訂飯店',
    '> 引言',
    '| 天 | 地點 |\n| --- | --- |\n| 1 | 京都 |',
    '```ts\nconst a = 1\nconst b = 2\n```',
  ].join('\n\n')

  async function made() {
    const s = await setup()
    const picture = await s.files.upload('地圖 (1).png', png)
    const id = await s.node('doc', '京都')
    await s.write('doc.insert_blocks', { nodeId: id, afterBlockId: null, markdown: body })
    return { s, id, picture }
  }

  test('Markdown comes back as it was', async () => {
    const { s, id } = await made()
    const out = await s.export(id, 'md')
    expect(out.name).toBe('京都.md')
    const again = await s.bring('again.md', out.bytes, { title: '再一次' })
    expect(await s.markdown(again)).toBe(await s.markdown(id))
    s.w.close()
  })

  test('with a picture, Markdown is a zip of the file and its pictures', async () => {
    const { s, id, picture } = await made()
    const budget = await s.node('database', '預算表')
    await s.write('doc.insert_blocks', {
      nodeId: id,
      afterBlockId: null,
      markdown: `![地圖](aina://file/${picture.id}/1)\n\n![預算表](aina://database/${budget})`,
    })
    const out = await s.export(id, 'md')
    expect(out.name).toBe('京都.zip')
    const zip = await JSZip.loadAsync(out.bytes)
    expect(
      Object.keys(zip.files)
        .filter((n) => !n.endsWith('/'))
        .sort(),
    ).toEqual(['images/地圖 (1).png', '京都.md'])
    const md = (await zip.file('京都.md')?.async('string')) ?? ''
    expect(md).toContain('](images/%E5%9C%B0%E5%9C%96%20%281%29.png)')
    expect(md).toContain('### 預算表')
    expect(md).not.toContain('aina://')
    expect(await zip.file('images/地圖 (1).png')?.async('uint8array')).toEqual(png)
    s.w.close()
  })

  test('Word keeps headings, lists, tables, links and the picture', async () => {
    const { s, id, picture } = await made()
    await s.write('doc.insert_blocks', {
      nodeId: id,
      afterBlockId: null,
      markdown: `![地圖](aina://file/${picture.id}/1)`,
    })
    const out = await s.export(id, 'docx')
    const zip = await JSZip.loadAsync(out.bytes)
    expect(Object.keys(zip.files).some((n) => /^word\/media\/.*\.png$/.test(n))).toBe(true)
    const again = await s.bring('again.docx', out.bytes)
    const md = await s.markdown(again)
    for (const line of [
      '# 行程',
      '**粗體**',
      '*斜體*',
      '~~刪掉~~',
      '[連結](https://example.com/a_b)',
      '## 清單',
      '* 一\n  * 一之一\n* 二',
      '1. 甲\n2. 乙\n   1. 乙一',
      '| 天',
      '京都',
      'const a = 1',
      '引言',
      '☑ 訂機票',
      '☐ 訂飯店',
      'aina://file/',
    ]) {
      expect(md).toContain(line)
    }
    s.w.close()
  })

  test('a deleted picture and control characters do not break the file', async () => {
    const { s, id, picture } = await made()
    await s.write('doc.insert_blocks', {
      nodeId: id,
      afterBlockId: null,
      markdown: `![地圖](aina://file/${picture.id}/1)`,
    })
    await s.files.write('files.delete', { fileIds: [picture.id] })
    const out = await s.export(id, 'docx')
    expect(said(out.lost)).toEqual(['檔案庫裡已經找不到的圖片'])
    s.w.close()
  })
})

describe('who may', () => {
  test('a viewer may export; an outsider gets not_found; an address stops working when access does', async () => {
    const s = await setup()
    const id = await s.node('doc', '筆記')
    const bob = s.w.user('阿寶')
    const input = { projectId: s.projectId, nodeId: id, format: 'md' }
    expect(await s.w.invoke(bob.session, 'export.run', input)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
    s.w.grant(bob, s.projectId, 'view', s.ann)
    const out = await s.w.ok<Exported>(bob.session, 'export.run', input)
    expect((await s.files.curl(out.url)).status).toBe(200)
    expect((await s.files.curl(`${out.url}x`)).status).toBe(404)
    expect(await s.w.invoke(bob.session, 'export.save', { ...input, basis: await s.basis() })).toMatchObject({
      ok: false,
    })
    await s.w.ok(s.ann.session, 'members.remove', { projectId: s.projectId, userId: bob.id })
    expect((await s.files.curl(out.url)).status).toBe(404)
    s.w.close()
  })

  test('an agent’s address dies when the project is made private, and a deleted or hidden node is gone for it', async () => {
    const s = await setup()
    const id = await s.node('doc', '筆記')
    const agent = s.w.agent(s.ann, 'Rakazo')
    const session = s.w.agentSession(agent)
    const input = { projectId: s.projectId, nodeId: id, format: 'md' }
    const out = await s.w.ok<Exported>(session, 'export.run', input)
    s.w.hide(s.ann, s.projectId, id)
    expect((await s.files.curl(out.url)).status).toBe(404)
    expect(await s.w.invoke(session, 'export.run', input)).toMatchObject({ ok: false, error: { code: 'not_found' } })
    const second = await s.node('doc', '二')
    const link = await s.w.ok<Exported>(session, 'export.run', { ...input, nodeId: second })
    expect((await s.files.curl(link.url)).status).toBe(200)
    s.w.letAgents(s.ann, s.projectId, 'private')
    expect((await s.files.curl(link.url)).status).toBe(404)
    s.w.letAgents(s.ann, s.projectId, 'read')
    expect((await s.files.curl(link.url)).status).toBe(200)
    await s.write('tree.delete_node', { nodeId: second })
    expect((await s.files.curl(link.url)).status).toBe(404)
    s.w.close()
  })

  test('saving lists a new file every time and never a new version of one that is there', async () => {
    const s = await setup()
    const id = await s.node('doc', '筆記')
    await s.files.upload('筆記.md', '我自己放的', '匯出')
    const first = await s.write<{ file: { name: string; folder: string; version: number } }>('export.save', {
      nodeId: id,
      format: 'md',
    })
    expect(first.file).toMatchObject({ name: '筆記 (2).md', folder: '匯出', version: 1 })
    s.w.close()
  })

  test('an app that had the folder before its name was kept does not get what is exported', async () => {
    const s = await setup()
    const id = await s.node('doc', 'Notes')
    const app = await createNode(s.w, s.ann.session, s.projectId, 'app', 'Exports')
    const db = openDb(join(s.w.dir, 'projects', s.projectId, 'data.db'))
    db.run("INSERT INTO _aina_app_folders (folder_id, node_id, folder, _rev) VALUES ('old', ?, 'Exports', 1)", [app])
    db.close()
    await s.w.ok(s.ann.session, 'account.update_profile', { displayName: 'Ann', timezone: 'UTC', language: 'en' })
    const saved = await s.write<{ file: { folder: string } }>('export.save', { nodeId: id, format: 'md' })
    expect(saved.file.folder).toBe('Exports (2)')
    s.w.close()
  })
})

test('file names, leading characters and worksheet names', () => {
  expect(exportName('a/b\\c:d*e?"f<g>h|i', 'xlsx')).toBe('a_b_c_d_e__f_g_h_i.xlsx')
  expect(exportName('..', 'md')).toBe('_.md')
  expect(new TextEncoder().encode(exportName('長'.repeat(200), 'docx')).length).toBeLessThanOrEqual(205)
  expect(['=a', '+1', '-1+1', '@x', '\r=1', '-5', '-0.5', 'a=1'].map(defuse)).toEqual([
    "'=a",
    "'+1",
    "'-1+1",
    "'@x",
    "'\r=1",
    '-5',
    '-0.5',
    'a=1',
  ])
  expect(tabNames(['History', "'x'", '', 'X'])).toEqual(['History (2)', 'x', '工作表', 'X (2)'])
})
