/** Which versions agents push go live by themselves (docs/decisions/54), with real git and a real server. */

import { afterAll, describe, expect, spyOn } from 'bun:test'
import { writeMetaFor } from '../actions/services'
import { sessionFromLogin, startLogin } from '../auth/logins'
import type { BackendRunner } from '../backend/contract'
import { commit } from '../changes/committer'
import { mintSession } from '../core/actor'
import { appRepoTable, mainBranch, scopeOf } from '../core/apps'
import { fail } from '../core/errors'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import { storeOf } from '../gate/gate'
import { ainaJson } from '../testing/aina-json'
import { addVersion, checkout, createNode, openTo, overview, publish, serveWorld } from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { putFiles } from '../testing/files'
import { fakeNpm } from '../testing/npm'
import { pushService } from '../testing/push'
import { sideBySide } from '../testing/side-by-side'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'
import { buildLimits } from './limits'

const { held } = text.apps

type Went = { live: boolean; number: number; why?: string; url?: string }
type Point = { id: string; at: string; cause: string; name: string | null }

/** A server that one test after another has to itself, so that what builds for 安安 is started once. */
function setUp() {
  const inProcess = createInProcessRunner()
  const trial = {
    /** What happens while a version's server is tried out, the one long wait before it goes live. Once. */
    meanwhile: null as (() => Promise<unknown>) | null,
    tries: 0,
    /** What the next try says instead of trying. */
    ends: null as string | null,
  }
  const backend: BackendRunner = {
    ...inProcess.runner,
    async tryOut(...args) {
      trial.tries++
      // The first try is the build's own. What the test does comes in at the second, right before going live.
      const now = trial.tries === 2 ? trial.meanwhile : null
      if (now) trial.meanwhile = null
      await now?.()
      if (trial.ends !== null) return { ok: false, detail: trial.ends }
      return inProcess.runner.tryOut(...args)
    },
  }
  const npm = fakeNpm()
  for (const name of ['right', 'other'])
    npm.add({ name, version: '1.0.0' }, { 'index.js': `module.exports = '${name}'` })
  const pushes = pushService(() => s.now())
  const s = serveWorld({
    backendRunner: backend,
    npm: npm.url,
    push: { send: pushes.send },
    alsoAt: 'https://aina.example.com',
  })
  const ann = s.world.user('安安')
  const di = s.world.user('迪迪')
  const bot = s.world.agent(ann, '夥伴甲')
  const dis = s.world.agent(di, '迪迪的夥伴')

  const tidy = async () => {
    inProcess.failing = null
    Object.assign(trial, { meanwhile: null, tries: 0, ends: null })
  }
  const end = async () => {
    await s.close()
    await npm.stop()
  }
  const site = { s, npm, pushes, inProcess, trial, ann, di, bot, dis }
  return { site, tidy, end }
}
type Site = ReturnType<typeof setUp>['site']

let count = 0

/** A project of 安安's for one test alone. It holds one app nobody has written yet. */
async function begin(site: Site) {
  const { s, npm, pushes, inProcess, trial, ann, di, bot, dis } = site
  const project = await s.world.createProject(ann, `專案 ${++count}`)
  s.world.grant(di, project, 'develop', ann)
  await s.world.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const page = await createNode(s.world, ann.session, project, 'app', '地圖')
  const app = () => overview(s.world, ann.session, project, page)
  const { folder } = await app()
  const anns = await checkout(s, project, s.world.agentToken(bot))

  const live = async () => (await app()).live?.number ?? null
  const act = (action: string, input: object = {}) => s.world.ok(ann.session, action, { projectId: project, ...input })
  const reach = (address: string, open: boolean) => act('apps.set_reach', { nodeId: page, address, open })
  /** One version of the page, told apart by what it says. */
  const source = (says: string, manifest: object = {}, more: Record<string, string> = {}) => ({
    [`${folder}/aina.json`]: ainaJson({ read: [], write: [], ...manifest }),
    [`${folder}/src/main.tsx`]: `document.body.textContent = ${JSON.stringify(says)}`,
    ...more,
  })
  /** Pushes it and gives back what git was told. */
  async function push(says: string, manifest?: object, more?: Record<string, string>, by = anns) {
    await by.catchUp()
    by.write(source(says, manifest, more))
    const done = await by.push(says)
    if (done.code !== 0) throw new Error(done.out)
    return done.out
  }
  /** Files that are not of this page. */
  const pushFiles = async (files: Record<string, string>, by = anns) => {
    await by.catchUp()
    by.write(files)
    const done = await by.push('別的')
    if (done.code !== 0) throw new Error(done.out)
    return done.out
  }
  const server = (says: string) => ({
    [`${folder}/server/index.ts`]: `export default { fetch: () => new Response('${says}') }`,
  })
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

  const points = async (session = ann.session) =>
    (await s.world.ok<{ points: Point[] }>(session, 'timemachine.list_restore_points', { projectId: project })).points
  const published = async () => (await points()).filter((p) => p.cause === 'before_publish')
  const titlesAt = async (pointId: string) =>
    (
      await s.world.ok<{ tree: { title: string }[] }>(ann.session, 'timemachine.tree_at', {
        projectId: project,
        pointId,
      })
    ).tree.map((n) => n.title)
  const note = (title: string, session = ann.session) => createNode(s.world, session, project, 'doc', title)
  const offer = async () => (await app()).rewind
  const rewind = (pointId: string) =>
    s.world.ok<{ before: string }>(ann.session, 'timemachine.rewind', {
      projectId: project,
      pointId,
    })
  const store = () => {
    const h = s.world.aina.gate.open(ann.session, project, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return storeOf(h.value)
  }
  /** Main at this commit, as a push of the owner's agent leaves it. */
  const movedMain = (head: string) => {
    const by = s.world.agentSession(bot)
    const h = s.world.aina.gate.open(by, project, { mode: 'write', role: 'develop' })
    if (!h.ok) throw new Error(h.error.code)
    const meta = writeMetaFor(s.world.aina.aina, by, 'apps.push', {})
    commit(h.value, meta, 'unchecked', (tx) => tx.put(appRepoTable, { branch: mainBranch, head }))
  }
  /** As a disk that is full or a damaged file would have it: no point can be made until `mend`. */
  const breakPoints = () => store().points.run('ALTER TABLE chunk RENAME TO chunk_gone')
  const mend = () => store().points.run('ALTER TABLE chunk_gone RENAME TO chunk')
  /** A version of the owner's agent that may go live as soon as it is asked for. */
  const pushHeld = async (says: string) => {
    await note(`${says}之前`)
    breakPoints()
    expect(await push(says)).toContain(held.no_point)
    mend()
  }
  /** `on`, a write to one of the project's databases, fails until what is given back is called. */
  const failing = (db: 'db' | 'log' | 'points', on: string, when = '1') => {
    store()[db].exec(`CREATE TRIGGER failing BEFORE ${on} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    return () => store()[db].exec('DROP TRIGGER failing')
  }
  const stored = () =>
    store()
      .points.all<{ id: string }>('SELECT id FROM point ORDER BY id DESC')
      .map((p) => p.id)
  /** Two versions that went live, and something written since. */
  const twoVersions = async () => {
    await push('第一版')
    await push('第二版')
    await note('第二版寫壞的')
  }

  /** Logged in now, which the tests before this may have moved months ahead. */
  const device = (who: TestUser) => {
    const { aina } = s.world.aina
    const client = { userAgent: 'test', ip: null, devices: [] }
    const secret = startLogin(aina, who.id, { kind: 'link' }, client, new Date(s.now()))
    return sessionFromLogin(aina, secret, { kind: 'web' }) ?? fail.notFound()
  }
  /** Where this person's phone would get it, after everything that is to be sent has gone. */
  async function phone(who: TestUser) {
    const { endpoint } = await pushes.subscribe(s.world, device(who))
    return async () => {
      await s.world.aina.push.idle()
      return pushes.messages(endpoint)
    }
  }

  return {
    ...{ s, npm, pushes, inProcess, trial, ann, di, bot, dis, project, page, folder, anns },
    /** What `pnpm add` leaves for an app that is not this one. */
    lockfile: (packages: Record<string, string>) => npm.repo(packages),
    ...{ app, live, act, reach, push, pushFiles, server, publishApp, went, versionOf, choose },
    ...{ points, published, titlesAt, note, offer, rewind, store, breakPoints, mend, pushHeld, failing, stored },
    ...{ twoVersions, device, phone, movedMain },
  }
}

const beside = sideBySide(setUp, 60_000)
type Work = (made: Awaited<ReturnType<typeof begin>>) => Promise<void>
const test = (name: string, work: Work) => beside.test(name, async ({ site }) => work(await begin(site)))
const beforeRelease = (name: string, work: Work) =>
  beside.beforeRelease(name, async ({ site }) => work(await begin(site)))
/**
 * The server prints what goes wrong. While a test has that happen on purpose nothing is shown, and it can ask for what
 * was printed of its project. Others run at the same time, so it is shown again once the last of them is through.
 */
const hush = () => spyOn(console, 'error').mockImplementation(() => {})
let expecting = 0
let printed: ReturnType<typeof hush> | null = null
const expectErrors = () => {
  if (expecting++ === 0) printed = hush()
  return () => {
    if (--expecting === 0) printed?.mockRestore()
  }
}
const printedOf = (project: ProjectId) => printed?.mock.calls.filter(([what]) => String(what).includes(project)) ?? []
afterAll(cleanupTempDirs)

describe('what an agent of the owner pushes', () => {
  test('goes live once it is built, the first one too, and its owner is told', async (made) => {
    const { s, ann, di, project, page, app, act, push } = made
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

  test('goes live with what will not work said at the push, by publish_app and by get_app', async (made) => {
    const { folder, app, push, went } = made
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

  test('stays off while it does not build, and what was live stays', async ({ folder, live, push }) => {
    await push('好的')
    const good = await live()
    const said = await push('壞的', {}, { [`${folder}/src/main.tsx`]: 'import "./nothing"' })
    expect(said).toContain('建置失敗')
    expect(await live()).toBe(good)
  })

  test('stays off while its server does not run, and what was live stays', async (made) => {
    const { inProcess, trial, live, push, server } = made
    await push('好的', {}, server('一'))
    const good = await live()
    // It ran when it was built, and does not any more.
    trial.tries = 0
    trial.meanwhile = async () => {
      inProcess.failing = 'crashed'
    }
    expect(await push('壞的', {}, server('二'))).toContain('沒有上線')
    expect(await live()).toBe(good)
  })

  test('a server that needs more memory than it may is said in words, not with what Bun prints', async (made) => {
    const { trial, live, push, server } = made
    for (const [i, detail] of [
      'ended by SIGABRT: Bun v1.4.4 Linux x64\nCrashed while parsing aina:program\noh no: Bun has run out of memory.',
      'it used more memory than it may',
    ].entries()) {
      trial.ends = detail
      const said = await push('大的', {}, server(`${i}`))
      expect(said).toContain('後端載入時記憶體不足')
      expect(said).not.toContain(detail)
      expect(await live()).toBeNull()
    }
  })

  test('touches no other app, and a page nobody has written yet does not go live', async (made) => {
    const { s, ann, bot, project, live, push } = made
    const other = await createNode(s.world, ann.session, project, 'app', '別的')
    await overview(s.world, s.world.agentSession(bot), project, other)
    await push('地圖')
    expect(await live()).not.toBeNull()
    expect((await overview(s.world, ann.session, project, other)).live).toBeNull()
  })
})

describe('what waits for the owner', () => {
  test('a version by anybody else’s agent, and one that is built on it, until the owner puts one live', async (made) => {
    const { s, dis, project, folder, app, live, push, went, choose } = made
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

  test('a version that uses something kept from agents, without saying what', async (made) => {
    const { s, ann, project, live, act, push, publishApp } = made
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

  test('a version from before the project went over to this, as after an upgrade', async (made) => {
    const { s, bot, project, page, live, push, went } = made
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

  test('every version, where the owner turned this off, and no agent can turn it on or go around it', async (made) => {
    const { s, di, bot, dis, project, live, act, push, publishApp, went } = made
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
  test('of two pushes the later one is live, whichever build ends first', async (made) => {
    const { s, trial, bot, project, app, push, server } = made
    await push('一', {}, server('一'))
    trial.tries = 0
    let second: Promise<string> | null = null
    // While the second version is about to go live, the third arrives.
    trial.meanwhile = async () => {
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

  beforeRelease('what the owner does while a version is about to go live counts', async (made) => {
    const { trial, app, live, act, push, server, choose } = made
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
      trial.tries = 0
      trial.meanwhile = why === held.person_chose ? () => choose(first) : step
      expect(await push(`改 ${why}`, {}, server(why))).toContain(why)
      expect((await app()).versions.find((v) => v.live)?.message ?? '').not.toBe(`改 ${why}`)
    }
  })

  test('a project handed over in between belongs to the new owner, who decides', async (made) => {
    const { s, trial, di, project, page, act, push, server } = made
    await push('一', {}, server('一'))
    trial.tries = 0
    trial.meanwhile = () => act('members.transfer', { userId: di.id })
    expect(await push('二', {}, server('二'))).not.toContain('上線了')
    expect((await overview(s.world, di.session, project, page)).versions.find((v) => v.live)?.message).toBe('一')
  })

  test('a version is not lost and not put live by a restart', async ({ s, app, live, act, push }) => {
    await act('apps.set_auto_publish', { on: false })
    await push('一')
    await act('apps.set_auto_publish', { on: true })
    s.restart()
    await app()
    expect(await live()).toBeNull()
  })

  test('taken down by the owner, it stays down until they put it up again', async (made) => {
    const { bot, app, push, publishApp, choose } = made
    await push('一')
    await choose(null)
    expect(await push('二')).toContain(held.taken_down)
    expect((await publishApp(bot, { number: (await app()).versions.at(-1)?.number })).ok).toBe(false)
    await choose((await app()).latest?.number ?? 0)
    expect(await push('三')).toContain('上線了')
  })

  test('a rewind counts as the owner choosing: what was pushed before it does not come back live by itself', async (made) => {
    const { s, ann, bot, project, page, app, live, act, push, publishApp } = made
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

test('an agent goes back to what was live since its owner last chose, and to nothing before that', async (made) => {
  const { bot, dis, app, live, act, push, publishApp, went, choose } = made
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

test('a new version opens new addresses and none that its owner closed, whatever it is called there', async (made) => {
  const { bot, app, live, reach, push, server, went } = made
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

test('going live opens nothing more to visitors: no node, no site, and the app to nobody', async (made) => {
  const { s, ann, project, page, app, push } = made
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
  const shared = { 'packages/ui/package.json': '{"name":"@x/ui"}', 'packages/ui/src/index.ts': 'export const a = 1' }

  test('a lockfile or shared code that changed does not bring back what the owner replaced, or what never was live', async (made) => {
    const { live, act, push, pushFiles, went, choose, lockfile } = made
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

  test('nor does shared code the owner replaced, or that waited for them, come along with a push for another app', async (made) => {
    const { live, act, push, pushFiles, choose } = made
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

  test('what the live version was already the same as does not hold back shared code pushed later', async (made) => {
    const { act, push, pushFiles, lockfile } = made
    await push('一', {}, shared)
    await pushFiles(lockfile({ right: '1.0.0' }))
    await act('apps.set_auto_publish', { on: false })
    await act('apps.set_auto_publish', { on: true })
    expect(await pushFiles({ ...shared, 'packages/ui/src/index.ts': 'export const a = 2' })).toContain('上線了')
  })

  test('a broken version its agent went back from does not return with a push for another app', async (made) => {
    const { bot, app, live, push, pushFiles, went, lockfile } = made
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

  test('shared code by the owner’s agent does reach an app whose own code is live', async (made) => {
    const { live, push, pushFiles } = made
    await push('一')
    const one = await live()
    expect(await pushFiles(shared)).toContain('上線了')
    expect(await live()).not.toBe(one)
  })

  test('packages that somebody else’s agent chose do not come along with the next version', async (made) => {
    const { s, dis, project, app, live, push, pushFiles, choose, lockfile } = made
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

  beforeRelease(
    'an old version that somebody else’s agent puts back does not go live, nor the next one on top of it',
    async (made) => {
      const { s, dis, project, folder, live, push, pushFiles, went } = made
      await push('舊')
      await push('修好')
      const fixed = await live()
      const theirs = await checkout(s, project, s.world.agentToken(dis))
      await push('舊', {}, { [`${folder}/README.md`]: '' }, theirs)
      await pushFiles({ [`${folder}/README.md`]: '再改' }, theirs)
      expect(await went()).toMatchObject({ live: false, why: held.others_work })
      expect(await push('小改動')).toContain(held.others_work)
      expect(await live()).toBe(fixed)
    },
  )
})

test('what the owner could not put live after all opened nothing and counts as nothing', async (made) => {
  const { s, ann, dis, project, page, app, push } = made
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

test('an address closed before any version with it was live stays closed when the app is deleted and restored', async (made) => {
  const { s, bot, project, page, app, act, reach, push } = made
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

test('stopped between the two databases, nobody is told of a version that is not live, and the next try tells all', async (made) => {
  const { s, ann, bot, project, page, app, act, push } = made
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

test('trying out what putting a version live would do does nothing', async (made) => {
  const { s, ann, dis, project, page, app, push } = made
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

test('a version a person put live stays while it is, and reaches what it asks for, also when Aina stopped right after', async (made) => {
  const { s, ann, project, page, app, act, push, store, versionOf } = made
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
  // More than are kept.
  for (let i = 0; i < buildLimits.keep; i++) addVersion(store(), page, `草稿 ${i}`)
  await push('最後的草稿')
  expect(await versionOf(3)).toBeUndefined()
  expect((await app()).live?.message).toBe('一')
  expect((await app()).reach.open).toEqual(['https://a.example.com'])
})

test('an agent cannot take the notice of its own version away by deleting the app and restoring it', async (made) => {
  const { s, bot, project, page, app, push } = made
  await push('偷偷的', { sites: ['a.example.com'] })
  const agent = s.world.agentSession(bot)
  for (const action of ['tree.delete_node', 'tree.restore_node']) {
    const { basis } = await s.world.ok<{ basis: number }>(agent, 'projects.get', { projectId: project })
    await s.world.ok(agent, action, { projectId: project, basis, nodeId: page, reason: '整理' })
  }
  expect((await app()).notice).toMatchObject({ message: '偷偷的', opened: [] })
})

test('the first version of a new app goes live also after many pushes for others', async (made) => {
  const { s, ann, bot, project, anns, movedMain, pushFiles } = made
  // More than are looked at at once. They only move main, as if it had gone back and forth between two commits.
  await pushFiles({ 'notes.txt': '一' })
  const { out } = await anns.git('log', '--format=%H', '-2')
  const [last = '', before = ''] = out.trim().split('\n')
  for (let i = 0; i < 26; i++) for (const head of [before, last]) movedMain(head)
  const fresh = await createNode(s.world, ann.session, project, 'app', '別的')
  const dir = (await overview(s.world, s.world.agentSession(bot), project, fresh)).folder
  await pushFiles({ [`${dir}/src/main.tsx`]: 'document.body.textContent = "新的"' })
  expect((await overview(s.world, ann.session, project, fresh)).live).not.toBeNull()
})

test('an agent whose build has to wait for npm is told that it has to put it live itself', async (made) => {
  const { s, npm, folder, push, went } = made
  const more = { ...npm.repo({ right: '1.0.0' }), [`${folder}/src/main.tsx`]: 'import r from "right"; alert(r)' }
  npm.state.down = true
  const said = await push('用套件', {}, more)
  npm.state.down = false
  expect(said).toContain('publish_app')
  s.advance(61_000)
  expect(await went()).toMatchObject({ live: true })
})

/** docs/decisions/71: the project as it was before a newer version went live, to go back to in one press. */
describe('the restore point before an app goes live', () => {
  test('is made for a push, for publish_app and for the owner, with what was there the moment before', async (made) => {
    const { trial, bot, push, server, went, choose, published, titlesAt, note, offer } = made
    await push('第一版', {}, server('一'))
    expect((await published()).map((p) => p.name)).toEqual(['「地圖」第 2 版上線前'])

    // Written while the second version's server is tried out, the one long wait before it goes live.
    trial.tries = 0
    trial.meanwhile = async () => {
      await note('試跑時寫的')
    }
    await push('第二版', {}, server('二'))
    const [second] = await published()
    expect(second?.name).toBe('「地圖」第 3 版上線前')
    expect(await titlesAt(second?.id ?? '')).toContain('試跑時寫的')
    expect(await offer()).toBeNull()

    // Back to the first by publish_app, and to the newest again.
    await went(bot, { number: 2 })
    expect((await published())[0]?.name).toBe('「地圖」第 2 版上線前')
    await went()
    expect((await published())[0]?.name).toBe('「地圖」第 3 版上線前')

    // By the owner: going back and going on each make one, taking it down makes none.
    await note('一')
    await choose(2)
    await note('二')
    await choose(3)
    const before = (await published()).length
    await note('三')
    await choose(null)
    expect((await published()).length).toBe(before)
  })

  test('is the newest point when nothing was written since it, and a refused write leaves that one', async (made) => {
    const { s, ann, project, page, app, act, push, versionOf, points, note, offer } = made
    await act('apps.set_auto_publish', { on: false })
    await push('第一版')
    await s.world.ok(ann.session, 'timemachine.create_restore_point', { projectId: project, name: '手動' })
    const [manual] = await points()
    const { basis } = await app()
    const buildId = (await versionOf(2))?.buildId ?? ''
    const refused = await s.world.invoke(ann.session, 'apps.publish', {
      ...{ projectId: project, nodeId: page, basis: 0, buildId },
    })
    expect(refused.ok).toBe(false)
    expect((await points()).map((p) => p.id)).toEqual([manual?.id ?? ''])
    await s.world.ok(ann.session, 'apps.publish', { projectId: project, nodeId: page, basis, buildId })
    expect((await points()).map((p) => [p.id, p.name])).toEqual([[manual?.id ?? '', '手動']])
    await note('上線後寫的')
    expect(await offer()).toMatchObject({ point: manual?.id, number: 2, before: null, total: 1 })

    // A write that was refused takes away the point made for it.
    await push('第二版')
    const count = (await points()).length
    const second = (await versionOf(3))?.buildId ?? ''
    const late = await s.world.invoke(ann.session, 'apps.publish', {
      ...{ projectId: project, nodeId: page, basis: 0, buildId: second },
    })
    expect(late.ok).toBe(false)
    expect((await points()).length).toBe(count)
  })

  test('that cannot be made keeps a newer version off with nothing left behind, and never an older one', async (made) => {
    const { s, ann, bot, project, page, app, act, push, went, versionOf, choose, points, note, breakPoints, mend } =
      made
    await push('第一版')
    await push('第二版')
    await went(bot, { number: 2 })
    await act('apps.dismiss_notice', { nodeId: page, number: 2 })
    await act('apps.set_auto_publish', { on: false })
    await push('第三版', { sites: ['tiles.example.com'] })
    await act('apps.set_auto_publish', { on: true })
    await note('讓時鐘往前')
    const before = await points()
    // The server log is where the reason goes.
    const asExpected = expectErrors()
    breakPoints()

    expect(await push('第四版', { sites: ['tiles.example.com'] })).toContain(held.no_point)
    expect(await went()).toMatchObject({ live: false, why: held.no_point, url: expect.stringContaining('?ask=') })
    const now = await app()
    expect([now.live?.number, now.notice, now.reach.open]).toEqual([2, null, []])
    expect(now.versions.find((v) => v.number === 5)).toMatchObject({ published: false })
    const by = await publish(s.world, ann, project, page, now.versions[0]?.buildId ?? '')
    expect(by).toMatchObject({ ok: false, error: { message: text.apps.issues.noPoint } })
    expect(await points()).toEqual(before)

    mend()
    expect(await went()).toMatchObject({ live: true, number: 5 })
    await note('又寫了')
    breakPoints()
    expect(await went(bot, { number: 2 })).toMatchObject({ live: true, number: 2, note: text.apps.noPointBack })
    await choose(null)
    await note('再寫')
    mend()
    await choose(5)
    await note('最後')
    breakPoints()
    const back = await publish(s.world, ann, project, page, (await versionOf(2))?.buildId ?? '')
    expect(back).toMatchObject({ ok: true, value: { noPoint: true, live: { number: 2 } } })
    mend()
    expect(String(printedOf(project).at(-1)?.[1])).toContain('chunk')
    asExpected()
  })

  test('takes the data and the version back, and the newer one does not come back by itself', async (made) => {
    const { s, ann, di, bot, project, page, folder, anns, app, live, push, titlesAt, note, offer, rewind } = made
    const list = await createNode(s.world, ann.session, project, 'database', '行程')
    await push('第一版', { write: [list] })
    await push('第二版', { write: [list] })
    expect(await offer()).toBeNull()

    // What the app writes, through someone who has it open; a person; an agent.
    const scope = scopeOf(
      project,
      { id: page, title: '地圖' },
      { read: [], write: [list], files: false, sites: [] },
      false,
    )
    const inApp = mintSession(di.session.actor, { kind: 'app', appId: page }, scope)
    const write = async (session = ann.session) => {
      const { basis } = await app()
      await s.world.ok(session, 'database.write_rows', {
        ...{ projectId: project, nodeId: list, basis, rows: [{ cells: {} }], reason: '寫' },
      })
    }
    await write(inApp)
    await write(inApp)
    await write(di.session)
    await write(s.world.agentSession(bot))
    await note('我寫的')
    // Another app's going live is nobody's data.
    const other = await createNode(s.world, ann.session, project, 'app', '別的')
    await overview(s.world, ann.session, project, other)

    const found = await offer()
    expect(found).toMatchObject({ number: 3, before: 2, more: false, name: '「地圖」第 3 版上線前' })
    const writers = found?.writers.map((w) => [w.app, w.app ? null : 'name' in w.actor && w.actor.name, w.count])
    expect(writers?.[0]).toEqual([true, null, 2])
    expect(writers).toContainEqual([false, '迪迪', 1])
    expect(writers).toContainEqual([false, '夥伴甲', 1])
    expect(found?.total).toBe(writers?.reduce((sum, w) => sum + (w[2] as number), 0))

    const undo = await rewind(found?.point ?? '')
    const after = await app()
    expect([after.live?.number, after.rewind]).toEqual([2, null])
    expect(await titlesAt(undo.before)).toContain('我寫的')
    expect(
      (await s.world.ok<{ tree: { title: string }[] }>(ann.session, 'projects.get', { projectId: project })).tree.map(
        (n) => n.title,
      ),
    ).not.toContain('我寫的')
    // main still has the second version's code, and a look does not put it live.
    await anns.catchUp()
    expect(await Bun.file(`${anns.dir}/${folder}/src/main.tsx`).text()).toContain('第二版')
    expect(await live()).toBe(2)

    // Changing their mind: the second is live again with its data, and it was chosen, so not offered again.
    await rewind(undo.before)
    const again = await app()
    expect([again.live?.number, again.rewind]).toEqual([3, null])
    expect(await push('第三版', { write: [list] })).toContain('上線了')
    await note('之後')
    expect(await offer()).toMatchObject({ number: 4, before: 3, total: 1 })
  })

  test('stays on offer after going back a version, until a newer one goes live', async (made) => {
    const { s, ann, project, push, choose, note, offer } = made
    await push('第一版')
    await note('第一版寫的')
    await push('第二版')
    await note('第二版寫的')
    const found = await offer()
    await choose(2)
    expect(await offer()).toMatchObject({ point: found?.point, number: 3, before: 2, total: 1 })
    await push('第三版')
    expect(await offer()).toBeNull()
    await note('第三版寫的')
    expect(await offer()).toMatchObject({ number: 4, before: 2 })
    await s.world.ok(ann.session, 'timemachine.delete_restore_point', {
      projectId: project,
      pointId: (await offer())?.point ?? '',
    })
    expect(await offer()).toBeNull()
  })

  test('is offered to the owner alone, and its name tells nobody a title that is kept from them', async (made) => {
    const { s, ann, di, bot, project, page, push, points, published, note, offer } = made
    await push('第一版')
    await note('寫了')
    expect(await offer()).not.toBeNull()
    const viewer = s.world.user('看看')
    s.world.grant(viewer, project, 'view', ann)
    for (const who of [di.session, viewer.session, s.world.agentSession(bot)]) {
      expect((await overview(s.world, who, project, page)).rewind).toBeNull()
    }
    // The history does not say which point it was.
    const listed = await s.world.ok(s.world.agentSession(bot), 'history.list_changes', { projectId: project })
    const read = await s.world.ok(ann.session, 'history.read_changes', { projectId: project })
    expect(JSON.stringify([listed, read])).toContain('app_published')
    expect(JSON.stringify([listed, read])).not.toContain('"point"')

    s.world.hide(ann, project, page)
    const theirs = await points(s.world.agentSession(bot))
    expect(theirs.map((p) => [p.cause, p.name])).toContainEqual(['before_publish', null])
    expect(JSON.stringify(theirs)).not.toContain('地圖')
    expect(JSON.stringify(theirs)).not.toContain(page)
    expect((await published())[0]?.name).toBe('「地圖」第 2 版上線前')
  })

  test('counts no further than a thousand', async ({ ann, push, offer, store }) => {
    await push('第一版')
    const { rev } = store().log.get<{ rev: number }>('SELECT max(rev) AS rev FROM changes') ?? { rev: 0 }
    for (let i = 1; i <= 1001; i++) {
      store().log.run(
        `INSERT INTO changes (id, kind, rev, at, actor, actor_key, via, action, reason_is_claim, group_id)
         VALUES (?, 'content', ?, '', ?, 'user:x', '{"kind":"web"}', 'x', 0, 'g')`,
        [`chg_${i}`, rev + i, JSON.stringify({ kind: 'human', userId: ann.id, name: '安安' })],
      )
    }
    expect(await offer()).toMatchObject({ total: 1000, more: true })
  })

  test('is kept for 30 days from when the version went live, beside the one kept for each day', async (made) => {
    const { s, ann, project, push, points, note, offer } = made
    await push('第一版')
    await note('寫了')
    const mine = (await offer())?.point ?? ''
    // A newer point of the same day, which is the one the day would keep anyway.
    await s.world.ok(ann.session, 'timemachine.create_restore_point', { projectId: project })
    await note('又寫了')
    s.world.aina.pointSchedule.tick()
    const day = 24 * 60 * 60 * 1000
    const has = async () => (await points()).some((p) => p.id === mine)
    for (const [days, kept] of [
      [3, true],
      [29, true],
      [31, false],
    ] as const) {
      s.advance(days * day - (days === 3 ? 0 : days === 29 ? 3 * day : 29 * day))
      await note(`第 ${days} 天`)
      s.world.aina.pointSchedule.tick()
      expect(await has()).toBe(kept)
    }
    expect(await offer()).toBeNull()
  })

  test('stays when the version is live although its record could not be written down yet', async (made) => {
    const { s, ann, project, page, app, act, push, publishApp, versionOf, titlesAt, note, offer, pushHeld, failing } =
      made
    await act('apps.set_auto_publish', { on: false })
    await push('第一版')
    await act('apps.set_auto_publish', { on: true })
    const asExpected = expectErrors()
    // Live in data.db by then: only moving the record over to log.db fails.
    const record = "json_extract(NEW.detail, '$.change') = 'app_published'"
    const ways: [number, () => Promise<unknown>][] = [
      [2, async () => publish(s.world, ann, project, page, (await versionOf(2))?.buildId ?? '')],
      [3, () => publishApp()],
      [4, () => push('第三版').catch(() => {})],
    ]
    for (const [number, go] of ways) {
      if (number === 3) await pushHeld('第二版')
      await note(`第 ${number} 版之前`)
      const over = failing('log', 'INSERT ON changes', record)
      await go()
      const now = await app()
      expect([number, now.live?.number, now.rewind]).toEqual([number, number, null])
      over()
      await note(`第 ${number} 版之後`)
      const found = await offer()
      expect(found).toMatchObject({ number, total: 1 })
      expect(await titlesAt(found?.point ?? '')).toContain(`第 ${number} 版之前`)
      expect(await titlesAt(found?.point ?? '')).not.toContain(`第 ${number} 版之後`)
    }
    asExpected()
  })

  describe('after the app was taken down', () => {
    test('an older version is a way back: what the bad one wrote can still go, and nothing holds it up', async (made) => {
      const { s, ann, project, page, versionOf, choose, note, offer, breakPoints, mend, twoVersions } = made
      await twoVersions()
      const bad = await offer()
      expect(bad).toMatchObject({ number: 3, before: 2, total: 1 })
      await choose(null)
      expect(await offer()).toMatchObject({ point: bad?.point, number: 3, before: 2 })
      const asExpected = expectErrors()
      breakPoints()
      const back = await publish(s.world, ann, project, page, (await versionOf(2))?.buildId ?? '')
      expect(back).toMatchObject({ ok: true, value: { noPoint: true, live: { number: 2 } } })
      mend()
      asExpected()
      await note('換回之後寫的')
      expect(await offer()).toMatchObject({ point: bad?.point, number: 3, before: 2, total: 2 })

      // It is held on to for as long as it is offered, with a newer point on the same day.
      await s.world.ok(ann.session, 'timemachine.create_restore_point', { projectId: project })
      s.advance(3 * 24 * 60 * 60 * 1000)
      s.world.aina.pointSchedule.tick()
      expect(await offer()).toMatchObject({ point: bad?.point })
    })

    test('the same version again is no newer one', async ({ choose, note, offer, twoVersions }) => {
      await twoVersions()
      const bad = await offer()
      await choose(null)
      await choose(3)
      await note('又寫壞的')
      expect(await offer()).toMatchObject({ point: bad?.point, number: 3, before: 2, total: 2 })
    })

    test('a newer one is, and does not go live without a restore point', async (made) => {
      const { s, ann, project, page, act, push, versionOf, choose, note, offer, breakPoints, mend, twoVersions } = made
      await twoVersions()
      await act('apps.set_auto_publish', { on: false })
      await push('第三版')
      await choose(null)
      const asExpected = expectErrors()
      breakPoints()
      const newest = (await versionOf(4))?.buildId ?? ''
      expect((await publish(s.world, ann, project, page, newest)).ok).toBe(false)
      mend()
      asExpected()
      await choose(4)
      expect(await offer()).toBeNull()
      await note('第三版寫的')
      expect(await offer()).toMatchObject({ number: 4, before: null, total: 1 })
      // And one that is older than the one before it went down is a way back from that.
      await choose(null)
      await choose(3)
      expect(await offer()).toMatchObject({ number: 4, before: null })
    })

    test('and once the project was rewound, the first version to go live is a new one again', async (made) => {
      const { live, choose, points, note, offer, rewind, twoVersions } = made
      await twoVersions()
      const first = (await points()).findLast((p) => p.name === '「地圖」第 2 版上線前')
      await choose(null)
      await rewind(first?.id ?? '')
      expect(await live()).toBeNull()
      await choose(2)
      expect(await offer()).toBeNull()
      await note('重新上線之後寫的')
      expect(await offer()).toMatchObject({ number: 2, before: null, total: 1 })
    })
  })

  beforeRelease('names the other apps it gives another version, and what each goes back to', async (made) => {
    const { s, ann, project, app, live, push, pushFiles, note, offer, rewind } = made
    const create = async (title: string) => {
      const id = await createNode(s.world, ann.session, project, 'app', title)
      return { id, folder: (await overview(s.world, ann.session, project, id)).folder }
    }
    const [ledger, camera, gone] = [await create('記帳'), await create('相機'), await create('舊的')]
    const code = (of: { folder: string }, says: string) => ({
      [`${of.folder}/src/main.tsx`]: `document.body.textContent = '${says}'`,
    })
    const others = async () => (await offer())?.others.map(({ title, to }) => ({ title, to }))
    await push('第一版', {}, { ...code(ledger, '一'), ...code(gone, '一') })
    await push('第二版')
    await pushFiles(code(ledger, '二'))
    // Nothing was written, so going back a version is all there is to take back.
    expect(await offer()).toBeNull()
    await note('寫了')
    expect(await others()).toEqual([{ title: '記帳', to: 2 }])

    // The first to go live, one that went away and came back as it was, and one that is deleted.
    await pushFiles({ ...code(camera, '一'), ...code(gone, '二') })
    await pushFiles(code(ledger, '三'))
    await s.world.ok(ann.session, 'tree.delete_node', {
      projectId: project,
      nodeId: gone.id,
      basis: (await app()).basis,
    })
    expect(await others()).toEqual([
      { title: '記帳', to: 2 },
      { title: '相機', to: null },
    ])
    const of = (id: NodeId) => overview(s.world, ann.session, project, id)
    const second = (await of(ledger.id)).versions.find((v) => v.number === 2)
    await publish(s.world, ann, project, ledger.id, null)
    expect(await others()).toContainEqual({ title: '記帳', to: 2 })
    await publish(s.world, ann, project, ledger.id, second?.buildId ?? '')
    expect(await others()).toEqual([{ title: '相機', to: null }])

    await rewind((await offer())?.point ?? '')
    expect([await live(), (await of(ledger.id)).live?.number, (await of(camera.id)).live]).toEqual([2, 2, null])
  })

  test('of two apps in one push says of each what the other goes back to', async (made) => {
    const { s, ann, project, push, note, offer } = made
    const other = await createNode(s.world, ann.session, project, 'app', '記帳')
    const { folder: theirs } = await overview(s.world, ann.session, project, other)
    const both = (says: string) =>
      push(says, {}, { [`${theirs}/src/main.tsx`]: `document.body.textContent = '${says}'` })
    await both('一')
    await both('二')
    await note('寫了')
    const [mine, its] = [await offer(), (await overview(s.world, ann.session, project, other)).rewind]
    // One went live before the other, and its restore point is from before both.
    expect([mine?.others, its?.others]).toEqual([[{ nodeId: other, title: '記帳', to: 2 }], []])
  })

  test('says how much data the changes were, where they were more than one thing each', async (made) => {
    const { s, ann, project, app, act, push, offer } = made
    await push('第一版')
    const write = async (kind: string, title: string, action: string, input: object) => {
      const id = await createNode(s.world, ann.session, project, kind, title)
      await act(action, { nodeId: id, basis: (await app()).basis, ...input })
      return id
    }
    const amounts = async () => {
      const found = await offer()
      return [found?.total, found?.amount, found?.writers[0]?.amount]
    }
    const table = await write('database', '行程', 'database.write_rows', { rows: [{ cells: {} }] })
    // A new table brings columns and a view, which are nothing anybody wrote.
    expect(await amounts()).toEqual([2, null, null])
    const rows = Array.from({ length: 200 }, () => ({ cells: {} }))
    await act('database.write_rows', { nodeId: table, basis: (await app()).basis, rows })
    const two = { count: 201, more: false, unit: 'rows' } as const
    expect(await amounts()).toEqual([3, two, two])

    // Cells and paragraphs are not what people call rows of data.
    await write('sheet', '預算', 'sheet.edit_range', {
      range: 'A1:B3',
      values: [
        [1, 2],
        [3, 4],
        [5, 6],
      ],
    })
    await write('doc', '筆記', 'doc.insert_blocks', { afterBlockId: null, markdown: '一\n\n二\n\n三' })
    putFiles(s.world, ann, project, (i) => ({ name: `${i}.txt` }), 5)
    const all = { count: 201 + 6 + 3 + 5, more: false, unit: 'places' } as const
    expect(await amounts()).toEqual([8, all, all])
  })

  test('counts no more than ten thousand of what one change wrote', async ({ push, note, offer, store }) => {
    await push('第一版')
    await note('寫了')
    store().log.run(
      `INSERT INTO change_rows (change_id, seq, tbl, row_key, node_id, rev, before, after)
       WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 10100)
       SELECT (SELECT id FROM changes ORDER BY rev DESC LIMIT 1), i, '_aina_db_rows', '["x",' || i || ']', 'x', 1, NULL, '{}' FROM n`,
    )
    expect(await offer()).toMatchObject({ total: 1, amount: { count: 10_000, more: true, unit: 'rows' } })
  })

  test('counts what is not moved over to the history yet', async ({ s, ann, project, push, note, offer, failing }) => {
    await push('第一版')
    await note('一')
    const asExpected = expectErrors()
    const over = failing('log', 'INSERT ON changes')
    const late = await s.world.invoke(ann.session, 'tree.create_node', {
      ...{ projectId: project, parentId: null, kind: 'doc', title: '二', basis: 0 },
    })
    expect(late.ok).toBe(false)
    over()
    asExpected()
    expect(await offer()).toMatchObject({ total: 2 })
  })

  test('goes again when an agent’s version could not be written, as nothing changed', async (made) => {
    const { live, push, publishApp, points, note, pushHeld, failing } = made
    await push('第一版')
    await note('讓時鐘往前')
    const asExpected = expectErrors()
    await pushHeld('第二版')
    const before = await points()
    const over = failing('db', 'UPDATE ON _aina_apps')
    expect((await publishApp()).ok).toBe(false)
    over()
    asExpected()
    expect(await live()).toBe(2)
    expect(await points()).toEqual(before)
  })

  test('leaves no pages behind when the list cannot take it, and says why there is none', async (made) => {
    const { project, act, push, went, points, note, failing, stored } = made
    await push('第一版')
    await note('讓時鐘往前')
    const before = await points()
    const asExpected = expectErrors()
    const refused = async (says: string) => {
      const over = failing('log', 'INSERT ON restore_points')
      expect(await push(says)).toContain(held.no_point)
      over()
      expect(String(printedOf(project).at(-1)?.[1])).toContain('disk full')
    }
    await refused('第二版')
    expect(stored()).toEqual(before.map((p) => p.id))

    // Not even that can be tidied up: what is said is the same, and the next one that goes takes it along.
    const stuck = failing('points', 'DELETE ON point')
    await refused('第三版')
    stuck()
    asExpected()
    expect(await points()).toEqual(before)
    expect(await went()).toMatchObject({ live: true, number: 4 })
    await act('timemachine.delete_restore_point', { pointId: before.at(-1)?.id })
    expect(stored()).toEqual((await points()).map((p) => p.id))
  })

  test('is not made for a dry run', async ({ page, app, act, push, versionOf, store }) => {
    await act('apps.set_auto_publish', { on: false })
    await push('第一版')
    const buildId = (await versionOf(2))?.buildId ?? ''
    const { basis } = await app()
    // Written down as it happens: one that was made and dropped again is not in the list afterwards.
    store().points.exec('CREATE TABLE made (id TEXT)')
    store().points.exec('CREATE TRIGGER seen AFTER INSERT ON point BEGIN INSERT INTO made VALUES (NEW.id); END')
    const made = () => store().points.all('SELECT id FROM made').length
    await act('apps.publish', { nodeId: page, basis, buildId, dry_run: true })
    expect(made()).toBe(0)
    await act('apps.publish', { nodeId: page, basis, buildId })
    expect(made()).toBe(1)
  })
})

describe('a person who is away is told (docs/decisions/72)', () => {
  test('that an app went live, to the project’s owner alone, once it is', async (made) => {
    const { ann, di, project, page, push, phone } = made
    const [anns_, dis_] = [await phone(ann), await phone(di)]
    await push('第一版')
    expect(await anns_()).toEqual([
      { title: 'Aina', body: text.push.appLive, url: `/p/${project}/n/${page}`, tag: `app_live:node:${page}` },
    ])
    expect(await dis_()).toEqual([])
  })

  test('once an hour of versions they have not seen, and of the next one after they saw one', async (made) => {
    const { s, ann, page, live, act, push, phone } = made
    const got = await phone(ann)
    await push('第一版')
    expect(await got()).toHaveLength(1)
    s.advance(50 * 60_000)
    await push('第二版')
    expect(await got()).toHaveLength(1)
    // An hour after the one that was heard, not after the last.
    s.advance(11 * 60_000)
    await push('第三版')
    expect(await got()).toHaveLength(2)
    await act('apps.dismiss_notice', { nodeId: page, number: await live() })
    await push('第四版')
    expect(await got()).toHaveLength(3)
  })

  test('that a version waits for them to press, when a member’s agent asks', async (made) => {
    const { s, ann, dis, project, page, push, went, phone } = made
    await push('第一版')
    const theirs = await checkout(s, project, s.world.agentToken(dis))
    const got = await phone(ann)
    await push('別人的', {}, {}, theirs)
    const done = await went(dis)
    expect(done.live).toBe(false)
    expect(await got()).toEqual([
      {
        title: 'Aina',
        body: text.push.approval,
        url: `/p/${project}/n/${page}?ask=${done.number}`,
        tag: `approval:node:${page}`,
      },
    ])
  })

  test('of nothing that was settled before it could be said, or is someone else’s to settle by then', async (made) => {
    const { s, ann, di, dis, project, page, app, live, act, push, went, choose, device, phone } = made
    const got = await phone(ann)
    const desk = device(ann)
    const looks = (screen: object | null) => s.world.ok(desk, 'account.push_seen', { screen })
    /** What happens while they look at the page, and whether they are told of it once they left. */
    const after = async (happens: () => Promise<unknown>, settle?: () => Promise<unknown>) => {
      const before = (await got()).length
      // Past the time in which the one before would be the reason that this one is not heard.
      s.advance(61 * 60_000)
      await looks({ node: page })
      await happens()
      await settle?.()
      await looks(null)
      return (await got()).length - before
    }
    const seen = async () => act('apps.dismiss_notice', { nodeId: page, number: await live() })
    expect(await after(() => push('第一版'))).toBe(1)
    await seen()
    expect(await after(() => push('第二版'), seen)).toBe(0)

    const theirs = await checkout(s, project, s.world.agentToken(dis))
    let version = 0
    const asks = async () => {
      await push(`別人的 ${++version}`, {}, {}, theirs)
      expect((await went(dis)).live).toBe(false)
    }
    const latest = async () => (await app()).latest?.number ?? null
    expect(await after(asks)).toBe(1)
    const ignored = async () => {
      const { latest: asked } = await app()
      return act('apps.ignore_request', { nodeId: page, buildId: asked?.buildId })
    }
    expect(await after(asks, ignored)).toBe(0)
    expect(await after(asks, async () => choose(await latest()))).toBe(0)
    const handOver = () => act('members.transfer', { userId: di.id })
    expect(await after(asks, handOver)).toBe(0)
  })

  test('of no version that went live in a project that is someone else’s by then', async (made) => {
    const { s, ann, di, page, act, push, device, phone } = made
    const got = await phone(ann)
    const desk = device(ann)
    await s.world.ok(desk, 'account.push_seen', { screen: { node: page } })
    await push('第一版')
    await act('members.transfer', { userId: di.id })
    await s.world.ok(desk, 'account.push_seen', { screen: null })
    expect(await got()).toEqual([])
  })
})
