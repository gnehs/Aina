import { afterEach, describe, expect, test } from 'bun:test'
import { maxLinks } from '../actions/view-links'
import type { SiteOptions } from '../app'
import { visitorOf } from '../auth/view-links'
import type { Session } from '../core/actor'
import { parseTrustedProxies } from '../core/client-address'
import type { NodeId, ProjectId } from '../core/ids'
import type { Visitor } from '../core/visitor'
import { actions, visitorReads } from '../registry'
import { filesClient, putFiles } from '../testing/files'
import { sheetWorld } from '../testing/sheet'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, everyChange, type World } from '../testing/world'
import { createGuestBudget, type GuestPolicy, guestAnswers, guestPolicy } from './guest-budget'

afterEach(cleanupTempDirs)

const site = 'http://localhost:3000'
type Link = { id: string; nodeId: string | null; page: { title: string } | null; library: boolean; url: string }
type Shared = {
  projectId: ProjectId
  root: string | null
  name: string
  library: boolean
  tree: { id: string; parentId: string | null; title: string }[]
}

const post = (w: World, path: string, body: unknown, headers: Record<string, string> = {}, app = w.aina.http()) =>
  app.request(`${site}${path}`, {
    method: 'POST',
    headers: { origin: site, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

/** A browser with no login that opened a link. */
async function visit(w: World, url: string, app = w.aina.http()) {
  const res = await post(w, '/api/shared/open', { secret: url.split('#')[1] }, {}, app)
  if (res.status !== 200) return null
  const { value } = (await res.json()) as { value: { linkId: string; shared: Shared } }
  const cookie = res.headers.get('set-cookie') ?? ''
  const at = `/api/shared/${value.linkId}`
  const call = async (action: string, input: object) => {
    const r = await post(w, `${at}/actions/${action}`, input, { cookie: cookie.split(';')[0] ?? '' }, app)
    return { status: r.status, body: await r.text(), headers: r.headers }
  }
  return {
    ...value,
    cookie,
    call,
    file: (f: { id: string }, version: number) =>
      app.request(`${site}${at}/files/${f.id}/${version}`, { headers: { cookie: cookie.split(';')[0] ?? '' } }),
  }
}
type Guest = NonNullable<Awaited<ReturnType<typeof visit>>>
const opened = async (w: World, url: string): Promise<Guest> => {
  const g = await visit(w, url)
  if (!g) throw new Error('the link does not open')
  return g
}

/** Enough of one that the library takes it for a picture. */
const gif = (words: string) => `GIF89a${words}`
const picture = (id: string, fileId: string) => ({
  ...{ id, type: 'image', children: [] },
  props: {
    ...{ textAlignment: 'left', backgroundColor: 'default', name: '', caption: '' },
    url: `aina://file/${fileId}/1`,
  },
})

/**
 * 行程 is what gets shared: under it 花費, with a relation to the secret 名單 and a file, and 預算. Everything
 * whose name starts with 秘密 is outside, and so is who made what.
 */
async function trip(options: SiteOptions = {}) {
  const w = createWorld(undefined, options)
  const ann = w.user('擁有者小安')
  const ming = w.user('成員小明')
  const p = await w.createProject(ann, '秘密專案')
  w.grant(ming, p, 'develop', ann)
  const files = filesClient(w, ming, p)
  const write = async <T = unknown>(action: string, input: object, who: Session = ming.session) => {
    const { basis } = await w.ok<{ basis: number }>(who, 'projects.get', { projectId: p })
    return w.ok<T>(who, action, { projectId: p, basis, ...input })
  }
  const node = async (title: string, kind: string, parentId: string | null = null) =>
    (await write<{ id: NodeId }>('tree.create_node', { parentId, kind, title })).id

  const folder = await node('秘密上層', 'doc')
  const doc = await node('行程', 'doc', folder)
  const costs = await node('花費', 'database', doc)
  const sheet = await node('預算', 'sheet', doc)
  const app = await node('分帳', 'app', doc)
  const people = await node('秘密名單', 'database')
  const plan = await node('秘密試算', 'sheet')

  const photo = await files.upload('照片.png', gif('第一版的照片'), '秘密資料夾')
  await files.write('files.tag', { fileIds: [photo.id], add: ['秘密標籤'] })
  const receipt = await files.upload('收據.pdf', '收據內容', '秘密資料夾')
  const other = await files.upload('秘密合約.pdf', '合約內容')
  const trashed = await files.upload('秘密舊檔.pdf', '舊檔內容')
  await files.write('files.delete', { fileIds: [trashed.id] })

  const blocks = [
    picture('a1', photo.id),
    { id: 'a2', type: 'embed', props: { kind: 'sheet', target: plan, view: '' }, children: [] },
  ]
  const before = await w.ok<{ basis: number; blocks: { id: string }[] }>(ann.session, 'doc.blocks', {
    ...{ projectId: p, nodeId: doc },
  })
  await write('doc.put_blocks', {
    nodeId: doc,
    deletes: before.blocks.map((b) => b.id),
    puts: blocks.map((b, i) => ({ blockId: b.id, after: blocks[i - 1]?.id ?? null, content: JSON.stringify(b) })),
  })

  await write('database.write_rows', { nodeId: people, rows: [{ cells: { 名稱: '秘密人物' } }] })
  const ops = [
    { op: 'add', name: '付款人', type: 'relation', database: '秘密名單' },
    { op: 'add', name: '單據', type: 'file' },
  ]
  await write('database.change_schema', { nodeId: costs, ops })
  const cells = { 名稱: '早餐', 付款人: ['秘密人物'], 單據: [`${receipt.name} (${receipt.id})`] }
  await write('database.write_rows', { nodeId: costs, rows: [{ cells }] })
  const back = [{ op: 'add', name: '秘密用途', type: 'relation', database: '花費' }]
  await write('database.change_schema', { nodeId: people, ops: back })

  const links = async () => (await w.ok<{ links: Link[] }>(ann.session, 'links.list', { projectId: p })).links
  const share = async (nodeId: string | null, library = false) => {
    const r = await w.ok<{ links: Link[] }>(ann.session, 'links.open', { projectId: p, nodeId, library })
    const link = r.links.find((l) => l.nodeId === nodeId)
    if (!link) throw new Error('no link')
    return link
  }
  const close = (id: string) => w.ok(ann.session, 'links.close', { projectId: p, linkId: id })
  return {
    ...{ w, ann, ming, p, files, write, node, links, share, close },
    ...{ folder, doc, costs, sheet, app, people, plan, photo, receipt, other, trashed },
  }
}
type Trip = Awaited<ReturnType<typeof trip>>

const { link: forGuests } = visitorReads

/** Every answer a guest can get: each action on each node there is, and the files by each version. */
async function everything(t: Trip, g: Guest): Promise<string> {
  const nodes = [t.folder, t.doc, t.costs, t.sheet, t.app, t.people, t.plan, t.w.unknownNodeId()]
  const said = [JSON.stringify(g.shared)]
  for (const [name, read] of forGuests) {
    for (const nodeId of nodes) {
      const wanted = 'nodeId' in read.input.shape ? { nodeId } : {}
      said.push((await g.call(name, { projectId: t.p, ...wanted })).body)
    }
  }
  said.push((await g.call('files.list', { projectId: t.p, deleted: true })).body)
  for (const f of [t.photo, t.receipt, t.other, t.trashed])
    for (const v of [1, 2]) {
      const res = await g.file(f, v)
      said.push(await res.text(), decodeURIComponent(res.headers.get('content-disposition') ?? ''))
    }
  return said.join('\n')
}

describe('who a guest is', () => {
  test('the whole list of what someone with a link may call', () => {
    expect([...forGuests.keys()].sort()).toEqual([
      'database.rows',
      'database.table_names',
      'doc.blocks',
      'files.list',
      'shared.get',
      'sheet.load',
      'sheet.version',
    ])
  })

  test('every other action answers like one that does not exist, whatever is sent', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(null, true)).url)
    const none = await g.call('no.such_action', {})
    expect(none.status).toBe(404)
    for (const a of actions.filter((x) => !forGuests.has(x.name))) {
      const { status, body } = await g.call(a.name, { ...(a.example as object), projectId: t.p })
      expect([a.name, status, body]).toEqual([a.name, 404, none.body])
    }
    t.w.close()
  })

  test('they are no session, so nothing that takes one can be used with them, and the gate only lets them look', async () => {
    const t = await trip()
    const { gate, aina, invoke, registry } = t.w.aina
    const guest = visitorOf(aina, (await t.share(t.doc)).url.split('#')[1] ?? '')
    if (!guest) throw new Error('no guest')
    // @ts-expect-error a Visitor is not a Session
    expect(() => gate.open(guest, t.p, { mode: 'read', role: 'view' })).toThrow('not a Session')
    // @ts-expect-error
    expect(() => gate.readable(guest)).toThrow('not a Session')
    const rename = registry.byName('projects.rename')
    if (!rename) throw new Error('no such action')
    const { error } = console
    console.error = () => {}
    // @ts-expect-error
    expect(await invoke(rename, guest, { projectId: t.p, name: '改掉' })).toMatchObject({ ok: false })
    console.error = error
    expect(Object.keys(gate.visit(guest) ?? {}).sort()).toEqual(['project', 'shows', 'view'])
    expect(() => gate.visit({ ...guest } as Visitor)).toThrow('not a Visitor')
    t.w.close()
  })

  test('what they ask about another project is not answered from the one they see', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(null)).url)
    const elsewhere = await t.w.createProject(t.ann, '別的')
    expect((await g.call('shared.get', { projectId: elsewhere })).status).toBe(404)
    t.w.close()
  })

  test('only the owner in person makes, sees and closes links', async () => {
    const t = await trip()
    const link = await t.share(t.doc)
    const agent = t.w.agentSession(t.w.agent(t.ann, 'Rakazo'))
    const calls = [
      ['links.list', {}],
      ['links.open', { nodeId: null, library: false }],
      ['links.close', { linkId: link.id }],
      ['links.unseen', { nodeId: t.doc }],
    ] as const
    for (const [name, input] of calls) {
      const asAgent = await t.w.invoke(agent, name, { projectId: t.p, ...input, reason: '分享' })
      expect(asAgent).toMatchObject({ ok: false, error: { code: 'not_found' } })
      expect((await t.w.invoke(t.ming.session, name, { projectId: t.p, ...input })).ok).toBe(false)
      expect(actions.find((a) => a.name === name)).toMatchObject({ mcp: null, humanOnly: true })
      expect(actions.find((a) => a.name === name)?.app).toBeUndefined()
    }
    expect(await t.links()).toHaveLength(1)
    const stranger = t.w.user('阿華')
    const ask = (who: Session, nodeId: string) => t.w.invoke(who, 'links.unseen', { projectId: t.p, nodeId })
    for (const refused of [await ask(stranger.session, t.doc), await ask(t.ann.session, t.w.unknownNodeId())]) {
      expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } })
    }
    t.w.close()
  })

  test('shared.get is for guests alone', () => {
    expect(actions.map((a) => a.name)).not.toContain('shared.get')
  })
})

describe('what a link to one page shows', () => {
  test('that page and what is under it, and nothing says there is more', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(t.doc)).url)
    expect(g.shared).toMatchObject({ root: t.doc, name: '行程', library: false })
    expect(g.shared.tree.map((n) => [n.title, n.parentId])).toEqual([
      ['行程', null],
      ['花費', t.doc],
      ['預算', t.doc],
      ['分帳', t.doc],
    ])
    const said = await everything(t, g)
    expect(said).toContain('早餐')
    expect(said).toContain('收據內容')
    const outside = [t.plan, t.people, t.folder]
    for (const word of ['秘密', '小安', '小明', t.ann.id, t.ming.id, '合約內容', '舊檔內容', ...outside]) {
      expect([word, said.includes(word)]).toEqual([word, false])
    }
    t.w.close()
  })

  test('an embed or a link in a page to one outside says only that there is nothing to see', async () => {
    const t = await trip()
    const said = async (g: Guest) =>
      JSON.parse((await g.call('doc.blocks', { projectId: t.p, nodeId: t.doc })).body).value.blocks.map(
        (b: { content: string }) => JSON.parse(b.content),
      )
    const words = { type: 'text', text: '看這裡', styles: {} }
    const link = (id: string) => ({ type: 'link', href: `aina://sheet/${id}?view=t1`, content: [words] })
    const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
    const block = { id: 'b1', type: 'paragraph', props: plain, content: [link(t.plan), link(t.sheet)], children: [] }
    await t.write('doc.put_blocks', {
      nodeId: t.doc,
      puts: [{ blockId: 'b1', after: 'a2', content: JSON.stringify(block) }],
      deletes: [],
    })
    const page = await said(await opened(t.w, (await t.share(t.doc)).url))
    expect(page[1].props).toEqual({ kind: 'sheet', target: 'unseen', view: '' })
    expect(page[2].content).toEqual([words, link(t.sheet)])
    const whole = await said(await opened(t.w, (await t.share(null)).url))
    expect(whole[1].props.target).toBe(t.plan)
    expect(whole[2]).toEqual(block)
    t.w.close()
  })

  test('the owner is told of exactly the embeds a guest is not shown', async () => {
    const t = await trip()
    const under = await t.node('細節', 'doc', t.doc)
    const hidden = await t.node('私房清單', 'database', t.doc)
    await t.w.hide(t.ann, t.p, hidden)
    const beside = await t.node('別頁', 'doc')
    const elsewhere = await t.w.createProject(t.ann, '別的')
    const { basis } = await t.w.ok<{ basis: number }>(t.ann.session, 'projects.get', { projectId: elsewhere })
    const { id: abroad } = await t.w.ok<{ id: NodeId }>(t.ann.session, 'tree.create_node', {
      ...{ projectId: elsewhere, basis, parentId: null, kind: 'database', title: '別處的資料' },
    })
    const embed = (id: string, kind: string, target: string) => ({
      ...{ id, type: 'embed', props: { kind, target, view: '' }, children: [] },
    })
    const put = (nodeId: string, blocks: ReturnType<typeof embed>[]) =>
      t.write('doc.put_blocks', {
        nodeId,
        puts: blocks.map((b, i) => ({
          ...{ blockId: b.id, after: blocks[i - 1]?.id ?? null, content: JSON.stringify(b) },
        })),
        deletes: [],
      })
    await put(t.doc, [
      embed('e1', 'sheet', t.sheet),
      embed('e2', 'database', t.costs),
      embed('e3', 'app', t.app),
      embed('e4', 'database', t.people),
      embed('e5', 'database', hidden),
      embed('e6', 'database', abroad),
    ])
    // Ids that sort the other way round from where the blocks are.
    await put(under, [embed('z1', 'sheet', t.plan), embed('a9', 'database', t.people)])
    await put(beside, [embed('o1', 'database', t.folder)])

    const told = async () =>
      (await t.w.ok<{ nodeIds: string[] }>(t.ann.session, 'links.unseen', { projectId: t.p, nodeId: t.doc })).nodeIds
    const before = await told()
    const g = await opened(t.w, (await t.share(t.doc)).url)
    expect(await told()).toEqual(before)

    /** By what each guest is actually answered: the embeds emptied, and those of what only shows a name. */
    const missed = new Set<string>()
    for (const page of g.shared.tree as { id: string; kind?: string }[]) {
      if (page.kind !== 'doc') continue
      const at = { projectId: t.p, nodeId: page.id }
      const stored = await t.w.ok<{ blocks: { id: string; content: string }[] }>(t.ann.session, 'doc.blocks', at)
      const shown = JSON.parse((await g.call('doc.blocks', at)).body).value.blocks as typeof stored.blocks
      for (const [i, block] of stored.blocks.entries()) {
        const [mine, theirs] = [JSON.parse(block.content), JSON.parse(shown[i]?.content ?? '{}')]
        if (mine.type !== 'embed') continue
        const kind = (g.shared.tree as { id: string; kind?: string }[]).find((n) => n.id === theirs.props.target)?.kind
        if (theirs.props.target !== mine.props.target || kind === 'app') missed.add(mine.props.target)
      }
    }
    expect([...before].sort()).toEqual([...missed].sort())
    // Once each, a page at a time as the tree has them, in the order each is read: not in that of the ids.
    expect(before).toEqual([t.app, t.people, hidden, abroad, t.plan])
    t.w.close()
  })

  test('a link in a page to the address of another stays when that one is shown too, and is only its words when not', async () => {
    const t = await trip()
    const words = (text: string) => ({ type: 'text', text, styles: {} })
    const link = (href: string, text: string) => ({ type: 'link', href, content: [words(text)] })
    const at = (id: string) => `/p/${t.p}/n/${id}`
    const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
    const line = (id: string, content: object[]) => ({ id, type: 'bulletListItem', props: plain, content })
    const cell = { type: 'tableCell', content: [link(at(t.plan), '格')], props: { colspan: 1, rowspan: 1, ...plain } }
    const table = { type: 'tableContent', columnWidths: [null], rows: [{ cells: [cell] }] }
    const links = [
      link(at(t.sheet), '裡面'),
      link(`${site}${at(t.plan)}?table=t1`, '外面'),
      link('https://example.com/p/a/n', '網站'),
    ]
    const blocks = [
      { ...line('b1', links), children: [{ ...line('b2', [link(at(t.people), '底下')]), children: [] }] },
      { id: 'b3', type: 'table', props: { textColor: 'default' }, content: table, children: [] },
    ]
    await t.write('doc.put_blocks', {
      nodeId: t.doc,
      puts: blocks.map((b, i) => ({ blockId: b.id, after: i ? 'b1' : 'a2', content: JSON.stringify(b) })),
      deletes: [],
    })
    const g = await opened(t.w, (await t.share(t.doc)).url)
    const { body } = await g.call('doc.blocks', { projectId: t.p, nodeId: t.doc })
    const shown = JSON.parse(body).value.blocks.map((b: { content: string }) => JSON.parse(b.content))
    expect(shown[2].content).toEqual([links[0], words('外面'), links[2]])
    expect(shown[2].children[0].content).toEqual([words('底下')])
    expect(shown[3].content.rows[0].cells[0].content).toEqual([words('格')])
    for (const id of [t.plan, t.people]) expect(body).not.toContain(id)
    t.w.close()
  })

  test('what is hidden in a sheet is only hidden: the tab, the row and the column are there to read', async () => {
    const s = await sheetWorld()
    const { outcome } = await s.step((book) => {
      const [tab] = book.getSheets()
      tab?.getRange('B2').setValue('藏起來的格子')
      tab?.hideRows(1, 1)
      tab?.hideColumns(1, 1)
      const hidden = book.insertSheet('藏起來的工作表')
      hidden.getRange('A1').setValue('裡面的內容')
      hidden.hideSheet()
    })
    expect(outcome).toMatchObject({ ok: true })
    const { links } = await s.w.ok<{ links: Link[] }>(s.ann.session, 'links.open', {
      ...{ projectId: s.project, nodeId: s.nodeId, library: false },
    })
    const g = await opened(s.w, links[0]?.url ?? '')
    const { body } = await g.call('sheet.load', { projectId: s.project, nodeId: s.nodeId })
    const { sheets } = JSON.parse(body).value.workbook as {
      sheets: Record<string, { name: string; hidden?: number; rowData: object; columnData: object }>
    }
    expect(Object.values(sheets).map((x) => [x.name, x.hidden ?? 0])).toEqual([
      ['工作表1', 0],
      ['藏起來的工作表', 1],
    ])
    expect(sheets.sheet1).toMatchObject({ rowData: { 1: { hd: 1 } }, columnData: { 1: { hd: 1 } } })
    for (const word of ['藏起來的格子', '裡面的內容']) expect(body).toContain(word)
    s.w.close()
  })

  test('the ids of rows and tables outside are left out too', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(t.doc)).url)
    const { body } = await g.call('database.rows', { projectId: t.p, nodeId: t.costs })
    expect(body).not.toContain(t.people)
    expect(JSON.parse(body).value.rows[0].cells).not.toHaveProperty(
      JSON.parse(body).value.columns.find((c: { name: string }) => c.name === '付款人').id,
    )
    t.w.close()
  })

  test('of a database every table that is there, and nothing of a deleted one, its files included', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(t.doc)).url)
    const ticket = await t.files.upload('車票.pdf', '車票內容')
    const columns = [
      { name: '車次', type: 'text' },
      { name: '檔案', type: 'file' },
    ]
    await t.write('database.change_tables', { nodeId: t.costs, ops: [{ op: 'add', name: '交通', columns }] })
    const rows = [{ cells: { 車次: '早班車', 檔案: [`${ticket.name} (${ticket.id})`] } }]
    await t.write('database.write_rows', { nodeId: t.costs, table: '交通', rows })
    const tables = async () => {
      const { value } = JSON.parse((await g.call('database.table_names', { projectId: t.p })).body)
      return value.tables as { nodeId: string; id: string; name: string }[]
    }
    const [first, second] = await tables()
    if (!first || !second) throw new Error('two tables')
    expect((await tables()).map((x) => [x.nodeId, x.name])).toEqual([
      [t.costs, first.name],
      [t.costs, '交通'],
    ])
    const at = { projectId: t.p, nodeId: t.costs, tableId: second.id }
    expect((await g.call('database.rows', at)).body).toContain('早班車')
    expect((await g.file(ticket, 1)).status).toBe(200)

    await t.write('database.change_tables', { nodeId: t.costs, ops: [{ op: 'delete', table: '交通' }] })
    expect((await tables()).map((x) => x.name)).toEqual([first.name])
    const after = await g.call('database.rows', at)
    expect(JSON.parse(after.body).value.tableId).toBe(first.id)
    expect(after.body).not.toContain('早班車')
    expect(after.body).not.toContain('交通')
    expect((await g.file(ticket, 1)).status).toBe(404)
    expect((await g.call('files.list', { projectId: t.p })).body).not.toContain('車票')
    const people = await g.call('database.table_names', { projectId: t.p, nodeId: t.people })
    expect(people.status).toBe(404)
    t.w.close()
  })

  test('a page put under it later shows, and one moved away is gone', async () => {
    const t = await trip()
    const { url } = await t.share(t.doc)
    const g = await opened(t.w, url)
    await t.node('後來加的', 'doc', t.costs)
    await t.write('tree.move_node', { nodeId: t.sheet, parentId: null, afterId: null })
    const { body } = await g.call('shared.get', { projectId: t.p })
    expect(body).toContain('後來加的')
    expect(body).not.toContain('預算')
    expect((await g.call('sheet.load', { projectId: t.p, nodeId: t.sheet })).status).toBe(404)
    t.w.close()
  })

  test('of a picture it shows the version in the page, and of a file in a cell the current one', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(t.doc)).url)
    const replace = async (name: string, content: string) => {
      const [f] = (await t.files.list()).files.filter((x) => x.name === name)
      if (!f) throw new Error(name)
      await t.write('files.move', { fileIds: [f.id], folder: '' })
      return t.files.upload(name, content)
    }
    const photo2 = await replace('照片.png', gif('第二版的照片'))
    const receipt2 = await replace('收據.pdf', '新的收據')
    expect([photo2.version, receipt2.version]).toEqual([2, 2])
    const status = async (f: { id: string }, v: number) => (await g.file(f, v)).status
    expect([await status(t.photo, 1), await status(t.photo, 2)]).toEqual([200, 404])
    expect([await status(t.receipt, 1), await status(t.receipt, 2)]).toEqual([404, 200])
    const { value } = JSON.parse((await g.call('files.list', { projectId: t.p })).body)
    const listed = value.files.map((f: { name: string; version: number }) => [f.name, f.version])
    expect(listed.sort()).toEqual([
      ['收據.pdf', 2],
      ['照片.png', 1],
    ])
    t.w.close()
  })
})

describe('what a link to the whole project shows', () => {
  test('every page, and the files only when they were ticked', async () => {
    const t = await trip()
    const link = await t.share(null)
    const g = await opened(t.w, link.url)
    expect(g.shared).toMatchObject({ root: null, name: '秘密專案' })
    expect(g.shared.tree).toHaveLength(7)
    expect((await g.file(t.receipt, 1)).status).toBe(200)
    expect((await g.file(t.other, 1)).status).toBe(404)

    await t.close(link.id)
    const all = await opened(t.w, (await t.share(null, true)).url)
    expect((await all.file(t.other, 1)).status).toBe(200)
    expect((await all.file(t.trashed, 1)).status).toBe(404)
    const said = await everything(t, all)
    expect(said).toContain('秘密合約.pdf')
    for (const word of ['秘密舊檔', '舊檔內容', '小安', '小明', t.ann.id, t.ming.id, 'usedBytes']) {
      expect([word, said.includes(word)]).toEqual([word, false])
    }
    t.w.close()
  })

  test('a page made, moved or brought back under the one shared is shown from then on, and its files', async () => {
    const t = await trip()
    await t.write('tree.delete_node', { nodeId: t.costs })
    const g = await opened(t.w, (await t.share(t.doc)).url)
    const titles = async () =>
      JSON.parse((await g.call('shared.get', { projectId: t.p })).body).value.tree.map(
        (n: { title: string }) => n.title,
      )
    expect(await titles()).not.toContain('花費')
    expect((await g.file(t.receipt, 1)).status).toBe(404)
    await t.write('tree.restore_node', { nodeId: t.costs })
    expect(await titles()).toContain('花費')
    expect((await g.file(t.receipt, 1)).status).toBe(200)
    expect((await g.call('sheet.load', { projectId: t.p, nodeId: t.plan })).status).toBe(404)
    await t.write('tree.move_node', { nodeId: t.plan, parentId: t.doc, afterId: null })
    await t.node('新的一頁', 'doc', t.doc)
    expect(await titles()).toEqual(expect.arrayContaining(['秘密試算', '新的一頁']))
    expect((await g.call('sheet.load', { projectId: t.p, nodeId: t.plan })).status).toBe(200)
    await t.write('tree.move_node', { nodeId: t.costs, parentId: null, afterId: null })
    expect((await g.file(t.receipt, 1)).status).toBe(404)
    t.w.close()
  })

  test('nodes kept from agents are kept from guests', async () => {
    const t = await trip()
    t.w.hide(t.ann, t.p, t.people)
    const g = await opened(t.w, (await t.share(null)).url)
    expect(await everything(t, g)).not.toContain('秘密名單')
    t.w.close()
  })
})

describe('when a link stops', () => {
  const answer = async (res: Response) => ({
    status: res.status,
    body: await res.text(),
    headers: [...res.headers].filter(([k]) => k !== 'date'),
  })

  test('closed, never made and showing nothing any more all answer the same', async () => {
    const t = await trip()
    const page = await t.share(t.doc)
    const g = await opened(t.w, page.url)
    const open = async (secret: unknown) => answer(await post(t.w, '/api/shared/open', { secret }))
    const secret = page.url.split('#')[1]
    const madeUp = await open('A'.repeat(43))
    expect(madeUp.status).toBe(404)
    const wrongPlace = await answer(await post(t.w, '/api/shared/vln_x/actions/shared.get', { projectId: t.p }))
    expect(wrongPlace).toEqual(madeUp)

    const stopped = async () => {
      expect(await open(secret)).toEqual(madeUp)
      const { body, status } = await g.call('shared.get', { projectId: t.p })
      expect({ body, status }).toEqual({ body: madeUp.body, status: 404 })
      expect((await g.call('sheet.version', { projectId: t.p, nodeId: t.sheet })).body).toBe(madeUp.body)
      expect((await g.file(t.receipt, 1)).status).toBe(404)
    }
    const works = async () => expect((await g.call('shared.get', { projectId: t.p })).status).toBe(200)

    await works()
    t.w.aina.aina.disableUser(t.ann.id, 'admin')
    await stopped()
    t.w.aina.aina.enableUser(t.ann.id)
    await works()

    await t.close(page.id)
    await stopped()
    expect((await t.share(t.doc)).url).not.toBe(page.url)
    await stopped()
    t.w.close()
  })

  test('deleting the page that is shared, or one above it, closes its link for good, and the history says so', async () => {
    const t = await trip()
    for (const nodeId of [t.doc, t.folder]) {
      const link = await t.share(t.doc)
      const whole = await t.share(null)
      expect(await visit(t.w, link.url)).not.toBeNull()
      await t.write('tree.delete_node', { nodeId })
      expect(await visit(t.w, link.url)).toBeNull()
      // The page and its link go in the same moment, and either may be listed first.
      const read = { projectId: t.p, limit: 2 }
      const { changes } = await t.w.ok<{ changes: { detail: { change: string } | null; actor: unknown }[] }>(
        t.ann.session,
        'history.read_changes',
        read,
      )
      expect(changes.filter((c) => c.detail?.change === 'link_closed')).toMatchObject([
        {
          actor: { kind: 'human', userId: t.ming.id },
          detail: { change: 'link_closed', node: t.doc, title: '行程', how: 'deleted' },
        },
      ])
      await t.write('tree.restore_node', { nodeId })
      expect(await visit(t.w, link.url)).toBeNull()
      expect(await visit(t.w, whole.url)).not.toBeNull()
      expect((await t.links()).map((l) => l.nodeId)).toEqual([null])
    }
    t.w.close()
  })

  test('undoing the page that is shared, or going back to before it, closes its link too', async () => {
    const t = await trip()
    const point = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      ...{ projectId: t.p, name: '之前' },
    })
    const made = async () => {
      const { basis } = await t.w.ok<{ basis: number }>(t.ann.session, 'projects.get', { projectId: t.p })
      const input = { projectId: t.p, basis, parentId: null, kind: 'doc', title: '新頁' }
      const r = await t.w.invoke(t.ann.session, 'tree.create_node', input)
      if (!r.ok || !r.change) throw new Error('not made')
      return { ...(r.value as { id: string }), changeId: r.change.changeId }
    }
    const undone = await made()
    const first = await t.share(undone.id)
    const undo = (changeId: string) =>
      t.w.ok<{ change: { changeId: string } }>(t.ann.session, 'history.undo', { projectId: t.p, changeId })
    const { change } = await undo(undone.changeId)
    expect([await visit(t.w, first.url), await t.links()]).toEqual([null, []])
    await undo(change.changeId)
    await t.w.ok(t.ann.session, 'doc.blocks', { projectId: t.p, nodeId: undone.id })
    expect([await visit(t.w, first.url), await t.links()]).toEqual([null, []])
    const rewound = await made()
    const second = await t.share(rewound.id)
    const rewind = (pointId: string) =>
      t.w.ok<{ before: string }>(t.ann.session, 'timemachine.rewind', { projectId: t.p, pointId })
    const { before } = await rewind(point.id)
    expect([await visit(t.w, second.url), await t.links()]).toEqual([null, []])
    await rewind(before)
    await t.w.ok(t.ann.session, 'doc.blocks', { projectId: t.p, nodeId: rewound.id })
    expect([await visit(t.w, second.url), await t.links()]).toEqual([null, []])
    t.w.close()
  })

  test('an archived project stays readable, and its owner can still close the link', async () => {
    const t = await trip()
    const link = await t.share(t.doc)
    await t.w.ok(t.ann.session, 'projects.retire', { projectId: t.p })
    const g = await opened(t.w, link.url)
    expect((await g.call('doc.blocks', { projectId: t.p, nodeId: t.doc })).status).toBe(200)
    await t.close(link.id)
    expect(await visit(t.w, link.url)).toBeNull()
    t.w.close()
  })

  test('giving the project to someone else closes every link, for good', async () => {
    const t = await trip()
    const link = await t.share(null)
    await t.w.ok(t.ann.session, 'members.transfer', { projectId: t.p, userId: t.ming.id })
    expect(await visit(t.w, link.url)).toBeNull()
    await t.w.ok(t.ming.session, 'members.transfer', { projectId: t.p, userId: t.ann.id })
    expect(await visit(t.w, link.url)).toBeNull()
    expect(await t.links()).toEqual([])
    t.w.close()
  })
})

describe('making and closing links', () => {
  test('asking twice gives the same link; other contents or a page with nothing to show is refused', async () => {
    const t = await trip()
    const link = await t.share(null)
    expect((await t.share(null)).url).toBe(link.url)
    const refused = async (nodeId: string | null, library: boolean) =>
      t.w.invoke(t.ann.session, 'links.open', { projectId: t.p, nodeId, library })
    expect(await refused(null, true)).toMatchObject({ error: { code: 'not_allowed' } })
    expect(await refused(t.doc, true)).toMatchObject({ error: { code: 'not_allowed' } })
    expect(await refused(t.app, false)).toMatchObject({ error: { code: 'not_allowed' } })
    expect(await refused(t.w.unknownNodeId(), false)).toMatchObject({ error: { code: 'not_found' } })
    expect(await t.links()).toHaveLength(1)
    t.w.close()
  })

  test('a project has so many and no more, and closing one makes room', async () => {
    const t = await trip()
    const first = await t.share(null)
    for (let i = 1; i < maxLinks; i++) await t.share(await t.node(`第 ${i} 頁`, 'doc'))
    const one = { projectId: t.p, nodeId: t.doc, library: false }
    expect(await t.w.invoke(t.ann.session, 'links.open', one)).toMatchObject({ error: { code: 'not_allowed' } })
    expect((await t.share(null)).url).toBe(first.url)
    await t.close(first.id)
    await t.share(t.doc)
    expect(await t.links()).toHaveLength(maxLinks)
    t.w.close()
  })

  test('all that one write deletes is closed at once, and the others stay', async () => {
    const t = await trip()
    const upper = await t.share(t.doc)
    const costs = await t.share(t.costs)
    const plan = await t.share(t.plan)
    await t.write('tree.delete_node', { nodeId: t.folder })
    expect([await visit(t.w, upper.url), await visit(t.w, costs.url)]).toEqual([null, null])
    expect((await t.links()).map((l) => l.id)).toEqual([plan.id])
    t.w.close()
  })

  test('the history says who opened and closed what, to people only and never with the address', async () => {
    const t = await trip()
    const link = await t.share(t.doc)
    await t.close(link.id)
    const agent = t.w.agentSession(t.w.agent(t.ann, 'Rakazo'))
    const read = (who: Session) =>
      everyChange(t.w, who, t.p) as Promise<{ changes: { detail?: Record<string, unknown> | null }[] }>
    const mine = await read(t.ann.session)
    const links = mine.changes.map((c) => c.detail).filter((d) => String(d?.change).startsWith('link_'))
    expect(links).toEqual([
      { change: 'link_closed', node: t.doc, title: '行程', how: 'chosen' },
      { change: 'link_opened', node: t.doc, title: '行程', library: false },
    ])
    expect(JSON.stringify(mine)).not.toContain(link.url.split('#')[1])
    expect(JSON.stringify(await read(agent))).not.toContain('link_opened')
    t.w.close()
  })
})

describe('over HTTP', () => {
  test('the cookie goes to that one link only, and neither cookie opens the other door', async () => {
    const t = await trip()
    const page = await opened(t.w, (await t.share(t.costs)).url)
    const whole = await t.share(null)
    expect(page.cookie).toMatch(/^aina_link=[\w-]{43}; Path=\/api\/shared\/vln_\w+\/; HttpOnly; SameSite=Strict$/)
    const [pair = ''] = page.cookie.split(';')
    const input = { projectId: t.p }
    const other = await post(t.w, `/api/shared/${whole.id}/actions/shared.get`, input, { cookie: pair })
    expect(other.status).toBe(404)
    const login = `aina_login=${t.w.login(t.ann.id)}`
    expect((await post(t.w, `/api/shared/${whole.id}/actions/shared.get`, input, { cookie: login })).status).toBe(404)
    expect((await post(t.w, '/api/actions/projects.get', input, { cookie: pair })).status).toBe(401)
    const asLogin = pair.replace('aina_link', 'aina_login')
    expect((await post(t.w, '/api/actions/projects.get', input, { cookie: asLogin })).status).toBe(401)
    const secret = whole.url.split('#')[1] ?? ''
    const bearer = await post(t.w, '/api/actions/projects.get', input, { authorization: `Bearer ${secret}` })
    expect(bearer.status).toBe(401)
    t.w.close()
  })

  test('a browser with both sends both, and each address goes by its own', async () => {
    const t = await trip()
    const link = await t.share(t.costs)
    const g = await opened(t.w, link.url)
    const cookie = `aina_login=${t.w.login(t.ann.id)}; ${g.cookie.split(';')[0]}`
    const at = `/api/shared/${g.linkId}/actions`
    const outside = { projectId: t.p, nodeId: t.people }
    // The owner, who may do all of this with the login alone.
    for (const action of ['database.rows', 'projects.get', 'links.list']) {
      const input = action === 'database.rows' ? outside : { projectId: t.p }
      expect([action, (await post(t.w, `${at}/${action}`, input, { cookie })).status]).toEqual([action, 404])
      expect([action, (await post(t.w, `/api/actions/${action}`, input, { cookie })).status]).toEqual([action, 200])
    }
    const read = () => post(t.w, `${at}/shared.get`, { projectId: t.p }, { cookie })
    expect(await (await read()).json()).toMatchObject({ value: { root: t.costs } })
    await t.close(link.id)
    expect((await read()).status).toBe(404)
    t.w.close()
  })

  test('an app, whose page shares the address of Aina, reads nothing even with the cookie', async () => {
    const t = await trip()
    const link = await t.share(t.doc)
    const g = await opened(t.w, link.url)
    const [cookie = ''] = g.cookie.split(';')
    const at = `/api/shared/${g.linkId}`
    const file = `${site}${at}/files/${t.photo.id}/1`
    for (const from of [{ origin: 'null' }, { origin: 'null', 'sec-fetch-site': 'cross-site' }]) {
      const headers = { cookie, ...from }
      expect((await post(t.w, `${at}/actions/shared.get`, { projectId: t.p }, headers)).status).toBe(403)
      expect((await post(t.w, '/api/shared/open', { secret: link.url.split('#')[1] }, headers)).status).toBe(403)
      expect((await t.w.aina.http().request(file, { headers })).status).toBe(403)
    }
    expect((await t.w.aina.http().request(file, { headers: { cookie } })).status).toBe(200)
    t.w.close()
  })

  test('on HTTPS the cookie is Secure', async () => {
    const w = createWorld(undefined, { origins: ['https://aina.example'] })
    const ann = w.user('小安')
    const p = await w.createProject(ann)
    const made = await w.ok<{ links: Link[] }>(ann.session, 'links.open', {
      projectId: p,
      nodeId: null,
      library: false,
    })
    const [link] = made.links
    expect(link?.url).toMatch(/^https:\/\/aina\.example\/share#[\w-]{43}$/)
    const res = await w.aina.http().request('https://aina.example/api/shared/open', {
      method: 'POST',
      headers: { origin: 'https://aina.example', 'content-type': 'application/json' },
      body: JSON.stringify({ secret: link?.url.split('#')[1] }),
    })
    expect(res.headers.get('set-cookie')).toContain('; Secure')
    w.close()
  })

  test('nothing about a link is kept by a browser or found by a search engine', async () => {
    const t = await trip()
    const g = await opened(t.w, (await t.share(null, true)).url)
    const page = await t.w.aina
      .http({ staticFiles: [async (c) => c.html('<p>app</p>', 200, { 'cache-control': 'no-cache' })] })
      .request(`${site}/share`)
    const missing = await post(t.w, '/api/shared/open', { secret: 'x' })
    const answers = [page, missing, await g.file(t.other, 1), await g.call('shared.get', { projectId: t.p })]
    for (const { headers } of answers) {
      expect(headers.get('cache-control')).toBe('no-store')
      expect(headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(headers.get('referrer-policy')).toMatch(/^(same-origin|no-referrer)$/)
    }
    t.w.close()
  })

  test('its page frames files of links and nothing else, and no other page frames those', async () => {
    const w = createWorld()
    const http = w.aina.http({ staticFiles: [async (c) => c.html('<p>app</p>')] })
    const framed = async (path: string) => {
      const csp = (await http.request(site + path)).headers.get('content-security-policy') ?? ''
      return csp
        .match(/frame-src ([^;]+)/)?.[1]
        ?.split(' ')
        .map((f) => new URL(f).pathname)
    }
    expect(new Set(await framed('/share'))).toEqual(new Set(['/api/shared/']))
    expect(await framed('/')).not.toContain('/api/shared/')
    w.close()
  })

  test('nothing is written about a link, not even when it fails', async () => {
    const t = await trip()
    const link = await t.share(t.doc)
    const said: unknown[] = []
    const { log, warn, error } = console
    console.log = console.warn = console.error = (...parts: unknown[]) => void said.push(parts)
    try {
      const g = await opened(t.w, link.url)
      await g.call('sheet.load', { projectId: t.p, nodeId: 'x' })
      await t.close(link.id)
      await visit(t.w, link.url)
    } finally {
      Object.assign(console, { log, warn, error })
    }
    expect(JSON.stringify(said)).not.toContain(link.url.split('#')[1])
    t.w.close()
  })
})

describe('how much of the server guests may take', () => {
  test('a class opening one page of a big project together sees every picture on it', async () => {
    // A server a quarter as fast as the one this runs on.
    let away = 0
    const slower = ({ size, perSecond }: GuestPolicy['address']) => ({ size: size / 4, perSecond: perSecond / 4 })
    const policy = { address: slower(guestPolicy.address), everyone: slower(guestPolicy.everyone) }
    const t = await trip({ guestBudget: createGuestBudget(policy, () => performance.now() + away) })
    const ids = putFiles(t.w, t.ming, t.p, (i) => ({ name: `附件${i}.txt`, folder: '附件' }), 10_000)
    for (let i = 0; i < ids.length; i += 1_000) {
      const rows = ids.slice(i, i + 1_000).map((id) => ({ cells: { 單據: [id] } }))
      await t.write('database.write_rows', { nodeId: t.costs, rows })
    }
    const album = await t.node('相簿', 'doc', t.doc)
    const photos: { id: string }[] = []
    for (let i = 0; i < 30; i++) photos.push(await t.files.upload(`照片${i}.png`, gif(`第 ${i} 張`)))
    const puts = photos.map(({ id }, i) => ({
      blockId: `p${i}`,
      after: i ? `p${i - 1}` : null,
      content: JSON.stringify(picture(`p${i}`, id)),
    }))
    await t.write('doc.put_blocks', { nodeId: album, puts, deletes: [] })

    const { url } = await t.share(album)
    const missed: string[] = []
    for (let person = 0; person < 20; person++) {
      const g = await visit(t.w, url)
      if (!g) missed.push(`${person} 打不開`)
      for (const [i, f] of photos.entries()) {
        if (g && (await g.file(f, 1)).status !== 200) missed.push(`${person} 看不到第 ${i} 張`)
      }
      away += 3_000
    }
    expect(missed).toEqual([])
    t.w.close()
  }, 60_000)

  test('people who are logged in are answered between two of them, however many come at once', async () => {
    const t = await trip()
    const values = Array.from({ length: 1_000 }, (_, r) => Array.from({ length: 20 }, (_, c) => r * c))
    await t.write('sheet.edit_range', { nodeId: t.sheet, tab: '工作表1', range: 'A1:T1000', values })
    const g = await opened(t.w, (await t.share(t.sheet)).url)
    let answered = 0
    const guests = Array.from({ length: 20 }, async () => {
      const { status } = await g.call('sheet.load', { projectId: t.p, nodeId: t.sheet })
      answered++
      return status
    })
    const mine = { cookie: `aina_login=${t.w.login(t.ann.id)}` }
    expect((await post(t.w, '/api/actions/projects.get', { projectId: t.p }, mine)).status).toBe(200)
    expect(answered).toBeLessThan(10)
    expect(new Set(await Promise.all(guests))).toEqual(new Set([200]))
    t.w.close()
  })

  test('over it, a guest waits and people who are logged in do not', async () => {
    const rule = { size: 1, perSecond: 1 }
    let cost = 0
    let now = 0
    const t = await trip({ guestBudget: createGuestBudget({ address: rule, everyone: rule }, () => (now += cost)) })
    const { url } = await t.share(null)
    cost = 500
    await opened(t.w, url)
    cost = 0
    const res = await post(t.w, '/api/shared/open', { secret: url.split('#')[1] })
    expect([res.status, Number(res.headers.get('retry-after')) > 100]).toEqual([429, true])
    const mine = { cookie: `aina_login=${t.w.login(t.ann.id)}` }
    expect((await post(t.w, '/api/actions/projects.get', { projectId: t.p }, mine)).status).toBe(200)
    t.w.close()
  })

  test('behind a proxy each guest has a share of their own once it is declared, and until then only one for all', async () => {
    const own = { size: 100, perSecond: 1 }
    const everyone = { size: 1_000, perSecond: 1 }
    for (const trust of ['1', '10.0.0.0/8', '']) {
      let cost = 0
      let now = 0
      const t = await trip({ guestBudget: createGuestBudget({ address: own, everyone }, () => (now += cost)) })
      const app = t.w.aina.http({ trustedProxies: parseTrustedProxies(trust) ?? { kind: 'none' } })
      const { url } = await t.share(null)
      const from = async (client: string) => {
        const headers = { origin: site, 'content-type': 'application/json', 'x-forwarded-for': client }
        const body = JSON.stringify({ secret: url.split('#')[1] })
        const proxy = { requestIP: () => ({ address: '10.0.0.2' }) }
        return (await app.request(`${site}/api/shared/open`, { method: 'POST', headers, body }, proxy)).status
      }
      cost = 500
      expect(await from('203.0.113.5')).toBe(200)
      cost = 0
      expect([trust, await from('203.0.113.5')]).toEqual([trust, trust ? 429 : 200])
      cost = 1_000
      expect([trust, await from('203.0.113.6')]).toEqual([trust, 200])
      cost = 0
      expect([trust, await from('203.0.113.7')]).toEqual([trust, 429])
      t.w.close()
    }
  })

  test('answers they do not read are held for so many bytes and no more, and given back when they go', async () => {
    const room = { all: 2_000_000, each: 2_000_000 }
    const t = await trip({ guestBudget: createGuestBudget(guestPolicy, () => 0, { ...guestAnswers, room }) })
    const values = Array.from({ length: 1_000 }, (_, r) => Array.from({ length: 20 }, (_, c) => r * c))
    await t.write('sheet.edit_range', { nodeId: t.sheet, tab: '工作表1', range: 'A1:T1000', values })
    const g = await opened(t.w, (await t.share(t.sheet)).url)
    const whole = { projectId: t.p, nodeId: t.sheet }
    const cookie = g.cookie.split(';')[0] ?? ''
    const load = () => post(t.w, `/api/shared/${g.linkId}/actions/sheet.load`, whole, { cookie })
    const kept: Response[] = []
    let refused: Response | null = null
    while (!refused && kept.length < 100) {
      const res = await load()
      if (res.status === 200) kept.push(res)
      else refused = res
    }
    expect([refused?.status, refused?.headers.get('retry-after'), kept.length > 1]).toEqual([429, '3', true])
    const mine = { cookie: `aina_login=${t.w.login(t.ann.id)}` }
    expect((await post(t.w, '/api/actions/sheet.load', whole, mine)).status).toBe(200)
    const [first, second] = kept
    await first?.text()
    kept.push(await load())
    await second?.body?.cancel()
    kept.push(await load())
    expect(kept.slice(-2).map((r) => r.status)).toEqual([200, 200])
    expect((await load()).status).toBe(429)
    for (const res of kept.slice(2)) await res.body?.cancel()
    t.w.close()
  })
})
