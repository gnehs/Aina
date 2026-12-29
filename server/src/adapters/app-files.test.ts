/** An app's own folder in the file library (docs/decisions/25), through its own address as a browser uses it. */

import { afterAll, test as bunTest, describe, expect } from 'bun:test'
import { filePolicy } from '../actions/files'
import type { NodeId, ProjectId } from '../core/ids'
import { eraseTable } from '../core/table'
import { limits } from '../kinds/database/model'
import { appFileLimits } from '../kinds/files/library'
import { appFoldersTable } from '../kinds/files/tables'
import { ainaJson } from '../testing/aina-json'
import { addVersion, checkout, createNode, openTo, overview, publish, serveWorld, visitor } from '../testing/apps'
import { bytesOf, filesClient } from '../testing/files'
import { sideBySide } from '../testing/side-by-side'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

type Own = { id: string; name: string; folder: string; version: number }
type Answer = { status: number; body: { ok: boolean; value?: Own; received?: number; error?: { message: string } } }

/** A server with three people. Each test makes projects of its own there. */
function setUp() {
  const s = serveWorld()
  const [ann, bo, vi] = [s.world.user('小安'), s.world.user('小博'), s.world.user('小薇')]
  let n = 0

  /**
   * A project of its own with some apps in it, each live. With a `manifest` they are pushed and built from it,
   * which takes most of a second. Without one they declare nothing, and are there as if they had been.
   */
  async function setup(titles: readonly string[], manifest: object | null = null, hide = false) {
    const w = s.world
    const project = await w.createProject(ann, `專案${++n}`)
    w.grant(bo, project, 'use', ann)
    w.grant(vi, project, 'view', ann)
    const agent = w.agent(ann, `寫的${n}`)
    const ids: NodeId[] = []
    for (const title of titles) ids.push(await createNode(w, ann.session, project, 'app', title))
    if (manifest) await push(project, w.agentToken(agent), ids, manifest)
    const apps: { id: NodeId; url: string; previewUrl: string }[] = []
    for (const id of ids) {
      if (manifest) {
        const [build] = (await overview(w, ann.session, project, id)).versions
        await publish(w, ann, project, id, build?.buildId ?? null)
        await openTo(w, ann, project, id, 'members')
      } else {
        const buildId = addVersion(w.aina.stores.get(project), id, `${n}`).id
        await publish(w, ann, project, id, buildId)
        const access = { nodeId: id, level: 'members', buildId, shown: [] }
        await w.ok(ann.session, 'apps.set_access', { projectId: project, ...access })
      }
      // Asked by someone who only uses it: for its owner Aina would begin to build what is in the repo.
      const { live, versions } = await overview(w, bo.session, project, id)
      if (hide) w.hide(ann, project, id)
      apps.push({ id, url: live?.url ?? '', previewUrl: versions[0]?.previewUrl ?? '' })
    }
    const [app] = apps
    if (!app) throw new Error('setup: no app')
    return { project, agent, apps, app, files: filesClient(w, ann, project, s.site), clock: clockOf(project) }
  }
  async function push(project: ProjectId, token: string, ids: readonly NodeId[], manifest: object) {
    const repo = await checkout(s, project, token)
    for (const id of ids) {
      const { folder } = await overview(s.world, ann.session, project, id)
      repo.write({
        [`${folder}/aina.json`]: ainaJson(manifest),
        [`${folder}/src/main.tsx`]: `document.title='${n}'`,
      })
    }
    expect((await repo.push()).code).toBe(0)
  }
  const clockOf = (projectId: ProjectId) => async () =>
    (await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis

  /** The app at `url` in someone's browser. */
  async function using(who: TestUser, url: string) {
    const opened = await visitor(s, s.world.login(who.id)).open(url)
    expect(opened.status).toBe(200)
    const api = async (action: string, input: object): Promise<Answer> => {
      const r = await opened.api(action, input)
      return { status: r.status, body: (await r.json()) as Answer['body'] }
    }
    const page = {
      api,
      ask: opened.ask,
      meta: opened.meta,
      /** By the address the SDK makes, which is all a picture on the page has. Without a version: the current one. */
      read: (id: string, version = 0) => s.fetch(opened.fileUrl(id, version)),
      start: (name: string, size: number, more: object = {}) =>
        api('files.start_own_upload', { name, size, ...more }) as Promise<
          Answer & { body: { value?: { uploadId: string; chunkBytes: number } } }
        >,
      async send(
        uploadId: string,
        offset: number,
        piece: string | Uint8Array,
        headers: Record<string, string> = {},
      ): Promise<Answer> {
        const r = await opened.ask(`uploads/${uploadId}?offset=${offset}`, {
          method: 'PUT',
          headers,
          body: bytesOf(piece),
        })
        return { status: r.status, body: (await r.json()) as Answer['body'] }
      },
      async upload(name: string, content: string | Uint8Array, more: object = {}): Promise<Own> {
        const started = await page.start(name, bytesOf(content).length, more)
        const r = await page.send(started.body.value?.uploadId ?? '', 0, content)
        if (!r.body.value) throw new Error(JSON.stringify([started, r]))
        return r.body.value
      },
      async list(input: object = {}) {
        const r = await api('files.list_own', input)
        return (r.body.value as unknown as { files: Own[] }).files.map((f) =>
          f.folder ? `${f.folder}/${f.name}` : f.name,
        )
      },
    }
    return page
  }
  /** Asks with a view link, as someone without an account. */
  async function throughLink(
    project: ProjectId,
    link: { nodeId: NodeId | null; library: boolean },
    action: string,
    input: object = {},
  ) {
    const w = s.world
    const { links } = await w.ok<{ links: { nodeId: string | null; url: string }[] }>(ann.session, 'links.open', {
      projectId: project,
      ...link,
    })
    const secret = links.find((l) => l.nodeId === link.nodeId)?.url.split('#')[1]
    const post = (path: string, body: object, cookie = '') =>
      s.fetch(`${s.site}/api/shared/${path}`, {
        method: 'POST',
        headers: { origin: s.site, 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      })
    const opened = await post('open', { secret })
    const { value } = (await opened.json()) as { value: { linkId: string } }
    const cookie = opened.headers.get('set-cookie')?.split(';')[0]
    const r = await post(`${value.linkId}/actions/${action}`, { projectId: project, ...input }, cookie)
    return (await r.json()) as { value: { files: Own[]; appFolders: unknown[] } }
  }

  return { s, ann, bo, vi, setup, using, throughLink, tidy: async () => undefined, end: s.close }
}
type Using = Awaited<ReturnType<ReturnType<typeof setUp>['using']>>
const openUpload = async (p: Using, name: string, size: number, more: object = {}) =>
  (await p.start(name, size, more)).body.value?.uploadId ?? ''
const paths = async (files: ReturnType<typeof filesClient>, input: object = {}) =>
  (await files.list(input)).files.map((f) => `${f.folder}/${f.name}`).sort()

const { test } = sideBySide(setUp)
afterAll(cleanupTempDirs)

describe('its own folder', () => {
  test('a view link shows its files only with the whole library, and not that they are of an app', async ({
    s,
    ann,
    bo,
    setup,
    using,
    throughLink,
  }) => {
    const { app, project } = await setup(['相片牆'])
    await (await using(bo, app.url)).upload('清水寺.txt', '很多樓梯')
    const doc = await createNode(s.world, ann.session, project, 'doc', '行程')
    const page = await throughLink(project, { nodeId: doc, library: false }, 'files.list')
    expect(page.value).toMatchObject({ files: [], appFolders: [] })
    const all = await throughLink(project, { nodeId: null, library: true }, 'files.list')
    expect(all.value.files).toMatchObject([{ folder: '相片牆', name: '清水寺.txt', updatedBy: null }])
    expect(all.value.appFolders).toEqual([])
  })

  test('without declaring anything it keeps, lists, reads, renames and deletes files there', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const { app, files, project } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    expect(await p.list()).toEqual([])
    const photo = await p.upload('清水寺.txt', '很多樓梯', { folder: '照片/京都' })
    expect(photo).toMatchObject({ name: '清水寺.txt', folder: '照片/京都', version: 1 })
    await p.upload('目錄.txt', '一')
    expect((await p.list()).sort()).toEqual(['照片/京都/清水寺.txt', '目錄.txt'].sort())
    expect(await p.list({ folder: '照片' })).toEqual(['照片/京都/清水寺.txt'])
    expect(await paths(files)).toEqual(['相片牆/照片/京都/清水寺.txt', '相片牆/目錄.txt'].sort())
    for (const version of [0, 1]) expect(await (await p.read(photo.id, version)).text()).toBe('很多樓梯')
    const basis = await files.basis()
    expect((await p.api('files.rename', { basis, fileId: photo.id, name: '清水.txt' })).body.value).toMatchObject({
      name: '清水.txt',
      folder: '照片/京都',
    })
    expect((await p.api('files.delete', { basis: basis + 1, fileIds: [photo.id] })).status).toBe(200)
    expect(await p.list()).toEqual(['目錄.txt'])
    expect(await paths(files, { deleted: true })).toEqual(['相片牆/照片/京都/清水.txt'])
    // Who, and through which app.
    const { changes } = await s.world.ok<{ changes: { action: string; actor: unknown; via: unknown }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project, limit: 10 },
    )
    for (const action of ['files.start_own_upload', 'files.upload', 'files.rename', 'files.delete']) {
      expect(changes.find((c) => c.action === action)).toMatchObject({
        actor: { kind: 'human', name: '小博' },
        via: { kind: 'app', appId: app.id },
      })
    }
  })

  test('files of one name stay beside each other, unless a new version is asked for', async ({ bo, setup, using }) => {
    const { app } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('image.jpg', '一')
    expect(await p.upload('image.jpg', '二')).toMatchObject({ name: 'image (2).jpg', version: 1 })
    expect(await p.upload('image.jpg', '三', { replace: true })).toMatchObject({ name: 'image.jpg', version: 2 })
    expect((await p.list()).sort()).toEqual(['image (2).jpg', 'image.jpg'])
  })

  test('a large file arrives in pieces, goes on where it stopped, and can be called off', async ({
    bo,
    setup,
    using,
  }) => {
    const { app, files } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    const id = await openUpload(p, '長.txt', 6)
    expect((await p.send(id, 0, '一')).body).toMatchObject({ ok: true, received: 3 })
    expect((await p.send(id, 0, '')).body).toMatchObject({ received: 3 })
    expect((await p.send(id, 3, '二')).body.value).toMatchObject({ name: '長.txt' })
    const dropped = await openUpload(p, '不要.txt', 6)
    await p.send(dropped, 0, '一')
    expect((await p.api('files.cancel_upload', { uploadId: dropped })).status).toBe(200)
    expect((await p.send(dropped, 3, '二')).status).toBe(404)
    expect(await paths(files)).toEqual(['相片牆/長.txt'])
  })

  test('finishing the same upload twice makes one file', async ({ bo, setup, using }) => {
    const { app, clock } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    const uploadId = await openUpload(p, '一次.txt', 0)
    await p.send(uploadId, 0, '')
    const basis = await clock()
    const again = await Promise.all([0, 1].map(() => p.api('files.upload', { uploadId, basis })))
    for (const r of again) expect([200, 404]).toContain(r.status)
    expect(await p.list()).toEqual(['一次.txt'])
  })
})

describe('a sender that never heard the answer', () => {
  test('is told the file is there, whether it was new or a new version, and nothing is made twice', async ({
    s,
    bo,
    setup,
    using,
  }) => {
    const { app, files } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    const first = await openUpload(p, '照片.txt', 3)
    const { body: heard } = await p.send(first, 0, '一')
    // The whole piece again, and the empty one the SDK asks with.
    for (const [offset, piece] of [
      [0, '一'],
      [0, ''],
      [3, ''],
    ] as const) {
      expect(await p.send(first, offset, piece)).toEqual({ status: 200, body: heard })
    }
    const second = await openUpload(p, '照片.txt', 3, { replace: true })
    const { body: replaced } = await p.send(second, 0, '二')
    expect(replaced.value).toMatchObject({ id: heard.value?.id, version: 2 })
    s.restart()
    const later = await using(bo, app.url)
    expect(await later.send(second, 0, '')).toEqual({ status: 200, body: replaced })
    expect(await paths(files)).toEqual(['相片牆/照片.txt'])
    expect(await (await later.read(heard.value?.id ?? '')).text()).toBe('二')
  })

  test('hears it when it asks while the first request is still being answered', async ({ bo, setup, using }) => {
    const { app, files } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    const id = await openUpload(p, '照片.txt', 3)
    // Sent again before the first has answered, as the SDK does when a connection breaks.
    const slow = p.send(id, 0, '一')
    let received = 0
    let heard: Own | undefined
    while (!heard) {
      const r = await p.send(id, received, received ? '' : '一')
      expect([200, 409]).toContain(r.status)
      received = r.body.received ?? received
      heard = r.body.value
    }
    const first = await slow
    expect([200, 409]).toContain(first.status)
    if (first.body.value) expect(first.body.value).toEqual(heard)
    expect(await paths(files)).toEqual(['相片牆/照片.txt'])
  })

  test('only the same person through the same app hears it, while they may still write, and not for ever', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const { apps, project } = await setup(['甲', '乙'])
    const [a, b] = [apps[0]?.url ?? '', apps[1]?.url ?? '']
    const mine = await using(ann, a)
    const own = await openUpload(mine, '她的.txt', 1)
    expect((await mine.send(own, 0, '1')).status).toBe(200)
    expect((await (await using(ann, apps[0]?.previewUrl ?? '')).send(own, 1, '')).status).toBe(404)
    const p = await using(bo, a)
    const id = await openUpload(p, '一.txt', 1)
    expect((await p.send(id, 0, '1')).status).toBe(200)
    expect((await mine.send(id, 1, '')).status).toBe(404)
    expect((await (await using(bo, b)).send(id, 1, '')).status).toBe(404)
    s.world.grant(bo, project, 'view', ann)
    expect((await p.send(id, 1, '')).status).toBe(404)
    s.world.grant(bo, project, 'use', ann)
    expect((await p.send(id, 1, '')).status).toBe(200)
    s.advance(filePolicy.appUploadIdleMs)
    expect((await (await using(bo, a)).send(id, 1, '')).status).toBe(404)
  })
})

describe('the folder follows the app', () => {
  test('renaming the app keeps the folder; renaming, moving or nesting the folder keeps the app in it', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const { app, files, project, clock } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    await s.world.ok(ann.session, 'tree.rename_node', {
      projectId: project,
      basis: await clock(),
      nodeId: app.id,
      title: '回憶',
    })
    await p.upload('二.txt', '二')
    expect(await paths(files)).toEqual(['相片牆/一.txt', '相片牆/二.txt'])
    const marks = async () => (await files.list()) as unknown as { appFolders: unknown }
    expect((await marks()).appFolders).toEqual([{ folder: '相片牆', nodeId: app.id, title: '回憶', icon: null }])
    expect(await overview(s.world, ann.session, project, app.id)).toMatchObject({ filesFolder: '相片牆' })
    await files.write('files.move_folder', { from: '相片牆', to: '旅行/照片' })
    expect((await p.list()).sort()).toEqual(['一.txt', '二.txt'])
    await files.write('files.move_folder', { from: '旅行', to: '出門' })
    await p.upload('三.txt', '三')
    expect(await paths(files)).toEqual(['出門/照片/一.txt', '出門/照片/三.txt', '出門/照片/二.txt'].sort())
  })

  test('a folder moved while a file is on its way still gets the file', async ({ bo, setup, using }) => {
    const { app, files } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    const id = await openUpload(p, '慢.txt', 6, { folder: '裡面' })
    await p.send(id, 0, '一')
    await files.write('files.move_folder', { from: '相片牆', to: '別處' })
    await files.upload('別人.txt', '別人的', '相片牆/裡面')
    expect((await p.send(id, 3, '二')).body.value).toMatchObject({ folder: '裡面' })
    expect(await paths(files)).toEqual(['別處/一.txt', '別處/裡面/慢.txt', '相片牆/裡面/別人.txt'].sort())
    expect((await p.list()).sort()).toEqual(['一.txt', '裡面/慢.txt'])
  })

  test('it is not merged with a folder that holds files of others', async ({ bo, setup, using }) => {
    const { app, files } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    await files.upload('合約.txt', '機密', '法務')
    await expect(files.write('files.move_folder', { from: '相片牆', to: '法務' })).rejects.toThrow('不能和它合併')
    await expect(files.write('files.move_folder', { from: '相片牆', to: '' })).resolves.toBeDefined()
    // Its files are at the top now, with everyone's: it starts over in a folder of its own.
    expect(await p.list()).toEqual([])
    await p.upload('二.txt', '二')
    expect(await paths(files)).toEqual(['/一.txt', '法務/合約.txt', '相片牆/二.txt'].sort())
  })

  test('nor given the name of a folder Aina saves into herself', async ({ bo, setup, using }) => {
    const { app, files } = await setup(['匯出'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    expect(await paths(files)).toEqual(['匯出 (2)/一.txt'])
    for (const to of ['匯出', '瀏覽器下載']) {
      await expect(files.write('files.move_folder', { from: '匯出 (2)', to })).rejects.toThrow(
        'Aina 自己放檔案的資料夾',
      )
    }
    await files.write('files.move_folder', { from: '匯出 (2)', to: '備份/匯出' })
    expect(await p.list()).toEqual(['一.txt'])
  })

  test('its files moved to the top and a new folder begun, undoing the move says why it cannot be the old one', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const { app, files, project } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    await files.write('files.move_folder', { from: '相片牆', to: '牆' })
    await files.write('files.move_folder', { from: '牆', to: '' })
    const { changes } = await s.world.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', {
      projectId: project,
      limit: 1,
    })
    await p.upload('二.txt', '二')
    const undo = (resolutions: object[]) =>
      s.world.invoke(ann.session, 'history.undo', { projectId: project, changeId: changes[0]?.id, resolutions })
    const refused = await undo([])
    if (refused.ok || refused.error.code !== 'undo_conflict') throw new Error(JSON.stringify(refused))
    const [clash] = refused.error.conflicts
    expect(clash).toMatchObject({ table: appFoldersTable.name, rule: expect.stringContaining('後來有了新的資料夾') })
    // The files go back without the folder being the app's again.
    expect(await undo([{ table: clash?.table, key: clash?.key, choice: 'keep' }])).toMatchObject({ ok: true })
    expect(await paths(files)).toEqual(['牆/一.txt', '相片牆/二.txt'].sort())
    expect(await p.list()).toEqual(['二.txt'])
  })

  test('everything in it deleted, the next file goes to the same place; undoing the first file keeps the folder', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const { app, files, project } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    const first = await p.upload('一.txt', '一')
    await files.write('files.move_folder', { from: '相片牆', to: '牆' })
    await files.write('files.delete', { fileIds: [first.id] })
    await p.upload('二.txt', '二')
    expect(await paths(files)).toEqual(['牆/二.txt'])
    const { changes } = await s.world.ok<{ changes: { id: string; action: string }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project, limit: 1 },
    )
    await s.world.ok(ann.session, 'history.undo', { projectId: project, changeId: changes[0]?.id })
    expect(await p.list()).toEqual([])
    await p.upload('三.txt', '三')
    expect(await paths(files)).toEqual(['牆/三.txt'])
  })

  test('two apps of one name, and a folder someone already had, each stay apart', async ({ bo, setup, using }) => {
    const { apps, files } = await setup(['相片牆', '相片牆'])
    await files.upload('舊的.txt', '人的', '相片牆')
    const [a, b] = await Promise.all(apps.map((x) => using(bo, x.url)))
    await a?.upload('甲.txt', '甲')
    await b?.upload('乙.txt', '乙')
    expect(await a?.list()).toEqual(['甲.txt'])
    expect(await b?.list()).toEqual(['乙.txt'])
    expect(await paths(files)).toEqual(['相片牆 (2)/甲.txt', '相片牆 (3)/乙.txt', '相片牆/舊的.txt'].sort())
  })

  test('the app deleted leaves the files; restored, it has them again', async ({ s, ann, bo, setup, using }) => {
    const { app, files, project, clock } = await setup(['相片牆'])
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    const node = async (action: string) =>
      s.world.ok(ann.session, action, { projectId: project, basis: await clock(), nodeId: app.id })
    const marks = async () => ((await files.list()) as unknown as { appFolders: unknown[] }).appFolders
    await node('tree.delete_node')
    expect([await paths(files), await marks()]).toEqual([['相片牆/一.txt'], []])
    await node('tree.restore_node')
    expect(await marks()).toHaveLength(1)
    // Restored, it is open to nobody else until its owner says so again.
    expect((await visitor(s, s.world.login(bo.id)).open(app.url)).status).toBe(404)
    await openTo(s.world, ann, project, app.id, 'members')
    expect(await (await using(bo, app.url)).list()).toEqual(['一.txt'])
  })

  test('an app kept from agents does not have its title in the library, nor is an agent told whose folder it is', async ({
    s,
    bo,
    setup,
    using,
  }) => {
    const { app, files, project, agent } = await setup(['裁員名單'], null, true)
    const p = await using(bo, app.url)
    await p.upload('一.txt', '一')
    expect(await paths(files)).toEqual(['APP 檔案/一.txt'])
    const session = s.world.agentSession(agent)
    const listed = await s.world.invoke(session, 'files.list', { projectId: project })
    expect(JSON.stringify(listed)).toContain('一.txt')
    const moved = await s.world.invoke(session, 'files.move_folder', {
      projectId: project,
      basis: await files.basis(),
      from: 'APP 檔案',
      to: '別處',
      reason: '整理',
    })
    expect(moved.ok).toBe(true)
    const history = await s.world.invoke(session, 'history.read_changes', { projectId: project, limit: 20 })
    for (const said of [listed, moved]) {
      expect(JSON.stringify(said)).not.toContain(app.id)
      expect(JSON.stringify(said)).not.toContain('裁員名單')
    }
    expect(JSON.stringify(history)).not.toContain('裁員名單')
    expect(await p.list()).toEqual(['一.txt'])
  })
})

describe('nothing outside its folder', () => {
  test('files of people and of other apps are not there to read, list, rename, delete or replace', async ({
    ann,
    setup,
    using,
  }) => {
    const { apps, files, clock } = await setup(['甲', '乙'])
    const [a, b] = await Promise.all(apps.map((x) => using(ann, x.url)))
    if (!a || !b) throw new Error('setup')
    await a.upload('甲.txt', '甲')
    const theirs = await b.upload('乙.txt', '乙')
    const persons = await files.upload('合約.txt', '機密', '法務')
    const before = await paths(files)
    for (const f of [theirs, persons]) {
      expect((await a.read(f.id, 1)).status).toBe(404)
      const basis = await clock()
      expect((await a.api('files.rename', { basis, fileId: f.id, name: '我的' })).status).toBe(404)
      expect((await a.api('files.delete', { basis, fileIds: [f.id] })).status).toBe(404)
    }
    expect(await a.list()).toEqual(['甲.txt'])
    for (const action of [
      'files.move',
      'files.move_folder',
      'files.restore',
      'files.start_upload',
      'files.upload_url',
    ]) {
      expect((await a.api(action, {})).status).toBe(404)
    }
    expect(await paths(files)).toEqual(before)
  })

  test('declaring the library lets it read there and still not write', async ({ ann, setup, using }) => {
    const { app, files, clock } = await setup(['甲'], { files: true })
    const p = await using(ann, app.url)
    const contract = await files.upload('合約.txt', '機密', '法務')
    expect(await (await p.read(contract.id, 1)).text()).toBe('機密')
    const basis = await clock()
    for (const [action, input] of [
      ['files.rename', { basis, fileId: contract.id, name: '我的' }],
      ['files.delete', { basis, fileIds: [contract.id] }],
    ] as const) {
      const r = await p.api(action, input)
      expect([r.status, r.body.error?.message]).toEqual([409, 'APP 只能改自己資料夾裡的檔案'])
    }
    expect(await paths(files)).toEqual(['法務/合約.txt'])
  })

  test('no name of a folder or a file leads out', async ({ ann, setup, using }) => {
    const { app, files } = await setup(['甲'])
    const p = await using(ann, app.url)
    await files.upload('合約.txt', '機密', '法務')
    for (const folder of ['..', '../法務', '照片/../../法務', '/法務', '法務/', './法務', 'a\\..\\b', 'a\u0000b']) {
      const r = await p.start('合約.txt', 1, { folder, replace: true })
      if (r.status === 200) await p.send(r.body.value?.uploadId ?? '', 0, 'x')
      else expect(r.status).toBe(422)
    }
    for (const name of ['../../法務/合約.txt', '..', '/etc/passwd']) {
      const r = await p.start(name, 1, { replace: true })
      if (r.status === 200) await p.send(r.body.value?.uploadId ?? '', 0, 'x')
    }
    const { files: all } = await files.list()
    expect(all.filter((f) => f.folder !== '甲' && !f.folder.startsWith('甲/')).map((f) => [f.name, f.version])).toEqual(
      [['合約.txt', 1]],
    )
  })

  test('a write refused because of someone else says nothing of what is above its folder', async ({
    bo,
    setup,
    using,
  }) => {
    for (const manifest of [{}, { files: true }]) {
      const { app, files, clock } = await setup(['相片牆'], manifest)
      const p = await using(bo, app.url)
      const file = await p.upload('一.txt', '一', { folder: '照片' })
      const basis = await clock()
      await files.write('files.move_folder', { from: '相片牆', to: '裁員名單/相片牆' })
      for (const [action, input] of [
        ['files.rename', { fileId: file.id, name: '二.txt' }],
        ['files.delete', { fileIds: [file.id] }],
      ] as const) {
        const { status, body } = await p.api(action, { basis, ...input })
        expect(status).toBe(409)
        expect(body.error).toMatchObject({ code: 'conflict', rows: [{ current: { folder: '照片', name: '一.txt' } }] })
        expect(JSON.stringify(body)).not.toContain('裁員')
      }
    }
    // No write of an app changes this row once it is there. If one ever does, it is told the same way.
    const own = { path: '裁員名單/牆', holds: (f: string) => f === '裁員名單/牆', taken: () => false }
    const reader = { get: () => null, list: () => [], findNode: () => null, wholeProject: () => false }
    const row = { folder_id: 'afd_1', node_id: 'nd_1', folder: '裁員名單/牆' }
    expect(eraseTable(appFoldersTable).shownTo(row, { ...reader, appFolder: () => own })).toEqual({
      folder_id: 'afd_1',
      node_id: '',
      folder: '',
    })
  })

  test("another app's folder inside its own is not its own", async ({ ann, setup, using }) => {
    const { apps, files, clock } = await setup(['甲', '乙'])
    const [a, b] = await Promise.all(apps.map((x) => using(ann, x.url)))
    if (!a || !b) throw new Error('setup')
    await a.upload('甲.txt', '甲')
    const theirs = await b.upload('乙.txt', '乙')
    await files.write('files.move_folder', { from: '乙', to: '甲/乙' })
    expect(await a.list()).toEqual(['甲.txt'])
    expect((await a.read(theirs.id, 1)).status).toBe(404)
    expect((await a.api('files.delete', { basis: await clock(), fileIds: [theirs.id] })).status).toBe(404)
    // Said before anything of the file is sent, and again at the end for a folder that moved there meanwhile.
    expect((await a.start('乙.txt', 6, { folder: '乙', replace: true })).status).toBe(404)
    expect((await a.start('乙.txt', 6, { folder: '乙/裡面' })).status).toBe(404)
    const early = await openUpload(a, '丙.txt', 3, { folder: '搬來的' })
    await files.write('files.move_folder', { from: '甲/乙', to: '甲/搬來的' })
    expect((await a.send(early, 0, '丙')).status).toBe(404)
    expect(await b.list()).toEqual(['乙.txt'])
    expect(await (await b.read(theirs.id)).text()).toBe('乙')
  })

  test("a file moved out of the folder is no longer the app's", async ({ ann, setup, using }) => {
    const { app, files, clock } = await setup(['甲'])
    const p = await using(ann, app.url)
    const f = await p.upload('一.txt', '一')
    const seen = await clock()
    await files.write('files.move', { fileIds: [f.id], folder: '人的' })
    expect((await p.read(f.id, 1)).status).toBe(404)
    for (const basis of [seen, await clock()]) {
      expect((await p.api('files.delete', { basis, fileIds: [f.id] })).status).toBe(404)
    }
  })
})

describe('an upload under way', () => {
  test('belongs to one person in one app', async ({ ann, bo, setup, using }) => {
    const { apps, files } = await setup(['甲', '乙'])
    const [a, b] = await Promise.all(apps.map((x) => using(ann, x.url)))
    const other = await using(bo, apps[0]?.url ?? '')
    if (!a || !b) throw new Error('setup')
    const id = await openUpload(a, '一.txt', 3)
    const inAina = await files.start('人的.txt', 3)
    for (const [who, uploadId] of [
      [b, id],
      [other, id],
      [a, inAina.uploadId],
    ] as const) {
      expect((await who.send(uploadId, 0, '一')).status).toBe(404)
      expect((await who.api('files.upload', { uploadId, basis: 0 })).status).toBe(404)
      await who.api('files.cancel_upload', { uploadId })
    }
    expect((await files.send(id, 0, '一')).status).toBe(404)
    // None of those tries took them away from who they belong to.
    expect((await a.send(id, 0, '一')).body.value).toMatchObject({ name: '一.txt' })
    expect((await files.send(inAina.uploadId, 0, '一')).body.value).toMatchObject({ folder: '' })
  })

  test('stops when the person may no longer write, at the next piece and at the end', async ({
    s,
    ann,
    setup,
    using,
  }) => {
    const { app, project, files } = await setup(['甲'])
    const w = s.world
    const di = w.user('小迪')
    w.grant(di, project, 'use', ann)
    const p = await using(di, app.url)
    const id = await openUpload(p, '一.txt', 6)
    const whole = await openUpload(p, '二.txt', 0)
    expect((await p.send(id, 0, '一')).status).toBe(200)
    w.grant(di, project, 'view', ann)
    expect((await p.send(id, 3, '二')).status).toBe(404)
    expect((await p.api('files.upload', { uploadId: whole, basis: 0 })).status).toBe(403)
    expect((await p.start('三.txt', 1)).status).toBe(403)
    expect(await paths(files)).toEqual([])
    await w.ok(ann.session, 'members.remove', { projectId: project, userId: di.id })
    expect((await p.send(id, 3, '二')).status).toBe(401)
  })

  test('a preview writes nothing, not even with an upload the live version began', async ({ ann, setup, using }) => {
    const { app, files, clock } = await setup(['甲'])
    const live = await using(ann, app.url)
    const kept = await live.upload('一.txt', '一')
    const id = await openUpload(live, '二.txt', 6)
    await live.send(id, 0, '一')
    const preview = await using(ann, app.previewUrl)
    expect(await preview.list()).toEqual(['一.txt'])
    const basis = await clock()
    for (const [action, input] of [
      ['files.start_own_upload', { name: '三.txt', size: 1 }],
      ['files.upload', { uploadId: id, basis }],
      ['files.cancel_upload', { uploadId: id }],
      ['files.rename', { basis, fileId: kept.id, name: '改' }],
      ['files.delete', { basis, fileIds: [kept.id] }],
    ] as const) {
      const r = await preview.api(action, input)
      expect([action, r.status, r.body.error?.message]).toEqual([
        action,
        409,
        '這是還沒上線的預覽，只能讀資料，不能寫入',
      ])
    }
    expect((await preview.send(id, 3, '二')).status).toBe(404)
    expect(await paths(files)).toEqual(['甲/一.txt'])
  })

  test('must come from its own page', async ({ s, ann, setup, using }) => {
    const { apps } = await setup(['甲', '乙'])
    const [a, b] = await Promise.all(apps.map((x) => using(ann, x.url)))
    if (!a || !b) throw new Error('setup')
    const id = await openUpload(a, '一.txt', 3)
    for (const origin of [s.site, 'https://evil.example']) {
      expect((await a.send(id, 0, '一', { origin })).status).toBe(403)
    }
    // Aina's own pages, a page with no token, and one with the token of another app or of what is no token.
    expect((await a.send(id, 0, '一', { 'sec-fetch-site': 'same-origin' })).status).toBe(404)
    const token = b.meta?.token
    for (const authorization of ['', 'Bearer none', `Bearer ${token}`]) {
      expect((await a.send(id, 0, '一', { authorization })).status).toBe(401)
    }
    const cookie = `aina_login=${s.world.login(ann.id)}`
    expect((await a.send(id, 0, '一', { authorization: '', cookie })).status).toBe(401)
    expect((await a.send(id, 0, '一')).body.value).toMatchObject({ name: '一.txt' })
  })

  test('a viewer reads and cannot keep anything', async ({ ann, vi, setup, using }) => {
    const { app } = await setup(['甲'])
    await (await using(ann, app.url)).upload('一.txt', '一')
    const p = await using(vi, app.url)
    expect(await p.list()).toEqual(['一.txt'])
    expect((await p.start('二.txt', 1)).status).toBe(403)
    expect(await (await p.ask('me')).json()).toMatchObject({ value: { canWrite: false } })
  })

  test('has limits: how long a piece is, and how many are open at once', async ({ ann, setup, using }) => {
    const { app } = await setup(['甲'])
    const p = await using(ann, app.url)
    const big = new Uint8Array(filePolicy.appChunkBytes + 1)
    const id = await openUpload(p, '大.bin', big.length)
    expect((await p.send(id, 0, big)).status).toBe(413)
    const opened = await Promise.all(Array.from({ length: filePolicy.maxPendingPerApp }, (_, i) => p.start(`${i}`, 1)))
    expect(opened.filter((r) => r.status === 200)).toHaveLength(filePolicy.maxPendingPerApp - 1)
    expect((await p.start('再一個', 1)).body.error?.message).toContain('同時進行的上傳太多了')
    const tooBig = await p.start('太大', 1e15)
    expect(tooBig.body.error?.message).toContain('檔案太大了')
  })

  test('an upload left behind gives its place back after an hour; one that goes on, or is done, holds none', async ({
    s,
    ann,
    setup,
    using,
  }) => {
    const { app } = await setup(['甲'])
    let p = await using(ann, app.url)
    const going = await openUpload(p, '慢.txt', 3)
    for (let i = 1; i < filePolicy.maxPendingPerApp; i++) await openUpload(p, `${i}`, 1)
    expect((await p.start('再一個', 1)).status).toBe(409)
    s.advance(filePolicy.appUploadIdleMs - 60_000)
    p = await using(ann, app.url)
    expect((await p.start('還是滿的', 1)).status).toBe(409)
    expect((await p.send(going, 0, '1')).body.received).toBe(1)
    s.advance(60_000)
    for (let i = 0; i < filePolicy.maxPendingPerApp + 1; i++) await p.upload(`完成${i}`, '1')
    expect((await p.send(going, 1, '23')).body.value).toMatchObject({ name: '慢.txt' })
  })
})

test('what someone uploaded never runs as the app: only pictures, sound and video are shown', async ({
  ann,
  setup,
  using,
}) => {
  const { app } = await setup(['甲'])
  const p = await using(ann, app.url)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  const served = async (name: string, content: string | Uint8Array) => {
    const f = await p.upload(name, content)
    const { headers } = await p.read(f.id)
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    const csp = headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'none'")
    expect(csp).toMatch(/sandbox$/)
    return [headers.get('content-type'), headers.get('content-disposition')?.split(';')[0]]
  }
  for (const [name, content] of [
    ['a.html', '<script>top.stolen = 1</script>'],
    ['a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'],
    ['a.js', 'top.stolen = 1'],
    ['a.png', '<script>top.stolen = 1</script>'],
  ] as const) {
    expect(await served(name, content)).toEqual(['application/octet-stream', 'attachment'])
  }
  expect(await served('b.png', png)).toEqual(['image/png', 'inline'])
})

describe('beside the rows it keeps', () => {
  test('an uploaded file goes into a cell, and files it cannot see are left there without a word', async ({
    s,
    ann,
    bo,
    setup,
    using,
  }) => {
    const w = s.world
    const { app, files, project, agent, clock } = await setup(['甲'], {})
    const trips = await createNode(w, ann.session, project, 'database', '行程')
    await files.write('database.change_schema', { nodeId: trips, ops: [{ op: 'add', name: '照片', type: 'file' }] })
    const { folder } = await overview(w, ann.session, project, app.id)
    const repo = await checkout(s, project, w.agentToken(agent))
    repo.write({ [`${folder}/aina.json`]: ainaJson({ write: [trips] }) })
    await repo.push()
    const { versions } = await overview(w, ann.session, project, app.id)
    await publish(w, ann, project, app.id, versions[0]?.buildId ?? null)

    const p = await using(bo, app.url)
    const secret = await files.upload('薪資.txt', '機密', '法務')
    const added = await files.write<{ rows: { rowId: string }[] }>('database.write_rows', {
      nodeId: trips,
      rows: [{ cells: { 名稱: '清水寺', 照片: [secret.id] } }],
    })
    const rowId = added.rows[0]?.rowId
    const cell = async () => JSON.stringify((await p.api('database.query', { nodeId: trips })).body.value)
    const unseen = async () => {
      const filter = [{ column: '照片', op: 'not_empty' }]
      const said = [
        await cell(),
        JSON.stringify((await p.api('database.query', { nodeId: trips, filter })).body.value),
        JSON.stringify((await p.api('database.sql', { sql: 'SELECT * FROM "行程"' })).body.value),
      ]
      for (const body of said) for (const word of [secret.id, '薪資', '法務']) expect(body).not.toContain(word)
      return JSON.parse(said[1] ?? '').total
    }
    expect(await unseen()).toBe(0)

    const photo = await p.upload('寺.txt', '樓梯')
    const write = async (value: unknown) =>
      p.api('database.write_rows', { nodeId: trips, basis: await clock(), rows: [{ rowId, cells: { 照片: value } }] })
    expect((await write([photo.id])).status).toBe(200)
    expect(await cell()).toContain(`寺.txt (${photo.id})`)
    expect(await unseen()).toBe(1)
    const stored = async () => {
      const r = await w.ok<{ rows: { cells: Record<string, string[]> }[] }>(ann.session, 'database.query', {
        projectId: project,
        nodeId: trips,
      })
      return r.rows[0]?.cells.照片
    }
    expect((await stored())?.sort()).toEqual([`寺.txt (${photo.id})`, `薪資.txt (${secret.id})`].sort())
    // Naming one it cannot see is answered as one that does not exist; emptying the cell takes only its own.
    const [named, madeUp] = [await write([secret.id]), await write([secret.id.replace(/.$/, '0')])]
    expect(named.status).toBe(422)
    expect(JSON.stringify(named.body).replaceAll(secret.id, '')).toBe(
      JSON.stringify(madeUp.body).replaceAll(secret.id.replace(/.$/, '0'), ''),
    )
    expect((await write(null)).status).toBe(200)
    expect(await stored()).toEqual([`薪資.txt (${secret.id})`])

    // Together with the ones it cannot see there is one too many: it is told, and none of them goes.
    const more: string[] = []
    while (more.length < limits.links) more.push((await p.upload(`${more.length}`, `${more.length}`)).id)
    const refused = await write(more)
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([422, expect.stringContaining('最多放')])
    expect(await stored()).toEqual([`薪資.txt (${secret.id})`])
    expect((await write(more.slice(1))).status).toBe(200)
    expect(await stored()).toHaveLength(limits.links)
  })
})

describe('sheets', () => {
  test('it writes a range of a sheet it declared, and an old position is refused', async ({
    s,
    ann,
    bo,
    vi,
    setup,
    using,
  }) => {
    const w = s.world
    const { app, files, project, agent, clock } = await setup(['甲'], {})
    const budget = await createNode(w, ann.session, project, 'sheet', '預算')
    const shown = await createNode(w, ann.session, project, 'sheet', '去年')
    const { folder } = await overview(w, ann.session, project, app.id)
    const repo = await checkout(s, project, w.agentToken(agent))
    repo.write({ [`${folder}/aina.json`]: ainaJson({ write: [budget], read: [shown] }) })
    expect((await repo.push()).out).toContain('建置成功')
    const { versions } = await overview(w, ann.session, project, app.id)
    await publish(w, ann, project, app.id, versions[0]?.buildId ?? null)

    const p = await using(bo, app.url)
    const tab = '工作表1'
    const edit = (nodeId: string, basis: number, range: string, values: unknown[][]) =>
      p.api('sheet.edit_range', { nodeId, basis, tab, range, values })
    const read = async (range: string) =>
      ((await p.api('sheet.read', { nodeId: budget, tab, range })).body.value as unknown as { values: unknown }).values
    expect(
      (
        await edit(budget, await clock(), 'A1:B2', [
          ['機票', 100],
          ['合計', '=B1*2'],
        ])
      ).status,
    ).toBe(200)
    expect(await read('A1:B2')).toEqual([
      ['機票', 100],
      ['合計', 200],
    ])

    const seen = await clock()
    await files.write('sheet.edit_structure', { nodeId: budget, tab, op: 'insert', at: '1', count: 1 })
    expect((await edit(budget, seen, 'B1', [[999]])).status).toBe(409)
    expect(await read('A2:B2')).toEqual([['機票', 100]])

    const refused = await edit(shown, await clock(), 'A1', [[1]])
    expect([refused.status, refused.body.error?.message]).toEqual([409, expect.stringContaining('沒有宣告要寫入')])
    const other = await createNode(w, ann.session, project, 'sheet', '別的')
    expect((await edit(other, await clock(), 'A1', [[1]])).status).toBe(404)
    const structure = { nodeId: budget, basis: await clock(), tab, op: 'delete', at: '1' }
    expect((await p.api('sheet.edit_structure', structure)).status).toBe(404)
    const viewer = await using(vi, app.url)
    const byViewer = { nodeId: budget, basis: await clock(), tab, range: 'A1', values: [[1]] }
    expect((await viewer.api('sheet.edit_range', byViewer)).status).toBe(403)
  })
})

// By itself: how much fits is changed for every server there is.
bunTest(
  'a full folder takes nothing more, and still takes a new version of what is in it',
  async () => {
    const { ann, setup, using, end } = setUp()
    const { app, files } = await setup(['甲'])
    const p = await using(ann, app.url)
    await files.upload('別人的.txt', '不算在內')
    const most = appFileLimits.files
    appFileLimits.files = 2
    try {
      await p.upload('一.txt', '1')
      const [last, late] = [await openUpload(p, '二.txt', 1), await openUpload(p, '三.txt', 1)]
      expect((await p.send(last, 0, '2')).status).toBe(200)
      const refused = await p.send(late, 0, '3')
      expect([refused.status, refused.body.error?.message]).toEqual([409, expect.stringContaining('2')])
      expect((await p.start('四.txt', 1)).status).toBe(409)
      expect((await p.upload('一.txt', '新的', { replace: true })).version).toBe(2)
      const sneaked = await openUpload(p, '五.txt', 1, { replace: true })
      expect((await p.send(sneaked, 0, '5')).status).toBe(409)
      expect(await p.list()).toEqual(['一.txt', '二.txt'])
    } finally {
      appFileLimits.files = most
      await end()
    }
  },
  30_000,
)
