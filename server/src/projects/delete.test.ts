/** Deleting a project: who may, that nothing of it is left anywhere, and what was busy in it then. */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { SiteOptions } from '../app'
import { type AddressId, type BuildId, newId, type ProjectId, type SecretId } from '../core/ids'
import { ProgramFailure } from '../programs/wire'
import type { Failpoint } from '../store/failpoint'
import type { DataPaths } from '../store/paths'
import { emptyFor } from '../testing/about-projects'
import { checkout, createNode, openTo, overview, publish, says, serveWorld, visitor } from '../testing/apps'
import { filesClient, hangingAfter } from '../testing/files'
import { keyItem, loginItem } from '../testing/secrets'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

setDefaultTimeout(60_000)
afterEach(cleanupTempDirs)

/** Written wherever a project keeps anything, and looked for afterwards. */
const mark = 'ZZ-TRACE-ZZ'
const projectName = '旅行安排'

/** Programs that do as asked. The terminal's one deletes work folders itself, as the real one must. */
function programs(dir: string) {
  const asked: { name: string; input: Record<string, unknown> }[] = []
  const self = {
    asked,
    terminalUp: true,
    /** Something in it does not end: the programs then delete nothing. */
    stuck: false,
    /** aina said goodbye to the terminal's one. */
    resting: false,
  }
  const terminal = {
    async ask(name: string, input: Record<string, unknown>) {
      if (self.resting) throw new ProgramFailure('crashed', 'program')
      asked.push({ name: `terminal.${name}`, input })
      if (name === 'keep' && !self.stuck) {
        const keep = input.projects as string[]
        for (const id of within(join(dir, 'workspaces'))) {
          if (!keep.includes(id)) Bun.spawnSync(['rm', '-rf', join(dir, 'workspaces', id)])
        }
      }
      const limits = {
        commands: 4,
        processes: 9,
        memoryMb: 9,
        diskMb: 9,
        idleMinutes: 9,
        defaultMinutes: 9,
        maxMinutes: 9,
      }
      const hello = { kind: 'linux', problem: null, detail: '', limits }
      const list = { commands: [], usage: { memoryMb: 0, diskMb: 0 } }
      return { value: name === 'hello' ? hello : name === 'list' ? list : {}, body: Buffer.alloc(0) }
    },
    get connected() {
      return self.terminalUp
    },
    rest: () => {
      self.resting = true
    },
    wake: () => {
      self.resting = false
    },
    stop: async () => undefined,
  }
  const browser = {
    async ask(name: string, input: Record<string, unknown>) {
      asked.push({ name: `browser.${name}`, input })
      if (name === 'wipe' && self.stuck) throw new ProgramFailure('crashed', 'still running')
      const graphics = { asked: 'off', using: 'cpu', features: {}, device: '', note: 'none' }
      const value = name === 'hello' ? { version: '/x', graphics } : name === 'tabs' ? { running: true, tabs: [] } : {}
      return { value, body: Buffer.alloc(0) }
    },
    connected: true,
    rest: () => undefined,
    wake: () => undefined,
    stop: async () => undefined,
  }
  const options: SiteOptions = {
    terminalLink: () => terminal as never,
    browserLink: () => browser as never,
  }
  return { ...self, self, options }
}
const within = (dir: string) => (existsSync(dir) ? readdirSync(dir) : [])

const archive = (w: World, who: TestUser, projectId: ProjectId) => w.ok(who.session, 'projects.retire', { projectId })
const remove = (w: World, who: TestUser, projectId: ProjectId, name = projectName) =>
  w.invoke(who.session, 'projects.delete', { projectId, name })
/** Archived and deleted, with everything that comes after it. */
async function gone(w: World, who: TestUser, projectId: ProjectId) {
  if (w.aina.aina.project(projectId)?.lifecycle !== 'retired') await archive(w, who, projectId)
  expect(await remove(w, who, projectId)).toEqual({ ok: true, value: {} })
  await w.aina.deletion.settle()
}

/** What goes into the server's log meanwhile. */
async function heard(work: () => Promise<void>): Promise<string[]> {
  const said = console.error
  const logged: string[] = []
  console.error = (...a) => void logged.push(String(a[0]))
  await work().finally(() => {
    console.error = said
  })
  return logged
}

/** Every file below a folder, by its path from there. */
const filesIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort()
const placesNaming = (dir: string, what: string) =>
  (readdirSync(dir, { recursive: true }) as string[]).filter((p) => p.includes(what))
const filesHolding = (dir: string, what: string) =>
  filesIn(dir).filter((f) => readFileSync(join(dir, f)).includes(what))

/** Which tables of aina.db say this anywhere. */
function tablesSaying(w: World, what: string): string[] {
  const { db } = w.aina.aina
  return db
    .all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map((t) => t.name)
    .filter((t) => JSON.stringify(db.all(`SELECT * FROM ${t}`)).includes(what))
}

/** A project with something in every place one can keep anything. */
async function full(s: ReturnType<typeof serveWorld>, ann: TestUser, bob: TestUser) {
  const w = s.world
  const { aina, paths } = w.aina
  const project = await w.createProject(ann, projectName)
  w.grant(bob, project, 'develop', ann)
  const agent = w.agent(ann, '小幫手')
  const token = w.agentToken(agent, { projects: [project] })
  await createNode(w, ann.session, project, 'doc', `${mark} 文件`)

  const files = filesClient(w, ann, project, s.site)
  const file = await files.upload('a.txt', `${mark} 檔案`)
  const { uploadId } = await files.start('half.txt', 1000)
  await files.send(uploadId, 0, `${mark} 一半`)

  const page = await createNode(w, ann.session, project, 'app', '地圖')
  const repo = await checkout(s, project, token)
  const { folder } = await overview(w, ann.session, project, page)
  repo.write({ [`${folder}/src/main.tsx`]: `document.title = '${mark}'` })
  expect((await repo.push()).code).toBe(0)
  const [version] = (await overview(w, ann.session, project, page)).versions
  await publish(w, ann, project, page, version?.buildId ?? null)
  const { link: shared } = await openTo(w, ann, project, page, 'link')
  const url = (await overview(w, ann.session, project, page)).live?.url ?? ''
  const visit = visitor(s, w.login(bob.id))
  expect((await visit.open(url)).status).toBe(200)

  await w.ok(ann.session, 'timemachine.create_restore_point', { projectId: project, name: mark })
  await w.ok(ann.session, 'calendar.show', { overall: true, projectId: project, nodeId: null, shown: false })
  const { links } = await w.ok<{ links: { url: string }[] }>(ann.session, 'links.open', {
    ...{ projectId: project, nodeId: null, library: true },
  })
  await w.ok(ann.session, 'calendar.feed_open', { projectId: project })
  const feed = aina.calendarFeeds.of(ann.id, project)
  aina.calendarFeeds.setColumn(feed?.id ?? '', { projectId: project, tableId: 'tbl_1', columnId: mark }, true)
  const own = paths.project(project)
  const work = join(paths.workspaces, project)
  const put = (path: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, mark)
  }
  put(join(own.exports, 'left'))
  put(join(work, 'home', 'notes'))
  put(join(paths.users, ann.id, 'browser', project, 'Default', 'Cookies'))
  put(join(paths.users, bob.id, 'browser', project, 'Default', 'Cookies'))
  put(join(paths.preMigration, `20260101-${project}-data`, 'data.db'))
  put(join(paths.preMigration, `20260101-${project}-log`, 'log.db'))
  aina.terminal.setSite(project, `${mark}.test`, true, ann.id)
  const address = 'adr_1' as AddressId
  const [use, at] = [{ browser: true, terminal: true, automation: true }, new Date().toISOString()]
  aina.addresses.add({ id: address, host: 'nas.test', ports: [], ...use, addedBy: ann.id, at })
  aina.terminal.setAddress(project, address, true, ann.id)
  aina.addBrowserLog(
    ann.id,
    project,
    agent.id,
    { kind: 'open', label: mark, host: `${mark}.test`, reason: null } as never,
    false,
  )
  // Inside the network and not opened: the run fails without a look at the network, and leaves its marks.
  const site = '10.0.0.9:80'
  const secret = await w.ok<{ id: string }>(ann.session, 'secrets.save_project', {
    projectId: project,
    ...keyItem({ name: mark, sites: [site], header: 'x-key', value: `${mark}-long-enough` }),
  })
  const hook = await w.ok<{ url: string }>(w.agentSession(agent), 'automation.save', {
    ...{ projectId: project, reason: mark, name: mark, source: { kind: 'webhook' } },
    action: { kind: 'call', method: 'POST', url: `http://${site}/${mark}`, forward: true, secretId: secret.id },
  })
  await w.ok(ann.session, 'automation.set_site', { projectId: project, site, allowed: true })
  const event = { method: 'POST', body: `${mark} 事件`, headers: { 'x-event-id': mark } }
  expect((await s.fetch(hook.url, event)).status).toBe(200)
  w.aina.automation.tick()
  await w.aina.automation.idle()
  await w.ok(ann.session, 'automation.pause_all', { projectId: project, paused: true })
  await w.ok(ann.session, 'members.set_agent_access', { projectId: project, access: 'read' })
  aina.terminal.setPaused(agent.id, project, true)
  await w.ok(ann.session, 'projects.move', { projectId: project, afterId: null })
  await w.ok(ann.session, 'pins.add', { projectId: project, nodeId: page })
  await w.ok(ann.session, 'notices.dismiss', {
    items: [{ projectId: project, item: `automation:${mark}`, at: new Date().toISOString() }],
  })
  aina.setAgentProject(agent.id, project, 'write')
  aina.appReach.set({ nodeId: page, projectId: project, address: mark, open: true, at: new Date().toISOString() })
  aina.appNotices.put({
    ...{ nodeId: page, projectId: project, buildId: 'bld_x' as BuildId, number: 1, before: null, message: mark },
    ...{ by: { kind: 'human', userId: ann.id, name: mark }, opened: [mark], at: new Date().toISOString() },
  })
  aina.appKeys.save({
    nodeId: page,
    projectId: project,
    connection: mark,
    holder: ann.id,
    url: mark,
    header: mark,
    prefix: mark,
    declaredWrite: false,
    write: false,
    sealed: mark,
    updatedBy: ann.id,
    updatedAt: new Date().toISOString(),
  })
  const login = await w.ok<{ id: SecretId }>(ann.session, 'secrets.save_project', {
    projectId: project,
    ...loginItem({ name: `${mark} 帳號`, sites: null, username: mark, password: `${mark} password` }),
  })
  aina.secrets.agree(login.id, { origin: `https://${mark}.example`, by: ann.id, at: new Date().toISOString() })
  aina.appLogins.save({
    ...{ nodeId: page, projectId: project, connection: mark, holder: 'project', url: mark, secretId: login.id },
    ...{ fields: [mark], updatedBy: ann.id, updatedAt: new Date().toISOString() },
  })
  aina.appLogins.suggest({
    ...{ nodeId: page, projectId: project, connection: mark, holder: 'project', url: mark, secretId: login.id },
    ...{ fields: [mark], agentId: agent.id, note: mark, at: new Date().toISOString() },
  })
  return {
    project,
    agent,
    token,
    file,
    page,
    url,
    shared: shared ?? '',
    viewLink: links[0]?.url ?? '',
    visit,
    files,
    repo,
  }
}

test('nothing is left: not a file, not a name, not a row, and not a byte in what stays', async () => {
  const dir = tempDir('aina-apps')
  const p = programs(dir)
  const s = serveWorld(p.options, dir)
  const w = s.world
  const [ann, bob] = [w.user('小安'), w.user('阿寶')]
  const other = await w.createProject(ann, '別的')
  await filesClient(w, ann, other, s.site).upload('b.txt', 'other')
  mkdirSync(join(w.aina.paths.workspaces, other), { recursive: true })
  const { project } = await full(s, ann, bob)
  await archive(w, ann, project)
  w.aina.aina.db.run('INSERT INTO event_outbox (id, project_id, body) VALUES (?, ?, ?)', [
    'chg_left',
    project,
    `"${mark}"`,
  ])

  // The test looks where it should: each place, and each table about projects, has something of the project now.
  const { paths, aina } = w.aina
  const places = (of: DataPaths) => [
    ...Object.values(of.project(project)).filter((v) => v !== of.project(project).dir),
    join(of.workspaces, project),
    join(of.users, ann.id, 'browser', project),
    join(of.users, bob.id, 'browser', project),
    join(of.preMigration, `20260101-${project}-data`),
  ]
  expect(places(paths).filter((x) => !existsSync(x))).toEqual([])
  expect(emptyFor(aina.db, project)).toEqual([])
  expect(filesHolding(dir, mark).length).toBeGreaterThan(5)
  const others = () => placesNaming(dir, other).sort()
  const before = others()

  expect(await remove(w, ann, project)).toEqual({ ok: true, value: {} })
  await w.aina.deletion.settle()

  expect(placesNaming(dir, project)).toEqual([])
  expect(filesHolding(dir, mark)).toEqual([])
  expect(tablesSaying(w, project)).toEqual(['project_deletions'])
  expect(tablesSaying(w, projectName)).toEqual(['security_events'])
  expect(others()).toEqual(before)
  expect((await filesClient(w, ann, other, s.site).list()).files.map((f) => f.name)).toEqual(['b.txt'])

  // A restart does not bring anything back.
  s.restart()
  await w.aina.deletion.settle()
  expect(placesNaming(dir, project)).toEqual([])
  await s.close()
})

describe('who may', () => {
  test('the owner in person, once it is archived, with its name', async () => {
    const w = createWorld()
    const ann = w.user('小安')
    const project = await w.createProject(ann, projectName)
    const why = async (name?: string) => {
      const r = await remove(w, ann, project, name)
      return r.ok ? 'ok' : [r.error.code, r.error.message]
    }
    expect(await why()).toEqual(['not_allowed', '要先封存專案才能刪除'])
    await archive(w, ann, project)
    for (const wrong of ['', '旅行', '旅行 安排', `${projectName}。`]) expect((await why(wrong))[0]).toBe('not_allowed')
    expect(await w.ok(ann.session, 'projects.get', { projectId: project })).toBeTruthy()
    expect(await why(projectName)).toBe('ok')

    // Pasted, with the line breaks and spaces of where it came from.
    const long = await w.createProject(ann, '2026  春天 旅行')
    await archive(w, ann, long)
    expect((await remove(w, ann, long, '\n2026 春天\n旅行 ')).ok).toBe(true)
    expect(w.aina.aina.securityEvents(ann.id, 1)[0]?.label).toBe('2026  春天 旅行')
    w.close()
  })

  test('nobody else: not a member, an admin who is none, the owner’s agent, or a page', async () => {
    const w = createWorld()
    const [ann, bob, admin] = [w.user('小安'), w.user('阿寶'), w.user('管理員', { admin: true })]
    const project = await w.createProject(ann, projectName)
    w.grant(bob, project, 'develop', ann)
    const agent = w.agentSession(w.agent(ann, '小幫手'))
    await archive(w, ann, project)
    for (const session of [admin.session, agent]) {
      const missing = await w.invoke(session, 'projects.delete', { projectId: w.unknownProjectId(), name: projectName })
      expect(await w.invoke(session, 'projects.delete', { projectId: project, name: projectName })).toEqual(missing)
      expect(missing).toMatchObject({ ok: false, error: { code: 'not_found' } })
    }
    // A member knows that the project is there.
    expect(await remove(w, bob, project)).toMatchObject({ ok: false, error: { code: 'forbidden', need: 'owner' } })
    const mcp = await w.mcp(agent)
    expect((await mcp.tools()).filter((t) => t.includes('delete_project'))).toEqual([])
    await mcp.close()
    const def = w.aina.registry.byName('projects.delete')
    expect([def?.app, def?.mcp, def?.humanOnly]).toEqual([undefined, null, true])
    expect(existsSync(w.aina.paths.project(project).dataDb)).toBe(true)
    w.close()
  })

  test('the owner’s own security record says what was deleted and from which browser', async () => {
    const w = createWorld()
    const [ann, bob] = [w.user('小安'), w.user('阿寶')]
    const project = await w.createProject(ann, projectName)
    w.grant(bob, project, 'use', ann)
    await gone(w, ann, project)
    const events = (id: TestUser) => w.aina.aina.securityEvents(id.id, 9).map((e) => [e.kind, e.by.kind, e.label])
    expect(events(ann)).toEqual([['project_deleted', 'self', projectName]])
    expect(events(bob)).toEqual([])
    w.close()
  })
})

test('every way in answers as for a project that never was', async () => {
  const dir = tempDir('aina-apps')
  const s = serveWorld(programs(dir).options, dir)
  const w = s.world
  const [ann, bob] = [w.user('小安'), w.user('阿寶')]
  const { project, token, file, url, shared, viewLink, visit, files, agent } = await full(s, ann, bob)
  const link = await w
    .ok<{ url: string }>(w.agentSession(agent), 'files.download_link', { projectId: project, fileId: file.id })
    .catch(() => null)
  const opened = await visit.open(url)
  const stranger = visitor(s, null)
  const byLink = await stranger.open(shared)
  expect([byLink.status, (await byLink.ask('me')).status]).toEqual([200, 200])
  const look = (path: string, body: object, cookie = '') =>
    s.fetch(`${s.site}/api/shared/${path}`, {
      method: 'POST',
      headers: { origin: s.site, 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    })
  const reader = await look('open', { secret: new URL(viewLink).hash.slice(1) })
  expect(reader.status).toBe(200)
  const { linkId } = ((await reader.json()) as { value: { linkId: string } }).value
  const [cookie = ''] = (reader.headers.get('set-cookie') ?? '').split(';')
  const picture = () => s.fetch(`${s.site}/api/shared/${linkId}/files/${file.id}/1`, { headers: { cookie } })
  expect((await picture()).status).toBe(200)
  await gone(w, ann, project)
  const never = w.unknownProjectId()

  const read = async (r: Response) => [r.status, await r.text()]
  const noLink = await read(await look('open', { secret: 'A'.repeat(43) }))
  expect(noLink[0]).toBe(404)
  expect(await read(await look('open', { secret: new URL(viewLink).hash.slice(1) }))).toEqual(noLink)
  expect(await read(await look(`${linkId}/actions/shared.get`, { projectId: project }, cookie))).toEqual(noLink)
  expect((await picture()).status).toBe(404)

  // Every action there is that names a project, for the person who owned it.
  const example = (input: unknown, id: string) => ({ ...(input as object), projectId: id })
  for (const def of w.aina.registry.actions) {
    if (def.scope !== 'project') continue
    const [a, b] = [
      await w.http(ann.session, def.name, example(def.example, project)),
      await w.http(ann.session, def.name, example(def.example, never)),
    ]
    expect([def.name, a.status, a.body.replaceAll(project, never)]).toEqual([def.name, b.status, b.body])
  }
  // And the addresses that are not actions.
  const same = async (path: (id: string) => string, init: RequestInit = {}) => {
    const answer = async (id: string) => {
      const r = await files.request(path(id), init as never)
      return [r.status, (await r.text()).replaceAll(id, '')]
    }
    const [a, b] = [await answer(project), await answer(never)]
    expect([path('…'), ...a]).toEqual([path('…'), ...b])
    expect(a[0]).toBe(404)
  }
  await same((id) => `/api/files/content/${id}/${file.id}/1`)
  const upload = newId.upload()
  await same((id) => `/api/files/uploads/${id}/${upload}?offset=0`, { method: 'PUT', body: 'x' })
  if (link) expect((await files.curl(link.url)).status).toBe(404)
  const git = async (id: string) => {
    const r = await s.fetch(`${s.site}/git/${id}.git/info/refs?service=git-upload-pack`, {
      headers: { authorization: `Basic ${btoa(`agent:${token}`)}` },
    })
    return [r.status, (await r.text()).replaceAll(id, '')]
  }
  expect(await git(project)).toEqual(await git(never))
  const missing = await visitor(s, w.login(bob.id)).open('/app/no-such-app/')
  for (const v of [visit, visitor(s, w.login(ann.id))]) {
    const r = await v.open(url)
    expect([r.status, r.body]).toEqual([404, missing.body])
  }
  expect((await stranger.open(shared)).status).toBe(404)
  for (const page of [opened, byLink]) expect((await page.ask('me')).status).toBe(401)
  await s.close()
})

describe('stopped half way', () => {
  function killAt(w: World, who: TestUser, point: Failpoint, projectId: ProjectId) {
    w.close()
    const run = JSON.stringify({ userId: who.id, action: 'projects.delete', input: { projectId, name: projectName } })
    const child = Bun.spawnSync(['bun', join(import.meta.dir, '../testing/crash-child.ts'), w.dir, run], {
      env: { ...process.env, AINA_FAILPOINT: point },
      stderr: 'pipe',
    })
    expect({ signal: child.signalCode, stderr: child.stderr.toString() }).toEqual({ signal: 'SIGKILL', stderr: '' })
    w.reopen()
  }
  async function setup() {
    const w = createWorld()
    const ann = w.user('小安')
    const project = await w.createProject(ann, projectName)
    await filesClient(w, ann, project).upload('a.txt', mark)
    for (const place of [
      join(w.aina.paths.workspaces, project),
      join(w.aina.paths.users, ann.id, 'browser', project),
    ]) {
      mkdirSync(place, { recursive: true })
      writeFileSync(join(place, 'x'), mark)
    }
    await archive(w, ann, project)
    return { w, ann, project }
  }

  test('before it is decided: the project is whole', async () => {
    const { w, ann, project } = await setup()
    killAt(w, ann, 'delete.before_commit', project)
    await w.aina.deletion.settle()
    expect(await filesClient(w, ann, project).text((await filesClient(w, ann, project).list()).files[0] as never)).toBe(
      mark,
    )
    expect(w.aina.aina.securityEvents(ann.id, 9)).toEqual([])
    w.close()
  })

  for (const point of ['delete.after_commit', 'delete.first_file_gone', 'delete.first_place_gone'] as const) {
    test(`${point}: nobody sees it after the restart, and the rest goes then`, async () => {
      const { w, ann, project } = await setup()
      killAt(w, ann, point, project)
      expect(await w.invoke(ann.session, 'projects.get', { projectId: project })).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      })
      expect(placesNaming(w.dir, project).length).toBeGreaterThan(0)
      await w.aina.deletion.settle()
      expect(placesNaming(w.dir, project)).toEqual([])
      expect(filesHolding(w.dir, mark)).toEqual([])
      expect(w.aina.aina.securityEvents(ann.id, 9).length).toBe(1)
      w.close()
    })
  }

  test('a folder that cannot go yet is tried again, and does not keep the others', async () => {
    const { w, ann, project } = await setup()
    const outside = tempDir('aina-outside')
    cpSync(w.aina.paths.workspaces, outside, { recursive: true })
    Bun.spawnSync(['rm', '-rf', w.aina.paths.workspaces])
    symlinkSync(outside, w.aina.paths.workspaces)
    const logged = await heard(() => gone(w, ann, project))
    const others = logged.filter((m) => !m.includes(join('workspaces', project)))
    expect([logged.length > 0, others]).toEqual([true, []])
    expect([existsSync(w.aina.paths.project(project).dir), existsSync(join(outside, project, 'x'))]).toEqual([
      false,
      true,
    ])
    Bun.spawnSync(['rm', w.aina.paths.workspaces])
    cpSync(outside, w.aina.paths.workspaces, { recursive: true })
    await w.aina.deletion.settle()
    expect(placesNaming(w.dir, project)).toEqual([])
    w.close()
  })

  // Root may look into every folder.
  test.skipIf(process.getuid?.() === 0)(
    'what one project cannot get rid of keeps no other project, and is said once',
    async () => {
      const { w, ann, project } = await setup()
      const { paths, aina } = w.aina
      // What a computer that looked at the folder over the network leaves, and what a NAS does.
      writeFileSync(join(paths.users, '.DS_Store'), '')
      const stuck = join(paths.project(project).dir, '@eaDir')
      mkdirSync(stuck)
      chmodSync(stuck, 0o000)
      const second = await w.createProject(ann, '第二個')
      await filesClient(w, ann, second).upload('b.txt', mark)
      await archive(w, ann, second)
      const logged = await heard(async () => {
        await gone(w, ann, project)
        expect((await remove(w, ann, second, '第二個')).ok).toBe(true)
        for (let i = 0; i < 3; i++) await w.aina.deletion.settle()
      })
      expect(readdirSync(join(paths.root, 'projects'))).toEqual([project])
      expect(readdirSync(paths.project(project).dir)).toEqual(['@eaDir'])
      expect(readdirSync(paths.workspaces)).toEqual([])
      expect(readdirSync(join(paths.users, ann.id, 'browser'))).toEqual([])
      expect(logged).toEqual([expect.stringContaining(paths.project(project).dir)])
      chmodSync(stuck, 0o700)
      await w.aina.deletion.settle()
      expect(placesNaming(w.dir, project)).toEqual([])
      expect(aina.deletedProjects()).toEqual([project, second])
      w.close()
    },
  )

  test('only what was deleted here is cleared: a folder aina.db does not know stays', async () => {
    const { w, ann, project } = await setup()
    const unknown = w.aina.paths.project(w.unknownProjectId()).dir
    mkdirSync(unknown)
    await gone(w, ann, project)
    expect(existsSync(unknown)).toBe(true)
    w.close()
  })
})

describe('busy when it is deleted', () => {
  async function busy(options = (_: string): SiteOptions => ({})) {
    const dir = tempDir('aina-apps')
    const s = serveWorld(options(dir), dir)
    const w = s.world
    const [ann, bob] = [w.user('小安'), w.user('阿寶')]
    const project = await w.createProject(ann, projectName)
    w.grant(bob, project, 'develop', ann)
    return { s, w, ann, bob, project }
  }
  const leftOf = (w: World, project: ProjectId) => placesNaming(w.dir, project)

  test('a write that comes after gets not_found and makes no folder again', async () => {
    const { s, w, ann, bob, project } = await busy()
    const { basis } = await w.ok<{ basis: number }>(bob.session, 'projects.get', { projectId: project })
    await gone(w, ann, project)
    const write = { projectId: project, basis, parentId: null, kind: 'doc', title: '晚了' }
    expect(await w.invoke(bob.session, 'tree.create_node', write)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
    expect(leftOf(w, project)).toEqual([])
    await s.close()
  })

  test('an upload half way is cut off', async () => {
    const { s, w, ann, project } = await busy()
    const files = filesClient(w, ann, project, s.site)
    const { uploadId } = await files.start('big.txt', 1000)
    const slow = hangingAfter(mark)
    const sent = files.send(uploadId, 0, slow.body)
    await slow.taken
    // Archiving waits for nobody, and neither does deleting.
    await gone(w, ann, project)
    expect([(await sent).status, slow.cancelled()]).toEqual([404, true])
    expect(leftOf(w, project)).toEqual([])
    await s.close()
  })

  test('a push half way is cut off', async () => {
    const { s, w, ann, project } = await busy()
    const token = w.agentToken(w.agent(ann, '小幫手'))
    const slow = hangingAfter('0000')
    const sent = w.aina.http().request(`${s.site}/git/${project}.git/git-receive-pack`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${btoa(`agent:${token}`)}`,
        'content-type': 'application/x-git-receive-pack-request',
      },
      body: slow.body,
    })
    await slow.taken
    await archive(w, ann, project)
    expect((await remove(w, ann, project)).ok).toBe(true)
    await w.aina.deletion.settle()
    expect([(await sent).status, slow.cancelled()]).toEqual([404, true])
    expect(leftOf(w, project)).toEqual([])
    await s.close()
  })

  test('a download half way gives out nothing more', async () => {
    const { s, w, ann, project } = await busy()
    const files = filesClient(w, ann, project, s.site)
    const piece = new Uint8Array(4 * 1024 * 1024).fill(7)
    const size = piece.length * 12
    const { uploadId } = await files.start('film.mp4', size)
    let file: { id: string; version: number } | undefined
    for (let at = 0; at < size; at += piece.length) file = (await files.send(uploadId, at, piece)).body.value ?? file
    const res = await fetch(`${s.site}/api/files/content/${project}/${file?.id}/1`, {
      headers: { cookie: `aina_login=${w.login(ann.id)}` },
    })
    const reader = res.body?.getReader()
    let got = (await reader?.read())?.value?.length ?? 0
    expect(Number(res.headers.get('content-length'))).toBe(size)
    await gone(w, ann, project)
    // What was already on its way may still arrive; then it is quiet, or the line is closed.
    for (;;) {
      const next = await Promise.race([reader?.read().catch(() => null), Bun.sleep(500).then(() => null)])
      if (!next?.value) break
      got += next.value.length
    }
    expect(got).toBeLessThan(size)
    expect(leftOf(w, project)).toEqual([])
    await s.close()
  })

  test('live views end, commands and browsers stop, and the work folder goes through its program', async () => {
    const dir = tempDir('aina-apps')
    const p = programs(dir)
    const s = serveWorld(p.options, dir)
    const w = s.world
    const [ann, bob] = [w.user('小安'), w.user('阿寶')]
    const project = await w.createProject(ann, projectName)
    w.grant(bob, project, 'develop', ann)
    const other = await w.createProject(ann, '別的')
    for (const id of [project, other]) mkdirSync(join(dir, 'workspaces', id), { recursive: true })
    const ended: string[] = []
    const sink = (name: string) =>
      ({
        send: () => undefined,
        frame: () => undefined,
        end: (why: string) => ended.push(`${name} ${why}`),
        get waiting() {
          return 0
        },
      }) as never
    expect(w.aina.terminal.live(bob.session, project, sink('terminal'))).not.toBeNull()
    expect(w.aina.browser.live(bob.session, project, sink('browser'))).not.toBeNull()
    await gone(w, ann, project)
    expect(ended.sort()).toEqual(['browser not_allowed', 'terminal not_allowed'])
    expect(p.asked.findLast((c) => c.name === 'terminal.keep')?.input).toEqual({ projects: [other] })
    expect(readdirSync(join(dir, 'workspaces'))).toEqual([other])
    await s.close()
  })

  test('where a program still runs something, aina deletes nothing itself and asks again', async () => {
    const dir = tempDir('aina-apps')
    const p = programs(dir)
    const s = serveWorld(p.options, dir)
    const w = s.world
    const ann = w.user('小安')
    const project = await w.createProject(ann, projectName)
    const theirs = [join(dir, 'workspaces', project), join(dir, 'users', ann.id, 'browser', project)]
    for (const place of theirs) {
      mkdirSync(join(place, 'in'), { recursive: true })
      writeFileSync(join(place, 'in', 'x'), mark)
    }
    p.self.stuck = true
    const logged = await heard(async () => {
      await gone(w, ann, project)
      await w.aina.deletion.settle()
    })
    for (const place of theirs) expect(readFileSync(join(place, 'in', 'x'), 'utf8')).toBe(mark)
    expect(existsSync(w.aina.paths.project(project).dir)).toBe(false)
    expect(theirs.map((place) => logged.filter((m) => m.includes(place)).length)).toEqual([1, 1])

    p.self.stuck = false
    await w.aina.deletion.settle()
    expect(leftOf(w, project)).toEqual([])
    await s.close()
  })

  test('with the terminal switched off its program is reached to delete the working folder, and for nothing else', async () => {
    const dir = tempDir('aina-apps')
    const p = programs(dir)
    const s = serveWorld({ ...p.options, env: { AINA_TERMINAL: 'off' } }, dir)
    const w = s.world
    const ann = w.user('小安')
    const [project, without] = [await w.createProject(ann, projectName), await w.createProject(ann, projectName)]
    mkdirSync(join(dir, 'workspaces', project, 'in'), { recursive: true })
    for (const id of [without, project]) await gone(w, ann, id)
    await w.aina.deletion.settle()
    expect(leftOf(w, project)).toEqual([])
    expect(p.asked.filter((c) => c.name.startsWith('terminal.')).map((c) => c.name)).toEqual(['terminal.keep'])
    expect(p.self.resting).toBe(true)
    await s.close()
  })

  test('who is busy in it is cut off at once, also while another project’s files are still going', async () => {
    const { s, w, ann, bob, project } = await busy()
    const big = await w.createProject(ann, '很多檔案')
    await archive(w, ann, big)
    const many = join(w.aina.paths.project(big).blobs, 'many')
    mkdirSync(many, { recursive: true })
    for (let i = 0; i < 5000; i++) writeFileSync(join(many, `${i}`), 'x')
    await archive(w, ann, project)
    const ended: string[] = []
    const sink = { send: () => undefined, frame: () => undefined, end: (why: string) => ended.push(why), waiting: 0 }
    expect(w.aina.terminal.live(bob.session, project, sink as never)).not.toBeNull()
    expect((await remove(w, ann, big, '很多檔案')).ok).toBe(true)
    while (readdirSync(many).length === 5000) await Bun.sleep(1)
    expect((await remove(w, ann, project)).ok).toBe(true)
    for (let i = 0; i < 20 && !ended.length; i++) await Bun.sleep(1)
    expect([ended, existsSync(many)]).toEqual([['not_allowed'], true])
    await w.aina.deletion.settle()
    expect([...leftOf(w, project), ...leftOf(w, big)]).toEqual([])
    await s.close()
  })

  test('a build that ends afterwards makes no folder again', async () => {
    const { s, w, ann } = await busy()
    const made: ProjectId[] = []
    // Nothing says how far a build has come, so one is deleted under at several moments.
    for (const ms of [0, 5, 10, 20, 30, 45, 60, 80]) {
      const project = await w.createProject(ann, projectName)
      made.push(project)
      const page = await createNode(w, ann.session, project, 'app', '地圖')
      // A person's page does not wait for the build it starts.
      while (!(await overview(w, ann.session, project, page)).building) await Bun.sleep(1)
      await Bun.sleep(ms)
      // Not archived first: that takes about as long as the build.
      w.aina.deletion.delete(project, () => undefined)
      await w.aina.deletion.settle()
    }
    // Longer than it takes to build; nothing else would say that they are over.
    await Bun.sleep(2000)
    expect(made.flatMap((project) => leftOf(w, project))).toEqual([])
    await s.close()
  })

  test('the sweep of old uploads goes on past a project that is deleted meanwhile', async () => {
    const { s, w, ann, project } = await busy()
    const other = await w.createProject(ann, '另一個')
    const dirs = [project, other].map((id) => ({ id, dir: w.aina.paths.project(id).uploads }))
    for (const { dir } of dirs) {
      mkdirSync(dir, { recursive: true })
      for (let i = 0; i < 500; i++) writeFileSync(join(dir, `${i}.part`), 'x')
    }
    const swept = w.aina.sweepUploads()
    const begun = () => dirs.find(({ dir }) => readdirSync(dir).length < 500)
    // It gives way between two of them, but never to anything that waits longer.
    while (!begun()) await null
    const [first, next] = [begun()?.id === project ? project : other, begun()?.id === project ? other : project]
    w.aina.deletion.delete(next, () => undefined)
    expect(await swept).toBe(500)
    expect(readdirSync(w.aina.paths.project(first).uploads)).toEqual([])
    await w.aina.deletion.settle()
    expect(leftOf(w, next)).toEqual([])
    await s.close()
  })
})

test('an archived project’s app stops for everyone, says so only to who could open it, and comes back', async () => {
  const dir = tempDir('aina-apps')
  const s = serveWorld(programs(dir).options, dir)
  const w = s.world
  const [ann, bob, eve] = [w.user('小安'), w.user('阿寶'), w.user('路人')]
  const { project, url, visit } = await full(s, ann, bob)
  const missing = await visitor(s, w.login(eve.id)).open('/app/no-such-app/')
  const opened = await visit.open(url)
  expect((await opened.ask('me')).status).toBe(200)
  const script = opened.script()
  expect((await opened.file(script)).status).toBe(200)

  await archive(w, ann, project)
  // Already open: the next thing the page asks for is refused, and it gets no new keys.
  expect((await opened.ask('me')).status).toBe(401)
  expect(await opened.renew()).toBe(401)
  expect((await opened.file(script)).status).toBe(404)
  // In Aina's frame and in a tab of its own alike.
  for (const v of [visit, visitor(s, w.login(ann.id))]) {
    for (const headers of [says.framing, says.opening]) {
      const r = await v.request(url, { headers })
      const body = await r.text()
      expect(r.status).toBe(403)
      expect(body).toContain('這個專案已封存')
      expect(body).not.toContain('地圖')
    }
  }
  const stranger = await visitor(s, w.login(eve.id)).open(url)
  expect([stranger.status, stranger.body]).toEqual([404, missing.body])

  await w.ok(ann.session, 'projects.activate', { projectId: project })
  expect((await visit.open(url)).status).toBe(200)
  await s.close()
})

test('whether a project was deleted can be asked after everything is closed, as a build that outlives aina does', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const [project, other] = [await w.createProject(ann, projectName), await w.createProject(ann, '別的')]
  await gone(w, ann, project)
  const { aina } = w.aina
  expect([aina.wasDeleted(project), aina.wasDeleted(other)]).toEqual([true, false])
  w.close()
  expect(aina.wasDeleted(project)).toBe(false)
})
