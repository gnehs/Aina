/** A database row's document through the doors that are not Aina's own screens (decision 81). */

import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { NodeId } from '../core/ids'
import { ainaJson } from '../testing/aina-json'
import { checkout, createNode, openTo, overview, publish, serveWorld, visitor } from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'

// The app is built and pushed for real.
setDefaultTimeout(60_000)

const s = serveWorld()
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

const w = s.world
const ann = w.user('小安')
const project = await w.createProject(ann)
await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
const books = await createNode(w, ann.session, project, 'database', '書單')
const places = await createNode(w, ann.session, project, 'database', '地點')
const secret = await createNode(w, ann.session, project, 'database', '薪資')

const write = async <T>(action: string, input: object) => {
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  return w.ok<T>(ann.session, action, { projectId: project, basis, ...input })
}
const rowsWithDocs = async (nodeId: NodeId) => {
  const { rows } = await write<{ rows: { rowId: string }[] }>('database.write_rows', {
    nodeId,
    rows: [{ cells: { 名稱: '有內文的' } }, { cells: { 名稱: '還沒有的' } }],
  })
  const rowId = rows[0]?.rowId ?? ''
  const { docId } = await write<{ docId: NodeId }>('database.add_doc', { nodeId, rowId, markdown: '清晨的嵐山筆記' })
  return { rowId, other: rows[1]?.rowId ?? '', docId }
}
const book = await rowsWithDocs(books)
const place = await rowsWithDocs(places)
const hidden = await rowsWithDocs(secret)

const app = await createNode(w, ann.session, project, 'app', '看板')
const repo = await checkout(s, project, w.agentToken(w.agent(ann, 'Rakazo')))
const made = await overview(w, ann.session, project, app)
await repo.catchUp()
repo.write({
  [`${made.folder}/aina.json`]: ainaJson({ read: [books], write: [places] }),
  [`${made.folder}/src/main.tsx`]: "document.title = '看板'",
})
const pushed = await repo.push('看板')
if (pushed.code !== 0) throw new Error(pushed.out)
const built = await overview(w, ann.session, project, app)
await publish(w, ann, project, app, built.versions[0]?.buildId ?? null)

type Answer = { ok: boolean; value?: Record<string, unknown>; error?: { code: string } }
const said = async (res: Response) => (await res.json()) as Answer
const docIds = (a: Answer) => ((a.value?.rows ?? []) as { docId?: string }[]).map((r) => r.docId)

describe('through an app', () => {
  test('a member reads the documents of declared databases, and adds one where the app may write', async () => {
    await openTo(w, ann, project, app, 'members')
    const { live } = await overview(w, ann.session, project, app)
    const page = await visitor(s, w.login(ann.id)).open(live?.url ?? '')
    const query = async (nodeId: NodeId) => said(await page.api('database.query', { nodeId }))
    const read = async (nodeId: NodeId) => said(await page.api('doc.read', { nodeId }))
    const basis = (await query(books)).value?.basis as number

    expect(docIds(await query(books))).toEqual([book.docId, undefined])
    expect((await read(book.docId)).value?.markdown).toContain('嵐山')
    expect((await read(place.docId)).value?.markdown).toContain('嵐山')
    expect((await read(hidden.docId)).error?.code).toBe('not_found')

    const add = async (nodeId: NodeId, rowId: string) =>
      said(await page.api('database.add_doc', { nodeId, rowId, basis, markdown: 'APP 開的' }))
    const added = await add(places, place.other)
    expect(added.ok).toBe(true)
    expect((await read(added.value?.docId as NodeId)).value?.markdown).toContain('APP 開的')
    expect((await add(books, book.other)).error?.code).toBe('not_allowed')
    expect((await add(secret, hidden.other)).error?.code).toBe('not_found')
    // Adding is all it may do: nothing that changes a document is an app's to call.
    for (const action of ['doc.insert_blocks', 'doc.put_blocks', 'tree.rename_node', 'tree.delete_node']) {
      const res = await said(await page.api(action, { nodeId: place.docId, basis }))
      expect([action, res.error?.code]).toEqual([action, 'not_found'])
    }
    // The title follows the row it writes.
    const rows = [{ rowId: place.rowId, cells: { 名稱: 'APP 改的' } }]
    const after = (await query(places)).value?.basis
    expect((await said(await page.api('database.write_rows', { nodeId: places, basis: after, rows }))).ok).toBe(true)
    expect((await read(place.docId)).value?.title).toBe('APP 改的')
  })

  test('in its own tab, the page around it leaves only for a document this version declares', async () => {
    await openTo(w, ann, project, app, 'members')
    const { live } = await overview(w, ann.session, project, app)
    const leave = (id: string, who = visitor(s, w.login(ann.id))) =>
      who.request(`${live?.url}_aina/doc?id=${id}`, {
        headers: { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' },
      })
    for (const id of [book.docId, place.docId]) {
      const res = await leave(id)
      expect([res.status, res.headers.get('location')]).toEqual([303, `/p/${project}/n/${id}`])
    }
    const plain = await createNode(w, ann.session, project, 'doc', '一般文件')
    for (const id of [hidden.docId, plain, books, 'nd_nothing']) {
      const res = await leave(id)
      expect([id, res.status, res.headers.get('location')]).toEqual([id, 204, null])
    }
    expect((await leave(book.docId, visitor(s, null))).status).toBe(204)
  })

  test('a cross-site image request is told nothing, so it cannot tell a document exists', async () => {
    await openTo(w, ann, project, app, 'members')
    const { live } = await overview(w, ann.session, project, app)
    // As Safari sends a picture: the login cookie, no origin, sec-fetch-mode no-cors. A visible document
    // and a missing id must look the same, or the 303-vs-204 answer becomes a cross-site existence oracle.
    const peek = (id: string) =>
      visitor(s, w.login(ann.id)).request(`${live?.url}_aina/doc?id=${id}`, {
        headers: { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' },
      })
    for (const id of [book.docId, 'nd_nothing']) {
      const res = await peek(id)
      expect([id, res.status, res.headers.get('location')]).toEqual([id, 204, null])
    }
  })

  test('someone with its public link is told nothing of them', async () => {
    await openTo(w, ann, project, app, 'link')
    const { access } = await overview(w, ann.session, project, app)
    const page = await visitor(s, null).open(access.link ?? '')
    const rows = await said(await page.api('database.query', { nodeId: books }))
    expect(rows).toMatchObject({ ok: true })
    expect(JSON.stringify(rows)).not.toContain(book.docId)
    for (const id of [book.docId, place.docId]) {
      expect((await said(await page.api('doc.read', { nodeId: id }))).error?.code).toBe('not_found')
    }
    const sql = await said(await page.api('database.sql', { sql: 'SELECT * FROM "書單"' }))
    expect(JSON.stringify(sql)).not.toContain(book.docId)
  })
})

describe('through a view link', () => {
  test('there is no document, no id of one, and none can be shared', async () => {
    const { links } = await w.ok<{ links: { nodeId: string | null; url: string }[] }>(ann.session, 'links.open', {
      projectId: project,
      nodeId: null,
      library: false,
    })
    const refused = await w.invoke(ann.session, 'links.open', {
      projectId: project,
      nodeId: book.docId,
      library: false,
    })
    expect(refused).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
    const post = (path: string, body: unknown, cookie = '') =>
      s.fetch(`${s.site}${path}`, {
        method: 'POST',
        headers: { origin: s.site, 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      })
    const opened = await post('/api/shared/open', { secret: links[0]?.url.split('#')[1] })
    const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
    const { value } = (await opened.json()) as { value: { linkId: string; shared: unknown } }
    const call = async (action: string, input: object) =>
      (await post(`/api/shared/${value.linkId}/actions/${action}`, { projectId: project, ...input }, cookie)).text()
    const everything = [
      JSON.stringify(value.shared),
      await call('database.rows', { nodeId: books }),
      await call('database.table_names', {}),
    ].join('\n')
    expect(everything).toContain('有內文的')
    expect(everything).not.toContain(book.docId)
    expect(everything).not.toContain('嵐山')
    expect(await call('doc.blocks', { nodeId: book.docId })).toContain('not_found')
  })
})
