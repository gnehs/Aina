/** The page of notifications (docs/decisions/76): what each person is told of, and what they are not. */

import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { builds } from '../apps/builds'
import { addRun } from '../apps/runs'
import type { ActorSnapshot, Session } from '../core/actor'
import type { AppManifest } from '../core/apps'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import type { ErrorNotice, WaitingNotice } from '../core/notices'
import { text } from '../core/text'
import { addVersion, createNode, publish } from '../testing/apps'
import { hour, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

setDefaultTimeout(60_000)
const worlds: World[] = []
afterEach(() => {
  for (const w of worlds.splice(0)) w.close()
  stopServices()
  cleanupTempDirs()
})

type Notices = { waiting: WaitingNotice[]; errors: ErrorNotice[] }
const current = (w: World, s: Session) => w.ok<Notices>(s, 'notices.current', {})
const waiting = async (w: World, who: TestUser) => (await current(w, who.session)).waiting.map((n) => n.what)
const errors = async (w: World, who: TestUser) => (await current(w, who.session)).errors

const bot: ActorSnapshot = { kind: 'automation', source: 'test', authorizedBy: 'platform' }
const source = { nodeId: '' as NodeId, commit: 'c', message: 'm', by: bot }
const issue = { file: 'app.tsx', line: 1, column: 1, message: '少了一個括號', source: null }
const failBuild = (w: World, project: ProjectId, app: NodeId, input: string, at = new Date().toISOString()) =>
  builds.add(w.aina.stores.get(project), { ...source, nodeId: app, input, at }, { issues: [issue] })

/** A project with its owner, a developer, one who only uses it and an app. */
async function team() {
  const w = createWorld()
  worlds.push(w)
  const [ann, dev, user] = [w.user('小安'), w.user('阿寶'), w.user('小美')]
  const project = await w.createProject(ann)
  w.grant(dev, project, 'develop', ann)
  w.grant(user, project, 'use', ann)
  const app = await createNode(w, ann.session, project, 'app', '訂位')
  const store = () => w.aina.stores.get(project)
  const live = async (says: string) => {
    const version = addVersion(store(), app, says)
    await publish(w, ann, project, app, version.id)
    return version
  }
  const inPage = (build: BuildId, message: string, at = new Date().toISOString()) =>
    builds.addError(store(), app, { buildId: build, message, stack: '', path: '/' }, at)
  const onServer = (build: BuildId, at = new Date().toISOString(), who: string = ann.id) =>
    addRun(
      store(),
      app,
      {
        unit: { mode: 'live', build, who },
        what: { kind: 'fetch', method: 'GET', path: '/' },
        ...{ startedAt: at, ms: 5, status: 500, finished: true, cpuMs: null, memoryMb: null, output: '' },
        failure: { code: 'threw', detail: '' },
      },
      '',
      'server.ts:3',
      new Date(),
    )
  return { w, ann, dev, user, project, app, live, inPage, onServer }
}

describe('what waits', () => {
  test('a version an agent asks to have put live is for the owner, until it is live', async () => {
    const { w, ann, dev, project, app, live } = await team()
    await live('一')
    const next = addVersion(w.aina.stores.get(project), app, '二')
    builds.request(w.aina.stores.get(project), next.id, { at: new Date().toISOString(), note: '', by: bot })

    expect((await current(w, ann.session)).waiting).toEqual([
      { what: 'publish_asked', projectId: project, nodeId: app, title: '訂位', icon: null },
    ])
    expect(await waiting(w, dev)).toEqual([])
    // A newer one going live answers it too.
    await publish(w, ann, project, app, addVersion(w.aina.stores.get(project), app, '三').id)
    expect(await waiting(w, ann)).toEqual([])
  })

  test('a key the app is without is asked of whoever is to give it', async () => {
    const { w, ann, dev, project, app } = await team()
    const manifest: AppManifest = {
      ...{ read: [], write: [], files: false, sites: [] },
      connect: {
        photos: {
          url: 'https://photos.example.com',
          write: false,
          key: { of: 'project', header: 'x-key', prefix: '' },
        },
      },
    }
    builds.add(
      w.aina.stores.get(project),
      { ...source, nodeId: app, input: 'c', at: new Date().toISOString() },
      {
        files: [{ path: 'a.js', base64: '' }],
        map: '{}',
        server: null,
        ownCover: null,
        manifest,
        packages: [],
        notices: [],
      },
    )

    expect((await current(w, ann.session)).waiting).toMatchObject([{ what: 'connection', connection: 'photos' }])
    expect(await waiting(w, dev)).toEqual([])
  })

  test('a draft an agent made is its owner’s to keep', async () => {
    const w = createWorld()
    worlds.push(w)
    const ann = w.user('小安')
    const agent = w.agentSession(w.agent(ann, '小幫手'))
    const { id } = await w.ok<{ id: ProjectId }>(agent, 'projects.create', { name: '菜單', reason: '整理' })

    expect((await current(w, ann.session)).waiting).toEqual([{ what: 'draft', projectId: id }])
    await w.ok(ann.session, 'projects.activate', { projectId: id })
    expect(await waiting(w, ann)).toEqual([])
  })

  test('a new site and stopped automations are the owner’s, and go once handled', async () => {
    const x = await setup()
    worlds.push(x.w)
    const bo = x.w.user('阿寶')
    x.w.grant(bo, x.projectId, 'develop', x.ann)
    const t = await x.save(bo.session, { name: '回報', source: webhook, action: x.call() })

    const [site] = (await current(x.w, x.ann.session)).waiting
    expect(site).toMatchObject({ what: 'site_asked', names: ['回報'] })
    expect(await waiting(x.w, bo)).toEqual([])

    await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
    expect(await waiting(x.w, x.ann)).toEqual([])
    for (const action of ['projects.retire', 'projects.activate']) {
      await x.w.ok(x.ann.session, action, { projectId: x.projectId })
    }
    expect((await current(x.w, x.ann.session)).waiting).toMatchObject([
      { what: 'automation_stopped', triggers: [{ id: t.id, name: '回報', paused: 'archived' }] },
    ])
    expect(await waiting(x.w, bo)).toEqual([])
  })
})

describe('what went wrong', () => {
  test('a failing automation is one item for who develops, until it works again', async () => {
    const x = await setup()
    worlds.push(x.w)
    const [bo, mei] = [x.w.user('阿寶'), x.w.user('小美')]
    x.w.grant(bo, x.projectId, 'develop', x.ann)
    x.w.grant(mei, x.projectId, 'use', x.ann)
    await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
    x.service.answers(() => new Response('no', { status: 400 }))
    const t = await x.save(x.ann.session, { name: '回報', source: webhook, action: x.call() })
    const run = async () => {
      x.skip(hour)
      await x.post(t.url, '{}')
      await x.round()
    }
    await run()
    await run()

    const [failed] = await errors(x.w, bo)
    expect(failed).toMatchObject({ what: 'automation_failed', name: '回報', count: 2 })
    expect(await errors(x.w, mei)).toEqual([])

    // Seen by one of them, it stays for the other, and comes back when it fails again.
    const item = { projectId: x.projectId, item: failed?.item, at: failed?.lastAt }
    await x.w.ok(bo.session, 'notices.dismiss', { items: [item] })
    expect(await errors(x.w, bo)).toEqual([])
    expect(await errors(x.w, x.ann)).toHaveLength(1)
    await run()
    expect(await errors(x.w, bo)).toMatchObject([{ count: 3 }])

    x.service.answers(() => new Response('ok'))
    await run()
    expect(await errors(x.w, x.ann)).toEqual([])
  })

  test('a version that could not be built, until one can', async () => {
    const { w, dev, user, project, app } = await team()
    failBuild(w, project, app, 'a', '2026-01-01T00:00:00.000Z')
    failBuild(w, project, app, 'b', '2026-01-02T00:00:00.000Z')

    expect(await errors(w, dev)).toEqual([
      {
        ...{ what: 'build_failed', item: `build:${app}`, projectId: project, nodeId: app, title: '訂位', icon: null },
        ...{ count: 2, lastAt: '2026-01-02T00:00:00.000Z', said: 'app.tsx: 少了一個括號' },
      },
    ])
    expect(await errors(w, user)).toEqual([])
    addVersion(w.aina.stores.get(project), app, '一')
    expect(await errors(w, dev)).toEqual([])
  })

  test('one that only lacks a look is said in words for a person, and whether a version is still in use', async () => {
    const { w, dev, project, app } = await team()
    builds.add(
      w.aina.stores.get(project),
      {
        nodeId: app,
        input: 'a',
        commit: 'c',
        message: 'm',
        by: { kind: 'automation', source: 'test', authorizedBy: 'platform' },
        at: new Date().toISOString(),
      },
      { issues: [{ file: 'a', line: null, column: null, message: 'x', source: null, code: 'no_look' }] },
    )
    expect(await errors(w, dev)).toMatchObject([{ what: 'build_failed', said: text.apps.needsLook(false) }])
  })

  test('what the live version did wrong in pages and on its server, until another is live', async () => {
    const { w, dev, user, live, inPage, onServer } = await team()
    const one = await live('一')
    // Asked before anything went wrong: what is written to the log alone is seen all the same.
    expect(await errors(w, dev)).toEqual([])
    inPage(one.id, 'x is undefined')
    inPage(one.id, 'x is undefined')
    onServer(one.id)
    onServer(one.id, new Date().toISOString(), 'trigger trg_1')

    expect((await errors(w, dev)).map((e) => [e.what, e.count]).sort()).toEqual([
      ['app_error', 2],
      ['backend_failed', 1],
    ])
    expect(await errors(w, user)).toEqual([])
    await live('二')
    expect(await errors(w, dev)).toEqual([])
  })
})

describe('who is told', () => {
  test('access taken back and archiving take it away at once', async () => {
    const { w, ann, dev, project, app } = await team()
    failBuild(w, project, app, 'a')
    expect(await errors(w, dev)).toHaveLength(1)

    await w.ok(ann.session, 'members.remove', { projectId: project, userId: dev.id })
    expect(await errors(w, dev)).toEqual([])
    await w.ok(ann.session, 'projects.retire', { projectId: project })
    expect(await errors(w, ann)).toEqual([])
  })

  test('nothing of a project one does not develop can be marked, as if it were not there', async () => {
    const { w, user, project } = await team()
    const stranger = w.user('阿強')
    const mark = (who: TestUser, projectId: ProjectId) =>
      w.invoke(who.session, 'notices.dismiss', {
        items: [{ projectId, item: 'build:nod_1', at: new Date().toISOString() }],
      })
    const unknown = await mark(stranger, w.unknownProjectId())

    expect(unknown).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await mark(stranger, project)).toEqual(unknown)
    expect(await mark(user, project)).toEqual(unknown)
  })

  test('an agent cannot ask, not even its owner’s', async () => {
    const w = createWorld()
    worlds.push(w)
    const ann = w.user('小安')
    const agent = w.agentSession(w.agent(ann, '小幫手'))
    for (const action of ['notices.current', 'notices.changes']) {
      expect(await w.invoke(agent, action, {})).toMatchObject({ ok: false, error: { code: 'not_found' } })
    }
  })
})

describe('the changes of all projects', () => {
  type Page = {
    changes: { id: string; at: string; projectId: ProjectId; actor: { kind: string } }[]
    more: boolean
    seenAt: string | null
  }
  const read = (w: World, s: Session, input: object = {}) => w.ok<Page>(s, 'notices.changes', input)

  test('newest first across projects, without what one did oneself unless asked', async () => {
    const w = createWorld()
    worlds.push(w)
    const [ann, bo] = [w.user('小安'), w.user('阿寶')]
    const agent = w.agentSession(w.agent(ann, '小幫手'))
    const [one, two, theirs] = [
      await w.createProject(ann, '一'),
      await w.createProject(ann, '二'),
      await w.createProject(bo, '別人的'),
    ]
    await createNode(w, agent, one, 'doc', '甲')
    await createNode(w, ann.session, two, 'doc', '乙')
    await createNode(w, agent, two, 'doc', '丙')
    await createNode(w, bo.session, theirs, 'doc', '丁')

    const others = await read(w, ann.session)
    expect(others.changes.map((c) => [c.projectId, c.actor.kind])).toEqual([
      [two, 'agent'],
      [one, 'agent'],
    ])
    const all = await read(w, ann.session, { all: true })
    expect(all.changes.map((c) => c.projectId)).toEqual([two, two, one])

    const [newest] = all.changes
    const older = await read(w, ann.session, { all: true, before: { at: newest?.at, id: newest?.id } })
    expect(older.changes.map((c) => c.id)).toEqual(all.changes.slice(1).map((c) => c.id))
  })

  test('a page at a time, and how far one has read is one’s own', async () => {
    const w = createWorld()
    worlds.push(w)
    const [ann, bo] = [w.user('小安'), w.user('阿寶')]
    const project = await w.createProject(ann)
    w.grant(bo, project, 'use', ann)
    for (let i = 0; i < 51; i++) await createNode(w, ann.session, project, 'doc', `${i}`)

    const first = await read(w, bo.session)
    expect([first.changes.length, first.more, first.seenAt]).toEqual([50, true, null])
    const last = first.changes.at(-1)
    const rest = await read(w, bo.session, { before: { at: last?.at, id: last?.id } })
    expect([rest.changes.length, rest.more]).toEqual([1, false])

    const at = first.changes[0]?.at
    await w.ok(bo.session, 'notices.seen', { at })
    expect((await read(w, bo.session)).seenAt).toBe(at ?? '')
    expect((await read(w, ann.session)).seenAt).toBeNull()
  })

  test('a project one may only look at tells no history', async () => {
    const w = createWorld()
    worlds.push(w)
    const [ann, bo] = [w.user('小安'), w.user('阿寶')]
    const project = await w.createProject(ann)
    w.grant(bo, project, 'view', ann)
    await createNode(w, ann.session, project, 'doc', '甲')

    expect((await read(w, bo.session)).changes).toEqual([])
  })
})
