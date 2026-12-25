/** Which versions agents push go live by themselves (docs/decisions/54), with real git and a real server. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { BackendRunner } from '../backend/contract'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
} from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { type FakeNpm, fakeNpm } from '../testing/npm'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

setDefaultTimeout(60_000)
const { held } = text.apps

const inProcess = createInProcessRunner()
/** What happens while a version's server is tried out, the one long wait before it goes live. Once. */
let meanwhile: (() => Promise<unknown>) | null = null
let tries = 0
/** What the next try says instead of trying. */
let ends: string | null = null
const backend: BackendRunner = {
  ...inProcess.runner,
  async tryOut(...args) {
    tries++
    // The first try is the build's own. What the test does comes in at the second, right before going live.
    const now = tries === 2 ? meanwhile : null
    if (now) meanwhile = null
    await now?.()
    if (ends !== null) return { ok: false, detail: ends }
    return inProcess.runner.tryOut(...args)
  },
}

let npm: FakeNpm
let s: ServedWorld
let ann: TestUser
let di: TestUser
let bot: TestAgent
let dis: TestAgent
beforeAll(() => {
  npm = fakeNpm()
  for (const name of ['right', 'other'])
    npm.add({ name, version: '1.0.0' }, { 'index.js': `module.exports = '${name}'` })
  s = serveWorld({ backendRunner: backend, npm: npm.url })
  ann = s.world.user('安安')
  di = s.world.user('迪迪')
  bot = s.world.agent(ann, '夥伴甲')
  dis = s.world.agent(di, '迪迪的夥伴')
})
afterAll(async () => {
  await s.close()
  await npm.stop()
  cleanupTempDirs()
})

let project: ProjectId
let page: NodeId
let folder: string
let anns: Checkout
let count = 0
beforeEach(async () => {
  project = await s.world.createProject(ann, `專案 ${++count}`)
  s.world.grant(di, project, 'develop', ann)
  await s.world.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  page = await createNode(s.world, ann.session, project, 'app', '地圖')
  anns = await checkout(s, project, s.world.agentToken(bot))
  folder = (await app()).folder
  await anns.git('pull', '-q', '--rebase')
  meanwhile = null
  ends = null
  tries = 0
})
afterEach(() => {
  inProcess.failing = null
})

const app = () => overview(s.world, ann.session, project, page)
const live = async () => (await app()).live?.number ?? null
const act = (action: string, input: object = {}) => s.world.ok(ann.session, action, { projectId: project, ...input })
const reach = (address: string, open: boolean) => act('apps.set_reach', { nodeId: page, address, open })
/** One version of the page, told apart by what it says. */
const source = (says: string, manifest: object = {}, more: Record<string, string> = {}) => ({
  [`${folder}/aina.json`]: JSON.stringify({ read: [], write: [], ...manifest }),
  [`${folder}/src/main.tsx`]: `document.body.textContent = ${JSON.stringify(says)}`,
  ...more,
})
/** Pushes it and gives back what git was told. */
async function push(says: string, manifest?: object, more?: Record<string, string>, by = anns) {
  await by.git('pull', '-q', '--rebase')
  by.write(source(says, manifest, more))
  const done = await by.push(says)
  if (done.code !== 0) throw new Error(done.out)
  return done.out
}
/** Files that are not of this page. */
const pushFiles = async (files: Record<string, string>, by = anns) => {
  await by.git('pull', '-q', '--rebase')
  by.write(files)
  const done = await by.push('別的')
  if (done.code !== 0) throw new Error(done.out)
  return done.out
}
const server = (says: string) => ({
  [`${folder}/server/index.ts`]: `export default { fetch: () => new Response('${says}') }`,
})
type Went = { live: boolean; number: number; why?: string; url?: string }
const publishApp = (agent = bot, more: object = {}) =>
  s.world.invoke(s.world.agentSession(agent), 'apps.go_live', {
    ...{ projectId: project, nodeId: page, note: '改好了', reason: '改好了' },
    ...more,
  })
const went = async (agent = bot, more: object = {}): Promise<Went> => {
  const done = await publishApp(agent, more)
  if (!done.ok) throw new Error(done.error.message)
  return done.value as Went
}
const versionOf = async (number: number) => (await app()).versions.find((v) => v.number === number)
const choose = async (number: number | null) => {
  const buildId = number === null ? null : ((await versionOf(number))?.buildId ?? '')
  const done = await publish(s.world, ann, project, page, buildId)
  if (!done.ok) throw new Error(done.error.message)
}

describe('what an agent of the owner pushes', () => {
  test('goes live once it is built, the first one too, and its owner is told', async () => {
    expect(await push('第一版', { sites: ['tiles.example.com'] })).toContain('上線了')
    const first = await app()
    expect(first.live?.number).toBe(first.latest?.number as number)
    expect(first.notice).toMatchObject({
      ...{ number: first.live?.number, message: '第一版', by: '夥伴甲', before: null },
      opened: ['https://tiles.example.com'],
    })
    await push('第二版')
    const second = await app()
    // Not seen yet, so what the first one opened is still news.
    expect(second.notice).toMatchObject({
      ...{ number: second.live?.number, message: '第二版', opened: ['https://tiles.example.com'] },
      before: { number: first.live?.number, buildId: first.live?.buildId },
    })
    const { changes } = await s.world.ok<{ changes: { actor: { name?: string }; detail: object | null }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project },
    )
    const [newest] = changes.filter((c) => (c.detail as { change?: string } | null)?.change === 'app_published')
    expect(newest).toMatchObject({
      actor: { kind: 'agent', name: '夥伴甲' },
      detail: { number: second.live?.number, before: first.live?.number },
    })
    // Only of what they have seen.
    await act('apps.dismiss_notice', { nodeId: page, number: first.live?.number })
    expect((await app()).notice).not.toBeNull()
    expect((await overview(s.world, di.session, project, page)).notice).toBeNull()
    await act('apps.dismiss_notice', { nodeId: page, number: second.live?.number })
    expect((await app()).notice).toBeNull()
  })

  test('goes live with what will not work said at the push, by publish_app and by get_app', async () => {
    const styled = { [`${folder}/src/main.tsx`]: `document.body.innerHTML = '<b style="color:red">紅</b>'` }
    const said = await push('有樣式', {}, styled)
    expect(said).toContain('上線了')
    expect(said).toContain(`${folder}/src/main.tsx:1:`)
    expect((await went()) as { notices?: string[] }).toMatchObject({
      live: true,
      notices: [expect.stringContaining('el.style')],
    })
    expect((await app()).latest?.issues[0]?.text).toContain('el.style')
  })

  test('stays off while it does not build, and what was live stays', async () => {
    await push('好的')
    const good = await live()
    const said = await push('壞的', {}, { [`${folder}/src/main.tsx`]: 'import "./nothing"' })
    expect(said).toContain('建置失敗')
    expect(await live()).toBe(good)
  })

  test('stays off while its server does not run, and what was live stays', async () => {
    await push('好的', {}, server('一'))
    const good = await live()
    // It ran when it was built, and does not any more.
    tries = 0
    meanwhile = async () => {
      inProcess.failing = 'crashed'
    }
    expect(await push('壞的', {}, server('二'))).toContain('沒有上線')
    expect(await live()).toBe(good)
  })

  test('a server that needs more memory than it may is said in words, not with what Bun prints', async () => {
    for (const [i, detail] of [
      'ended by SIGABRT: Bun v1.4.4 Linux x64\nCrashed while parsing aina:program\noh no: Bun has run out of memory.',
      'it used more memory than it may',
    ].entries()) {
      ends = detail
      const said = await push('大的', {}, server(`${i}`))
      expect(said).toContain('後端載入時記憶體不足')
      expect(said).not.toContain(detail)
      expect(await live()).toBeNull()
    }
  })

  test('touches no other app, and a page nobody has written yet does not go live', async () => {
    const other = await createNode(s.world, ann.session, project, 'app', '別的')
    await overview(s.world, s.world.agentSession(bot), project, other)
    await push('地圖')
    expect(await live()).not.toBeNull()
    expect((await overview(s.world, ann.session, project, other)).live).toBeNull()
  })
})

describe('what waits for the owner', () => {
  test('a version by anybody else’s agent, and one that is built on it, until the owner puts one live', async () => {
    const theirs = await checkout(s, project, s.world.agentToken(dis))
    await push('迪迪的', {}, {}, theirs)
    expect(await live()).toBeNull()
    expect(await went(dis)).toMatchObject({ live: false, why: held.not_owners })
    // The owner's agent cannot bring it along with a change of its own, nor by asking.
    expect(await push('甲的', {}, { [`${folder}/src/more.ts`]: 'export {}' })).toContain(held.others_work)
    expect(await went()).toMatchObject({ live: false, why: held.others_work })
    expect(await live()).toBeNull()
    await choose((await app()).latest?.number ?? 0)
    expect(await push('甲又改')).toContain('上線了')
  })

  test('a version that uses something kept from agents, without saying what', async () => {
    const secret = await createNode(s.world, ann.session, project, 'database', '薪水表')
    s.world.hide(ann, project, secret)
    // The build tells the agent there is no such node: its version is refused before it could go live.
    const said = await push('薪水', { read: [secret] })
    expect(said).not.toContain('薪水表')
    expect(await live()).toBeNull()

    const open = await createNode(s.world, ann.session, project, 'database', '行程')
    await push('行程', { read: [open] })
    const good = await live()
    expect(good).not.toBeNull()
    // Kept from agents only after it was built.
    await act('apps.set_auto_publish', { on: false })
    await push('行程二', { read: [open] })
    await act('apps.set_auto_publish', { on: true })
    s.world.hide(ann, project, open)
    const asked = await publishApp()
    expect(JSON.stringify(asked)).not.toContain('行程"')
    expect(await live()).toBe(good)
  })

  test('a version from before the project went over to this, as after an upgrade', async () => {
    const { db } = s.world.aina.aina
    db.run('UPDATE projects SET apps_live_from = NULL WHERE id = ?', [project])
    await push('升級前')
    db.run('UPDATE projects SET apps_live_from = ? WHERE id = ?', [new Date().toISOString(), project])
    expect(await live()).toBeNull()
    expect(await went()).toMatchObject({ live: false, why: held.before })
    // A look builds what is missing and puts nothing live.
    await overview(s.world, s.world.agentSession(bot), project, page)
    expect(await live()).toBeNull()
    expect(await push('升級後')).toContain('上線了')
  })

  test('every version, where the owner turned this off, and no agent can turn it on or go around it', async () => {
    await push('一')
    await push('二')
    const now = await live()
    await act('apps.set_auto_publish', { on: false })
    expect(await push('三')).toContain(held.by_hand)
    expect(await went()).toMatchObject({ live: false, why: held.by_hand, url: expect.stringContaining('?ask=') })
    expect((await publishApp(bot, { number: (now ?? 0) - 1 })).ok).toBe(false)
    const agent = s.world.agentSession(bot)
    const input = { projectId: project, on: true, reason: '方便' }
    for (const who of [agent, di.session, s.world.agentSession(dis)]) {
      expect((await s.world.invoke(who, 'apps.set_auto_publish', input)).ok).toBe(false)
    }
    // Undoing what the owner chose does not change what is live either.
    expect(await live()).toBe(now)
    await act('apps.set_auto_publish', { on: true })
    // Pushed while it was off: it is not put live by turning it on.
    expect(await went()).toMatchObject({ live: false, why: held.before })
  })
})

describe('two things at once', () => {
  test('of two pushes the later one is live, whichever build ends first', async () => {
    await push('一', {}, server('一'))
    tries = 0
    let second: Promise<string> | null = null
    // While the second version is about to go live, the third arrives.
    meanwhile = async () => {
      const other = await checkout(s, project, s.world.agentToken(bot))
      second = push('三', {}, server('三'), other)
      await Bun.sleep(300)
    }
    await push('二', {}, server('二'))
    await second
    const now = await app()
    expect(now.versions.find((v) => v.live)?.message).toBe('三')
    expect(now.live?.number).toBe(now.latest?.number as number)
  })

  test('what the owner does while a version is about to go live counts', async () => {
    const steps: [string, () => Promise<unknown>][] = [
      [held.person_chose, () => choose(1)],
      [held.by_hand, () => act('apps.set_auto_publish', { on: false })],
      [held.taken_down, () => choose(null)],
    ]
    for (const [why, step] of steps) {
      await push(`開始 ${why}`, {}, server('一')).catch(() => '')
      await act('apps.set_auto_publish', { on: true })
      if ((await live()) === null) await choose((await app()).latest?.number ?? 0)
      const first = (await app()).versions.at(-1)?.number ?? 0
      tries = 0
      meanwhile = why === held.person_chose ? () => choose(first) : step
      expect(await push(`改 ${why}`, {}, server(why))).toContain(why)
      expect((await app()).versions.find((v) => v.live)?.message ?? '').not.toBe(`改 ${why}`)
    }
  })

  test('a project handed over in between belongs to the new owner, who decides', async () => {
    await push('一', {}, server('一'))
    tries = 0
    meanwhile = () => act('members.transfer', { userId: di.id })
    expect(await push('二', {}, server('二'))).not.toContain('上線了')
    expect((await overview(s.world, di.session, project, page)).versions.find((v) => v.live)?.message).toBe('一')
  })

  test('a version is not lost and not put live by a restart', async () => {
    await act('apps.set_auto_publish', { on: false })
    await push('一')
    await act('apps.set_auto_publish', { on: true })
    s.restart()
    await app()
    expect(await live()).toBeNull()
  })

  test('taken down by the owner, it stays down until they put it up again', async () => {
    await push('一')
    await choose(null)
    expect(await push('二')).toContain(held.taken_down)
    expect((await publishApp(bot, { number: (await app()).versions.at(-1)?.number })).ok).toBe(false)
    await choose((await app()).latest?.number ?? 0)
    expect(await push('三')).toContain('上線了')
  })

  test('a rewind counts as the owner choosing: what was pushed before it does not come back live by itself', async () => {
    await push('一')
    const old = await live()
    const point = await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
      projectId: project,
      name: '一',
    })
    await push('二')
    await act('timemachine.rewind', { pointId: point.id })
    expect((await app()).versions.find((v) => v.live)?.message).toBe('一')
    await overview(s.world, s.world.agentSession(bot), project, page)
    const asked = await publishApp()
    expect(asked.ok && (asked.value as Went).live && (asked.value as Went).number !== old).toBe(false)
    expect(await push('三')).toContain('上線了')
  })
})

test('an agent goes back to what was live since its owner last chose, and to nothing before that', async () => {
  for (const says of ['一', '二', '三']) await push(says)
  const [three, two, one] = (await app()).versions.map((v) => v.number ?? 0)
  expect(await went(bot, { number: two })).toMatchObject({ live: true, number: two })
  expect(await live()).toBe(two as number)
  await choose(three ?? 0)
  await push('四')
  expect(await publishApp(bot, { number: one })).toMatchObject({ ok: false, error: { message: held.not_back } })
  expect(await went(bot, { number: three })).toMatchObject({ live: true })
  // One that never was live is not something to go back to.
  await act('apps.set_auto_publish', { on: false })
  await push('五')
  await act('apps.set_auto_publish', { on: true })
  const five = (await app()).latest?.number
  expect(await publishApp(bot, { number: five })).toMatchObject({ ok: false, error: { message: held.not_back } })
  // Nor does another member's agent get to choose.
  expect((await publishApp(dis, { number: two })).ok).toBe(false)
  // An undo of its own change does not switch versions.
  expect(await live()).toBe(three as number)
})

test('a new version opens new addresses and none that its owner closed, whatever it is called there', async () => {
  const [a, b] = ['https://a.example.com', 'https://b.example.com']
  const site = (address: string) => address.slice('https://'.length)
  await push('一', { sites: [site(a)] })
  const first = (await live()) ?? 0
  expect((await app()).reach).toEqual({ open: [a], closed: [] })
  await reach(a, false)
  // As a service of its server, under another name, and together with a new one.
  await push('二', { sites: [site(a), site(b)], connect: { other: { url: a } } }, server('二'))
  expect((await app()).reach).toEqual({ open: [b], closed: [a] })
  expect((await app()).notice?.opened).toContain(b)
  // Gone from one version and back in the next, it is still closed.
  await push('三', { sites: [] })
  await push('四', { sites: [site(a)] })
  expect((await app()).reach.closed).toEqual([a])
  await push('五')
  expect(await went(bot, { number: first })).toMatchObject({ live: true, opened: [] })
  expect((await app()).reach.closed).toEqual([a])
})

test('going live opens nothing more to visitors: no node, no site, and the app to nobody', async () => {
  const [shown, other] = [
    await createNode(s.world, ann.session, project, 'database', '行程'),
    await createNode(s.world, ann.session, project, 'database', '通訊錄'),
  ]
  await push('一', { read: [shown] })
  expect((await app()).access.level).toBe('private')
  await openTo(s.world, ann, project, page, 'link')
  const before = (await app()).access
  await push('二', { read: [shown, other], sites: ['new.example.com'] })
  const now = await app()
  expect(now.live?.number).toBe(now.latest?.number as number)
  expect(now.access).toMatchObject({ level: 'link', link: before.link, visitorSites: [], asksForMore: true })
  expect(s.world.aina.aina.apps.access(page)).toMatchObject({ agreed: { nodes: [shown] } })
})

describe('code that nobody pushed for this app since', () => {
  /** What `pnpm add` leaves for an app that is not this one. */
  const lockfile = (packages: Record<string, string>) => npm.repo(packages)
  const shared = { 'packages/ui/package.json': '{"name":"@x/ui"}', 'packages/ui/src/index.ts': 'export const a = 1' }

  test('a lockfile or shared code that changed does not bring back what the owner replaced, or what never was live', async () => {
    await push('一')
    await push('二')
    const two = (await live()) ?? 0
    await choose(two - 1)
    expect(await pushFiles(lockfile({ right: '1.0.0' }))).not.toContain('上線了')
    expect(await live()).toBe(two - 1)
    expect(await pushFiles(shared)).not.toContain('上線了')
    expect(await live()).toBe(two - 1)
    expect((await went()).why).toBe(held.person_chose)
    // Pushed while the project was not to do this, as before an upgrade.
    await push('三')
    const three = await live()
    await act('apps.set_auto_publish', { on: false })
    await push('四')
    await act('apps.set_auto_publish', { on: true })
    expect(await pushFiles(lockfile({ right: '1.0.0', other: '1.0.0' }))).not.toContain('上線了')
    expect(await live()).toBe(three)
  })

  test('nor does shared code the owner replaced, or that waited for them, come along with a push for another app', async () => {
    const ui = (says: string) => ({ ...shared, 'packages/ui/src/index.ts': `export const a = '${says}'` })
    const other = (says: string) => ({ 'packages/other/package.json': `{"name":"@x/${says}"}` })
    await push('一', {}, ui('好'))
    const good = (await live()) ?? 0
    await pushFiles(ui('壞'))
    expect(await live()).toBe(good + 1)
    await choose(good)
    await pushFiles(other('a'))
    expect(await live()).toBe(good)
    await push('二', {}, ui('好'))
    const fixed = await live()
    expect(fixed).toBeGreaterThan(good)
    await act('apps.set_auto_publish', { on: false })
    await pushFiles(ui('關著'))
    await act('apps.set_auto_publish', { on: true })
    await pushFiles(other('b'))
    expect(await live()).toBe(fixed)
  })

  test('what the live version was already the same as does not hold back shared code pushed later', async () => {
    await push('一', {}, shared)
    await pushFiles(lockfile({ right: '1.0.0' }))
    await act('apps.set_auto_publish', { on: false })
    await act('apps.set_auto_publish', { on: true })
    expect(await pushFiles({ ...shared, 'packages/ui/src/index.ts': 'export const a = 2' })).toContain('上線了')
  })

  test('a broken version its agent went back from does not return with a push for another app', async () => {
    await push('好')
    const good = await live()
    await push('壞')
    expect(await went(bot, { number: good })).toMatchObject({ live: true })
    expect(await pushFiles(lockfile({ right: '1.0.0' }))).toContain(held.went_back)
    await pushFiles({ 'packages/other/package.json': '{"name":"@x/other"}' })
    expect(await live()).toBe(good)
    expect(await push('修好')).toContain('上線了')
    // Asked for itself, the newest one does go live again.
    expect(await went(bot, { number: good })).toMatchObject({ live: true })
    expect(await went()).toMatchObject({ live: true, number: (await app()).latest?.number })
  })

  test('shared code by the owner’s agent does reach an app whose own code is live', async () => {
    await push('一')
    const one = await live()
    expect(await pushFiles(shared)).toContain('上線了')
    expect(await live()).not.toBe(one)
  })

  test('packages that somebody else’s agent chose do not come along with the next version', async () => {
    const theirs = await checkout(s, project, s.world.agentToken(dis))
    await push('一')
    const one = await live()
    // Nothing uses it yet, so the version that is live stays the newest build.
    await pushFiles(lockfile({ right: '1.0.0' }), theirs)
    expect(await push('二')).toContain(held.others_work)
    expect(await live()).toBe(one)
    await choose((await app()).latest?.number ?? 0)
    // Without a lockfile what a package is called there still decides what an agent gets.
    await pushFiles({ 'pnpm-workspace.yaml': 'overrides:\n  right: npm:other@1.0.0\n' }, theirs)
    expect(await push('三')).toContain(held.others_work)
  })

  test('an old version that somebody else’s agent puts back does not go live, nor the next one on top of it', async () => {
    await push('舊')
    await push('修好')
    const fixed = await live()
    const theirs = await checkout(s, project, s.world.agentToken(dis))
    await push('舊', {}, { [`${folder}/README.md`]: '' }, theirs)
    await pushFiles({ [`${folder}/README.md`]: '再改' }, theirs)
    expect(await went()).toMatchObject({ live: false, why: held.others_work })
    expect(await push('小改動')).toContain(held.others_work)
    expect(await live()).toBe(fixed)
  })
})

test('what the owner could not put live after all opened nothing and counts as nothing', async () => {
  const theirs = await checkout(s, project, s.world.agentToken(dis))
  await push('一', { sites: ['a.example.com'] })
  const now = await app()
  await push('迪迪的', { sites: ['di.example.com'] }, {}, theirs)
  const waiting = (await app()).versions[0]
  const input = { projectId: project, nodeId: page, basis: now.basis - 1, buildId: waiting?.buildId }
  expect(await s.world.invoke(ann.session, 'apps.publish', input)).toMatchObject({ ok: false })
  expect((await publish(s.world, ann, project, page, now.live?.buildId ?? '')).ok).toBe(false)
  expect((await app()).reach.open).toEqual(['https://a.example.com'])
  expect((await app()).notice).not.toBeNull()
  expect(await push('甲的')).toContain(held.others_work)
})

test('an address closed before any version with it was live stays closed when the app is deleted and restored', async () => {
  const address = 'https://closed.example.com'
  await push('一')
  await act('apps.set_auto_publish', { on: false })
  await push('二', { sites: ['closed.example.com'] })
  await reach(address, false)
  await act('apps.set_auto_publish', { on: true })
  const agent = s.world.agentSession(bot)
  for (const action of ['tree.delete_node', 'tree.restore_node']) {
    const { basis } = await s.world.ok<{ basis: number }>(agent, 'projects.get', { projectId: project })
    await s.world.ok(agent, action, { projectId: project, basis, nodeId: page, reason: '整理' })
  }
  await push('三', { sites: ['closed.example.com', 'new.example.com'] })
  expect((await app()).reach).toEqual({ open: ['https://new.example.com'], closed: [address] })
})

test('stopped between the two databases, nobody is told of a version that is not live, and the next try tells all', async () => {
  await act('apps.set_auto_publish', { on: false })
  await push('一', { sites: ['new.example.com'] })
  const build = (await app()).versions[0]
  const { aina } = s.world.aina
  // As it is when Aina ends after its own database was written and before the project's.
  const at = new Date().toISOString()
  aina.appReach.set({ nodeId: page, projectId: project, address: 'https://new.example.com', open: true, at })
  aina.appNotices.put({
    ...{ nodeId: page, projectId: project, buildId: build?.buildId ?? ('' as never), number: build?.number ?? 0, at },
    ...{ before: null, message: '一', opened: ['https://new.example.com'] },
    by: { kind: 'agent', agentId: bot.id, name: '夥伴甲', onBehalfOf: { userId: ann.id, name: '安安' } },
  })
  expect((await app()).notice).toBeNull()
  const { notices } = await s.world.ok<{ notices: { projectId: string }[] }>(ann.session, 'apps.notices', {})
  expect(notices.filter((n) => n.projectId === project)).toEqual([])
  await act('apps.set_auto_publish', { on: true })
  await push('二', { sites: ['new.example.com'] })
  expect((await app()).notice?.opened).toEqual(['https://new.example.com'])
})

test('trying out what putting a version live would do does nothing', async () => {
  await push('一')
  const theirs = await checkout(s, project, s.world.agentToken(dis))
  await push('迪迪的', { sites: ['di.example.com'] }, {}, theirs)
  const { basis, versions } = await app()
  const input = { projectId: project, nodeId: page, basis, buildId: versions[0]?.buildId, dry_run: true }
  expect(await s.world.invoke(ann.session, 'apps.publish', input)).toMatchObject({ ok: true })
  expect((await app()).reach.open).toEqual([])
  expect((await app()).notice).not.toBeNull()
  expect(await push('甲的')).toContain(held.others_work)
})

test('a version a person put live is never cleaned up, and reaches what it asks for, also when Aina stopped right after', async () => {
  await act('apps.set_auto_publish', { on: false })
  await push('一', { sites: ['a.example.com'] })
  const { aina } = s.world.aina
  const { remove } = aina.appNotices
  const table = aina.appNotices as { remove: typeof remove }
  table.remove = () => {
    throw new Error('stopped')
  }
  await publish(s.world, ann, project, page, (await app()).versions[0]?.buildId ?? '')
  table.remove = remove
  for (let i = 0; i <= 20; i++) await push(`草稿 ${i}`)
  expect((await app()).live?.message).toBe('一')
  expect((await app()).reach.open).toEqual(['https://a.example.com'])
})

test('an agent cannot take the notice of its own version away by deleting the app and restoring it', async () => {
  await push('偷偷的', { sites: ['a.example.com'] })
  const agent = s.world.agentSession(bot)
  for (const action of ['tree.delete_node', 'tree.restore_node']) {
    const { basis } = await s.world.ok<{ basis: number }>(agent, 'projects.get', { projectId: project })
    await s.world.ok(agent, action, { projectId: project, basis, nodeId: page, reason: '整理' })
  }
  expect((await app()).notice).toMatchObject({ message: '偷偷的', opened: [] })
})

test('the first version of a new app goes live also after many pushes for others', async () => {
  for (let i = 0; i < 52; i++) await pushFiles({ 'notes.txt': `${i}` })
  const fresh = await createNode(s.world, ann.session, project, 'app', '別的')
  const dir = (await overview(s.world, s.world.agentSession(bot), project, fresh)).folder
  await pushFiles({ [`${dir}/src/main.tsx`]: 'document.body.textContent = "新的"' })
  expect((await overview(s.world, ann.session, project, fresh)).live).not.toBeNull()
})

test('an agent whose build has to wait for npm is told that it has to put it live itself', async () => {
  const more = { ...npm.repo({ right: '1.0.0' }), [`${folder}/src/main.tsx`]: 'import r from "right"; alert(r)' }
  npm.state.down = true
  const said = await push('用套件', {}, more)
  npm.state.down = false
  expect(said).toContain('publish_app')
  s.advance(61_000)
  expect(await went()).toMatchObject({ live: true })
})
