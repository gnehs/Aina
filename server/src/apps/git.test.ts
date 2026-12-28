import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { existsSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentAccess } from '../core/access'
import type { NodeId, ProjectId } from '../core/ids'
import { ainaJson } from '../testing/aina-json'
import { type Checkout, checkout, createNode, overview, runGit, type ServedWorld, serveWorld } from '../testing/apps'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'
import { flush, pkt } from './pktline'

// Each starts git and a build, which takes seconds when the machine is busy.
setDefaultTimeout(30_000)

let s: ServedWorld
let ann: TestUser
let bo: TestAgent
let project: ProjectId
let node: NodeId
let token: string
beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  project = await w.createProject(ann)
  bo = w.agent(ann, '小波')
  token = w.agentToken(bo)
  node = await createNode(w, w.agentSession(bo), project, 'app', 'Trip map')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

const get = () => overview(s.world, s.world.agentSession(bo), project, node)
const folder = async () => (await get()).folder

describe('from an empty project to a build', () => {
  let repo: Checkout
  test('a new page comes with a template that builds, and a clone that has it', async () => {
    const app = await get()
    expect(app.folder).toMatch(/^apps\/trip-map-[0-9a-z]{6}$/)
    expect(app.repo).toBe(`${s.site}/git/${project}.git`)
    expect(app.latest).toMatchObject({ ok: true, number: 1, issues: [] })
    expect(app.live).toBeNull()
    repo = await checkout(s, project, token)
    expect(readdirSync(repo.dir).sort()).toEqual(
      [
        '.git',
        '.gitignore',
        'AGENTS.md',
        'CLAUDE.md',
        'apps',
        'package.json',
        'pnpm-workspace.yaml',
        'tsconfig.json',
        'types',
      ].sort(),
    )
  })

  test('the push says the build worked, and it is in the history as the agent through git', async () => {
    repo.write({ [`${await folder()}/src/main.tsx`]: "document.title = '第二版'\n" })
    const pushed = await repo.push('換標題')
    expect(pushed.code).toBe(0)
    expect(pushed.out).toContain(`${await folder()} 建置成功，是第 2 版`)
    expect(pushed.out).toContain('第 2 版上線了')
    const { changes } = await s.world.ok<{
      changes: { action: string; via: unknown; reason: string; detail: unknown }[]
    }>(ann.session, 'history.read_changes', { projectId: project, limit: 5 })
    // The newest is the version going live.
    expect(changes[0]).toMatchObject({ action: 'apps.publish', via: { kind: 'git' } })
    expect(changes[1]).toMatchObject({
      action: 'apps.push',
      via: { kind: 'git' },
      reason: '換標題',
      detail: { change: 'app_pushed', commits: 1, message: '換標題' },
    })
  })

  test('a build error reaches the terminal and get_app with its place', async () => {
    const dir = await folder()
    repo.write({ [`${dir}/src/main.tsx`]: "import './nope'\n", [`${dir}/aina.json`]: '{ "read": ["nd_nope"] }' })
    const pushed = await repo.push('壞掉')
    expect(pushed.code).toBe(0)
    expect(pushed.out).toContain(`${dir}/src/main.tsx:1:8 找不到「./nope」`)
    expect(pushed.out).toContain(`${dir}/aina.json`)
    const { latest, versions } = await get()
    expect(latest?.ok).toBe(false)
    expect(latest?.issues.map((i) => i.file)).toContain(`${dir}/src/main.tsx`)
    expect(versions.map((v) => v.number)).toEqual([2, 1])
  })

  test('a push that changes nothing an app is made of builds nothing', async () => {
    const dir = await folder()
    repo.write({ [`${dir}/src/main.tsx`]: "document.title = '第三版'\n", [`${dir}/aina.json`]: ainaJson() })
    expect((await repo.push()).out).toContain('第 3 版')
    repo.write({ 'NOTES.md': '筆記' })
    expect((await repo.push()).out).toContain('沒有 APP 需要重建')
  })

  test('a second clone sees it; a pull brings what the other one pushed', async () => {
    const other = await checkout(s, project, token)
    other.write({ 'NOTES.md': '另一台' })
    expect((await other.push()).code).toBe(0)
    repo.write({ 'OTHER.md': 'x' })
    const late = await repo.push()
    expect(late.code).not.toBe(0)
    expect((await repo.git('pull', '-q', '--rebase')).code).toBe(0)
    expect((await repo.git('push', 'origin', 'main')).code).toBe(0)
  })
})

describe('who may reach a repo', () => {
  const info = (id: string, auth?: string) =>
    fetch(`${s.site}/git/${id}.git/info/refs?service=git-receive-pack`, {
      headers: auth ? { authorization: `Basic ${Buffer.from(`x:${auth}`).toString('base64')}` } : {},
    })

  test('no token, a wrong token and a login cookie all ask for a token', async () => {
    const cookie = `aina_login=${s.world.login(ann.id)}`
    const answers = [
      await info(project),
      await info(project, 'aina_wrong'),
      await fetch(`${s.site}/git/${project}.git/info/refs?service=git-upload-pack`, { headers: { cookie } }),
    ]
    for (const r of answers) {
      expect(r.status).toBe(401)
      expect(r.headers.get('www-authenticate')).toContain('Basic')
    }
  })

  test('a repo someone may not use answers exactly like one that is not there', async () => {
    const w = s.world
    const stranger = w.user('路人')
    const theirs = w.agent(stranger, '路人的')
    const kept = await w.createProject(ann, '私人的')
    w.letAgents(ann, kept, 'private')
    const elsewhere = await w.createProject(ann, '別的')
    const narrowed = w.agent(ann, '少看一個')
    w.letAgent(narrowed, project, 'private')
    const limited = w.agentToken(bo, { projects: [elsewhere] })
    const told = async (r: Response) => [r.status, await r.text()]
    const missing = await told(await info(w.unknownProjectId(), token))
    expect(missing[0]).toBe(404)
    for (const [id, auth] of [
      [project, w.agentToken(theirs)],
      [kept, w.agentToken(w.agent(ann, '自己的'))],
      [project, limited],
      [project, w.agentToken(narrowed)],
      ['prj_../../etc', token],
    ] as const) {
      expect(await told(await info(id, auth))).toEqual(missing)
      const body = await fetch(`${s.site}/git/${id}.git/git-receive-pack`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`x:${auth}`).toString('base64')}` },
        body: '0000',
      })
      expect(await told(body)).toEqual(missing)
    }
  })

  test('making a project read-only for agents stops the next push; a retired project takes none', async () => {
    const w = s.world
    const p = await w.createProject(ann, '會收回')
    const helper = w.agent(ann, '幫手')
    await createNode(w, ann.session, p, 'app', 'x')
    const repo = await checkout(s, p, w.agentToken(helper))
    repo.write({ a: '1' })
    expect((await repo.push()).code).toBe(0)
    await w.ok(ann.session, 'projects.retire', { projectId: p })
    repo.write({ a: '2' })
    expect((await repo.push()).code).not.toBe(0)
    await w.ok(ann.session, 'projects.activate', { projectId: p })
    expect((await repo.git('push', 'origin', 'main')).code).toBe(0)
    w.letAgents(ann, p, 'read')
    repo.write({ a: '3' })
    const refused = await repo.push()
    expect(refused.code).not.toBe(0)
    expect((await repo.git('fetch')).code).not.toBe(0)
  })
})

test.each(['for all agents', 'for this agent alone'] as const)(
  'a pull and a push on their way stop when the project is made private %s',
  async (whom) => {
    const w = s.world
    const p = await w.createProject(ann, '搬到一半')
    const agent = w.agent(ann, '幫手')
    const helper = w.agentToken(agent)
    const set = (access: AgentAccess) =>
      whom === 'for all agents' ? w.letAgents(ann, p, access) : w.letAgent(agent, p, access)
    await createNode(w, ann.session, p, 'app', 'x')
    const repo = await checkout(s, p, helper)
    repo.write({ 'big.bin': crypto.getRandomValues(new Uint8Array(60_000)) })
    for (let i = 0; i < 60; i++) repo.write({ [`big/${i}.bin`]: crypto.getRandomValues(new Uint8Array(60_000)) })
    expect((await repo.push()).code).toBe(0)
    const head = (await repo.git('rev-parse', 'main')).out.trim()
    const app = w.aina.http()
    const ask = (service: string, body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>) =>
      app.request(`${s.site}/git/${p}.git/${service}`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`x:${helper}`).toString('base64')}` },
        body,
      })

    const pull = await ask('git-upload-pack', Buffer.concat([pkt(`want ${head}\n`), flush, pkt('done\n')]))
    expect(pull.status).toBe(200)
    const reader = pull.body?.getReader()
    await reader?.read()
    set('private')
    await Bun.sleep(250)
    const rest = async () => {
      while (!(await reader?.read())?.done);
      return 'all of it'
    }
    expect(await rest().catch(() => 'broken off')).toBe('broken off')

    set('write')
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        if (++sent === 5) set('read')
        if (sent > 200) c.close()
        else c.enqueue(new Uint8Array(1024))
      },
    })
    const missing = await app.request(`${s.site}/git/${w.unknownProjectId()}.git/git-receive-pack`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`x:${helper}`).toString('base64')}` },
    })
    const push = await ask('git-receive-pack', endless)
    expect([push.status, await push.text()]).toEqual([missing.status, await missing.text()])
    expect(sent).toBeLessThan(20)
  },
)

describe('what a push may not bring', () => {
  let repo: Checkout
  let head: string
  beforeAll(async () => {
    repo = await checkout(s, project, token)
  })
  const refused = async (why: string, ...push: string[]) => {
    head = (await get()).head ?? ''
    const r = await (push.length ? repo.git('push', ...push) : repo.push('壞的'))
    expect(r.code).not.toBe(0)
    expect(r.out).toContain(why)
    expect((await get()).head).toBe(head)
    await repo.git('reset', '-q', '--hard', 'origin/main')
  }

  test('another branch, a tag, deleting main, rewriting history', async () => {
    await refused('只收 main 分支', 'origin', 'main:other')
    await repo.git('tag', 'v1')
    await refused('只收 main 分支', 'origin', 'v1')
    await refused('remote rejected', 'origin', ':main')
    repo.write({ 'NOTES.md': '改寫' })
    await repo.git('add', '-A')
    await repo.git('commit', '-q', '--amend', '-m', '改寫')
    await refused('不能改寫已經推送的紀錄', '--force', 'origin', 'main')
  })

  test('symbolic links, submodules and Git LFS', async () => {
    symlinkSync('/etc/passwd', join(repo.dir, 'link'))
    await refused('不能有符號連結：link')
    await repo.git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},sub`)
    await repo.git('commit', '-qm', 'submodule')
    await refused('不能有 submodule：sub', 'origin', 'main')
    repo.write({ 'big.bin': `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 12345\n` })
    await refused('不支援 Git LFS')
  })

  test('a file that is too big, and too many files', async () => {
    repo.write({ 'big.bin': new Uint8Array(6 * 1024 * 1024) })
    await refused('檔案太大了')
    const blob = (await runGit(repo.dir, ['hash-object', '-w', '--stdin'], 'x')).out.trim()
    const names = Array.from({ length: 2100 }, (_, i) => `100644 blob ${blob}\tf${i}\n`).join('')
    const tree = (await runGit(repo.dir, ['mktree'], names)).out.trim()
    const commit = (await repo.git('commit-tree', tree, '-p', 'origin/main', '-m', 'many')).out.trim()
    await refused('檔案太多了', 'origin', `${commit}:main`)
  })

  test('a tree that names itself over and over is stopped, not listed', async () => {
    const mk = async (entries: string) => (await runGit(repo.dir, ['mktree', '--missing'], entries)).out.trim()
    const blob = (await runGit(repo.dir, ['hash-object', '-w', '--stdin'], 'x')).out.trim()
    let tree = await mk(`100644 blob ${blob}\tf\n`)
    for (let i = 0; i < 24; i++) tree = await mk(`040000 tree ${tree}\ta\n040000 tree ${tree}\tb\n`)
    const commit = (await repo.git('commit-tree', tree, '-p', 'origin/main', '-m', 'bomb')).out.trim()
    const start = performance.now()
    await refused('檔案太多了', 'origin', `${commit}:main`)
    expect(performance.now() - start).toBeLessThan(10_000)
  })

  test('hooks, filters and config inside the repo never run on the server', async () => {
    const mark = join(tempDir('aina-mark'), 'ran')
    const run = `#!/bin/sh\ntouch ${mark}\n`
    repo.write({
      'hooks/post-receive': run,
      'hooks/update': run,
      '.githooks/pre-receive': run,
      '.gitattributes': '* filter=evil diff=evil merge=evil\n*.x export-subst\n',
      '.gitmodules': `[submodule "x"]\n\tpath = x\n\turl = ext::sh -c touch% ${mark}\n`,
      config: `[core]\n\tfsmonitor = touch ${mark}\n\tsshCommand = touch ${mark}\n[filter "evil"]\n\tclean = touch ${mark}\n\tsmudge = touch ${mark}\n`,
    })
    const pushed = await repo.push('藏東西')
    // git's own check may refuse the .gitmodules; either way nothing of it runs.
    if (pushed.code !== 0) await repo.git('reset', '-q', '--hard', 'origin/main')
    await get()
    await checkout(s, project, token)
    expect(existsSync(mark)).toBe(false)
  })

  test('half a pack, and something that is not one, are refused and leave nothing behind', async () => {
    const auth = { authorization: `Basic ${Buffer.from(`x:${token}`).toString('base64')}` }
    head = (await get()).head ?? ''
    const line = `${head} ${'2'.repeat(40)} refs/heads/main\0 report-status side-band-64k`
    const command = `${(line.length + 4).toString(16).padStart(4, '0')}${line}0000`
    for (const pack of ['', 'PACK', 'PACK\0\0\0\u0002\0\0\0\u0001junk', 'not a pack at all']) {
      const r = await fetch(`${s.site}/git/${project}.git/git-receive-pack`, {
        method: 'POST',
        headers: auth,
        body: command + pack,
      })
      expect(r.status).toBe(200)
      expect(await r.text()).toContain('ng refs/heads/main')
    }
    expect((await get()).head).toBe(head)
    const { incoming } = s.world.aina.paths.project(project)
    expect(readdirSync(incoming)).toEqual([])
  })
})

test('what an agent cannot see is in neither the push nor get_app', async () => {
  const w = s.world
  const p = await w.createProject(ann, '有秘密')
  const helper = w.agent(ann, '幫手')
  const secret = await createNode(w, ann.session, p, 'database', '薪資')
  const page = await createNode(w, ann.session, p, 'app', 'page')
  w.hide(ann, p, secret)
  const repo = await checkout(s, p, w.agentToken(helper))
  const dir = (await overview(w, w.agentSession(helper), p, page)).folder
  repo.write({ [`${dir}/aina.json`]: ainaJson({ read: [secret] }) })
  const known = await repo.push()
  expect(known.out).toContain(`這個專案沒有節點 ${secret}`)
  expect(known.out).not.toContain('薪資')
  expect(JSON.stringify(await overview(w, w.agentSession(helper), p, page))).not.toContain('薪資')
})

test('a crash between recording a push and moving the branch is put right when the project opens', async () => {
  const w = s.world
  const { appRepo } = w.aina.paths.project(project)
  const { head } = await get()
  const { out: parent } = await runGit(appRepo, ['rev-parse', 'main~1'])
  expect((await runGit(appRepo, ['update-ref', 'refs/heads/main', parent.trim()])).code).toBe(0)
  s.restart()
  await w.ok(w.humanSession(ann.id), 'projects.get', { projectId: project })
  expect((await runGit(appRepo, ['rev-parse', 'main'])).out.trim()).toBe(head ?? '')
  const fresh = await checkout(s, project, token)
  expect((await fresh.git('rev-parse', 'HEAD')).out.trim()).toBe(head ?? '')
})

test('a damaged repo does not keep the project from opening', async () => {
  const w = s.world
  const p = await w.createProject(ann, '壞掉的')
  const page = await createNode(w, ann.session, p, 'app', 'page')
  await overview(w, ann.session, p, page)
  const { appRepo } = w.aina.paths.project(p)
  writeFileSync(join(appRepo, 'refs/heads/main'), 'garbage')
  renameSync(join(appRepo, 'objects'), join(appRepo, 'lost'))
  s.restart()
  const error = spyOn(console, 'error').mockImplementation(() => {})
  await w.ok(w.humanSession(ann.id), 'projects.get', { projectId: p })
  expect(error).toHaveBeenCalled()
  error.mockRestore()
})
