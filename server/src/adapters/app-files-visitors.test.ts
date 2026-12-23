/** What someone with an app's link gets of the files the app keeps (docs/decisions/25, 26): nothing, until its owner says so. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { NodeId, ProjectId } from '../core/ids'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
  visitor,
} from '../testing/apps'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

setDefaultTimeout(30_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
beforeAll(() => {
  s = serveWorld()
  ann = s.world.user('小安')
  bo = s.world.user('小博')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

type Kept = { id: string; name: string; folder: string; version: number }
type Page = Awaited<ReturnType<ReturnType<typeof visitor>['open']>>
const said = async (r: Promise<Response>) => {
  const res = await r
  return [res.status, await res.text()] as const
}
const own = (name = '這個 APP 自己的檔案，包含之後加入的') => ({ kind: 'own', id: 'own', name }) as const
const all = { kind: 'file', id: 'all', name: '檔案庫的所有檔案，包含這個 APP 自己的資料夾和之後加入的' } as const

/** An app that keeps rows with pictures in them, live, with a file of someone else's already in a row. */
async function setup() {
  const w = s.world
  const project = await w.createProject(ann, '旅行')
  w.grant(bo, project, 'use', ann)
  const agent = w.agent(ann, '夥伴', { grants: [{ project, role: 'develop' }] })
  const files = filesClient(w, ann, project, s.site)
  const trips = await createNode(w, ann.session, project, 'database', '行程')
  await files.write('database.change_schema', { nodeId: trips, ops: [{ op: 'add', name: '照片', type: 'file' }] })
  const app = await createNode(w, ann.session, project, 'app', '相片牆')
  const repo = await checkout(s, project, w.agentToken(agent))
  await release(repo, project, app, { write: [trips] })
  await openTo(w, ann, project, app, 'members')
  const secret = await files.upload('薪資.txt', '機密', '法務')
  return { project, files, trips, app, repo, secret }
}
async function release(repo: Checkout, project: ProjectId, app: NodeId, manifest: object) {
  const { folder } = await overview(s.world, ann.session, project, app)
  repo.write({ [`${folder}/aina.json`]: JSON.stringify(manifest) })
  expect((await repo.push()).code).toBe(0)
  const [build] = (await overview(s.world, ann.session, project, app)).versions
  await publish(s.world, ann, project, app, build?.buildId ?? null)
}
/** Someone without an account, at the app's link. The owner agrees to what is listed on the way, if `agree`. */
async function comeByLink(project: ProjectId, app: NodeId, agree: boolean) {
  const { link } = agree
    ? await openTo(s.world, ann, project, app, 'link')
    : (await overview(s.world, ann.session, project, app)).access
  s.advance(60_000)
  const page = await visitor(s, null).open(new URL(link ?? '').pathname)
  expect(page.status).toBe(200)
  return page
}
async function asMember(who: TestUser, project: ProjectId, app: NodeId) {
  const { live } = await overview(s.world, ann.session, project, app)
  return visitor(s, s.world.login(who.id)).open(live?.url ?? '')
}
async function begin(page: Page, name: string, size: number, folder = '') {
  const r = await page.api('files.start_own_upload', { folder, name, size, replace: true })
  return ((await r.json()) as { value: { uploadId: string } }).value.uploadId
}
const send = (page: Page, uploadId: string, body: string) =>
  page.ask(`uploads/${uploadId}?offset=0`, { method: 'PUT', body })
async function keep(page: Page, name: string, content: string, folder = '') {
  const r = await send(page, await begin(page, name, Buffer.byteLength(content), folder), content)
  return ((await r.json()) as { value: Kept }).value
}
const listed = async (page: Page, action: string) =>
  ((await (await page.api(action, {})).json()) as { value: { files: Kept[]; total: number } }).value

/** Every way there is to a file, and what each says. */
const waysTo = async (page: Page, trips: NodeId, file: Kept) => ({
  own: await said(page.api('files.list_own', {})),
  library: await said(page.api('files.list', {})),
  rows: await said(page.api('database.query', { nodeId: trips })),
  filled: await said(page.api('database.query', { nodeId: trips, filter: [{ column: '照片', op: 'not_empty' }] })),
  sql: await said(page.api('database.sql', { sql: 'SELECT * FROM "行程"' })),
  tables: await said(page.api('database.tables', {})),
  picture: await said(s.fetch(page.fileUrl(file.id, 0))),
  version: await said(s.fetch(page.fileUrl(file.id, file.version))),
})

test('they are told of no file until the owner has seen that there are some and agreed', async () => {
  const { project, files, trips, app, secret } = await setup()
  const page = await comeByLink(project, app, true)
  expect((await overview(s.world, ann.session, project, app)).access.exposes).toEqual([
    { kind: 'database', id: trips, name: '行程', added: false },
  ])
  const nothing = await said(page.api('files.list_own', {}))
  expect(nothing[0]).toBe(404)

  // The first file comes after the owner agreed, and so does the folder it is in.
  const member = await asMember(bo, project, app)
  const photo = await keep(member, '清水寺.txt', '樓梯', '照片')
  await files.write('database.write_rows', {
    nodeId: trips,
    rows: [{ cells: { 名稱: '第一站', 照片: [photo.id, secret.id] } }],
  })
  const { access } = await overview(s.world, ann.session, project, app)
  expect(access.asksForMore).toBe(true)
  expect(access.exposes).toContainEqual({ ...own(), added: true })

  const before = await waysTo(page, trips, photo)
  expect(before.rows[1]).toContain('第一站')
  const none = await said(
    s.fetch(
      page.fileUrl(
        photo.id.replace(/.$/, (x) => (x === '0' ? '1' : '0')),
        0,
      ),
    ),
  )
  expect(none[0]).toBe(404)
  for (const version of [0, 1]) expect(await said(s.fetch(page.fileUrl(secret.id, version)))).toEqual(none)
  expect(before).toMatchObject({ own: nothing, library: nothing, picture: none, version: none })
  for (const [, body] of Object.values(before)) {
    for (const word of [photo.id, secret.id, '清水寺', '薪資', '照片/', '法務']) expect(body).not.toContain(word)
  }
  expect(JSON.parse(before.filled[1]).value.total).toBe(0)

  // Agreed: the app's own, wherever its folder is, and still nothing of the rest.
  expect((await openTo(s.world, ann, project, app, 'link')).asksForMore).toBe(false)
  await files.write('files.move_folder', { from: '相片牆', to: '裁員名單/相片牆' })
  const now = await waysTo(page, trips, photo)
  expect(JSON.parse(now.own[1]).value).toMatchObject({
    total: 1,
    files: [{ id: photo.id, name: '清水寺.txt', folder: '照片', version: 1 }],
  })
  for (const at of ['rows', 'filled'] as const) expect(now[at][1]).toContain(`清水寺.txt (${photo.id})`)
  expect(now.sql[1]).toContain('清水寺.txt')
  expect([now.picture, now.version]).toEqual([
    [200, '樓梯'],
    [200, '樓梯'],
  ])
  expect(now.library).toEqual(nothing)
  for (const [, body] of Object.values(now)) {
    expect(body).not.toMatch(/薪資|法務|裁員|小安|小博|updatedBy|deletedAt|usr_|agt_/)
    expect(body).not.toContain(secret.id)
  }
  for (const version of [0, 1]) expect(await said(s.fetch(page.fileUrl(secret.id, version)))).toEqual(none)

  // Each as it is now: not as it was, and not once it is in the trash.
  expect((await keep(member, '清水寺.txt', '整修中', '照片')).version).toBe(2)
  expect(await said(s.fetch(page.fileUrl(photo.id, 0)))).toEqual([200, '整修中'])
  expect(await said(s.fetch(page.fileUrl(photo.id, 1)))).toEqual(none)
  await files.write('files.delete', { fileIds: [photo.id] })
  expect((await listed(page, 'files.list_own')).total).toBe(0)
  for (const version of [0, 2]) expect(await said(s.fetch(page.fileUrl(photo.id, version)))).toEqual(none)
})

test('they keep nothing: no upload begins, goes on or ends for them, and nothing is renamed or deleted', async () => {
  const { project, files, app } = await setup()
  const member = await asMember(bo, project, app)
  const photo = await keep(member, '清水寺.txt', '樓梯')
  const page = await comeByLink(project, app, true)
  const basis = await files.basis()
  const uploadId = await begin(member, '還沒傳.txt', 1)
  const tries = [
    page.api('files.start_own_upload', { name: 'x.txt', size: 1 }),
    page.api('files.upload', { basis, uploadId }),
    page.api('files.cancel_upload', { uploadId }),
    page.api('files.rename', { basis, fileId: photo.id, name: 'x.txt' }),
    page.api('files.delete', { basis, fileIds: [photo.id] }),
    send(page, uploadId, 'x'),
    send(page, 'upl_nothing', 'x'),
  ]
  for (const r of await Promise.all(tries)) expect(r.status).toBe(404)
  expect(await files.basis()).toBe(basis)
  // It was still there for whoever began it.
  expect((await send(member, uploadId, 'x')).status).toBe(200)
})

test('the library is a matter of its own: with both agreed each list says what it should, and a version that asks for it waits', async () => {
  const { project, trips, app, repo, secret } = await setup()
  const member = await asMember(bo, project, app)
  const photo = await keep(member, '清水寺.txt', '樓梯', '照片')
  await comeByLink(project, app, true)
  await release(repo, project, app, { write: [trips], files: true })
  expect((await overview(s.world, ann.session, project, app)).access).toMatchObject({
    asksForMore: true,
    exposes: [{ id: trips }, { ...own(), added: false }, { ...all, added: true }],
  })
  const page = await comeByLink(project, app, false)
  expect((await page.api('files.list', {})).status).toBe(404)
  for (const version of [0, 1]) expect((await s.fetch(page.fileUrl(secret.id, version))).status).toBe(404)
  expect((await listed(page, 'files.list_own')).files.map((f) => f.id)).toEqual([photo.id])

  await openTo(s.world, ann, project, app, 'link')
  expect((await listed(page, 'files.list_own')).files.map((f) => f.id)).toEqual([photo.id])
  const [status, body] = await said(page.api('files.list', {}))
  expect([
    status,
    JSON.parse(body)
      .value.files.map((f: Kept) => f.id)
      .sort(),
  ]).toEqual([200, [photo.id, secret.id].sort()])
  expect(body).not.toMatch(/appFolders|updatedBy|deletedAt|usage|小安|小博|usr_/)
  expect(await said(s.fetch(page.fileUrl(secret.id, 0)))).toEqual([200, '機密'])
})

test('an app that declares the library lists its own files before it has any, so they are not asked about twice', async () => {
  const { project, app, repo } = await setup()
  await release(repo, project, app, { files: true })
  const page = await comeByLink(project, app, true)
  expect(await listed(page, 'files.list_own')).toMatchObject({ total: 0, files: [] })
  const photo = await keep(await asMember(bo, project, app), '清水寺.txt', '樓梯')
  expect((await overview(s.world, ann.session, project, app)).access.asksForMore).toBe(false)
  expect((await listed(page, 'files.list_own')).files.map((f) => f.id)).toEqual([photo.id])
})

test("what an owner agreed to before the app's own files were listed does not count for them", async () => {
  const { project, app, repo } = await setup()
  await release(repo, project, app, { files: true })
  await comeByLink(project, app, true)
  s.world.aina.aina.db.run('UPDATE app_access SET agreed = ? WHERE node_id = ?', ['{"nodes":[],"library":true}', app])
  expect((await overview(s.world, ann.session, project, app)).access.exposes).toEqual([
    { ...own(), added: true },
    { ...all, added: false },
  ])
  const page = await comeByLink(project, app, false)
  expect((await page.api('files.list', {})).status).toBe(200)
  expect((await page.api('files.list_own', {})).status).toBe(404)
})
