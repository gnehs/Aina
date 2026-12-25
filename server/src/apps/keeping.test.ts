/** Which old versions of an app stay, and that nothing ever points at one that went (docs/decisions/73). */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeMetaFor } from '../actions/services'
import type { BackendRunner } from '../backend/contract'
import { commit } from '../changes/committer'
import { appsTable } from '../core/apps'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import { storeOf } from '../gate/gate'
import {
  addVersion,
  createNode,
  dropPointsBefore,
  publish,
  type ServedWorld,
  serveWorld,
  visitor,
} from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'
import { builds } from './builds'
import { buildLimits } from './limits'
import { originalPlaces, serverPlaces } from './service'

setDefaultTimeout(60_000)
const newest = buildLimits.keepPublished

/** What happens while a version's server is tried out, the one long wait before it goes live. Once. */
let meanwhile: (() => void) | null = null
const backend: BackendRunner = {
  ...createInProcessRunner().runner,
  tryOut() {
    const now = meanwhile
    meanwhile = null
    now?.()
    return Promise.resolve({ ok: true })
  },
}

let s: ServedWorld
let ann: TestUser
let bot: TestAgent
beforeAll(() => {
  s = serveWorld({ backendRunner: backend })
  ann = s.world.user('安安')
  bot = s.world.agent(ann, '夥伴甲')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

let project: ProjectId
let page: NodeId
let count = 0
beforeEach(async () => {
  project = await s.world.createProject(ann, `專案 ${++count}`)
  page = await createNode(s.world, ann.session, project, 'app', '地圖')
})
afterEach(() => {
  meanwhile = null
})

const store = () => {
  const h = s.world.aina.gate.open(ann.session, project, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  return storeOf(h.value)
}
let made = 0
const built = (node = page, server = false) => addVersion(store(), node, `${node} ${++made}`, server)
/** Puts it live, long enough ago that only what a test makes itself still keeps old versions. */
async function live(id: BuildId, node = page) {
  const done = await publish(s.world, ann, project, node, id)
  if (!done.ok) throw new Error(JSON.stringify(done.error))
  await dropPointsBefore(s.world, ann, project)
}
/** Builds and publishes until there are versions up to this number. */
async function upTo(last: number) {
  for (;;) {
    const next = built()
    await live(next.id)
    if (next.number >= last) return
  }
}
const numbers = (node = page) => builds.ready(store(), node).map((b) => b.number)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => to - i)
const folders = () => readdirSync(store().paths.appBuilds).sort()
const rows = () =>
  store()
    .log.all<{ id: string }>('SELECT id FROM app_builds ORDER BY id')
    .map((r) => r.id)
const liveNow = () =>
  builds.find(
    store(),
    store().db.get<{ live: string | null }>('SELECT live FROM _aina_apps WHERE node_id = ?', [page])?.live ?? '',
  )?.number ?? null
const point = async () =>
  (await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId: project })).id
const ok = (action: string, input: object) => s.world.ok(ann.session, action, { projectId: project, ...input })
const tidy = async () => (await s.world.aina.tidyApps()).filter((f) => f.id === project)
/** What the app's page says it is, in a browser. */
async function opens() {
  const { label } = s.world.aina.aina.apps.claimHost(project, page, [`app-${count}`])
  const app = await visitor(s, s.world.login(ann.id)).open(`/app/${label}/`)
  const script = await app.file(app.script())
  return { page: app.status, script: script.status, says: await script.text() }
}
/** As every point was before it was written down which versions it has live. */
const forgotten = (id: string, as: string | null = null) =>
  store().log.run('UPDATE restore_points SET live_builds = ? WHERE id = ?', [as, id])

test('the newest twenty that were live stay beside what is live and what was right before; older ones go with their files', async () => {
  const other = await createNode(s.world, ann.session, project, 'app', '別的')
  const alone = built(other)
  await live(alone.id, other)
  await upTo(newest + 2)
  expect(numbers()).toEqual(range(1, newest + 2))
  await upTo(newest + 3)
  expect(numbers()).toEqual(range(2, newest + 3))
  expect(folders()).toEqual(rows())
  expect(numbers(other)).toEqual([alone.number])
})

test('versions nobody published are still counted by themselves', async () => {
  await upTo(3)
  for (let i = 0; i <= buildLimits.keep; i++) built()
  expect(numbers()).toEqual([...range(5, 4 + buildLimits.keep), 3, 2, 1])
})

test('what is live stays however old, also of an app in the trash and in an archived project', async () => {
  const first = built()
  await live(first.id)
  for (let n = 2; n <= newest + 5; n++) {
    await live(built().id)
    await live(first.id)
  }
  expect(numbers()).toEqual([...range(5, newest + 5), 1])
  expect(await opens()).toMatchObject({ page: 200, script: 200 })

  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await ok('tree.delete_node', { basis, nodeId: page })
  for (let i = 0; i <= buildLimits.keep; i++) built()
  await ok('projects.retire', {})
  await tidy()
  expect(numbers()).toContain(1)
  await ok('projects.activate', {})
  const again = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await ok('tree.restore_node', { basis: again.basis, nodeId: page })
  expect(liveNow()).toBe(1)
  expect(await opens()).toMatchObject({ page: 200, script: 200 })
})

test('what a restore point has live stays until the point is deleted, and then goes at once', async () => {
  await upTo(2)
  const kept = await point()
  await upTo(newest + 10)
  expect(numbers()).toEqual([...range(9, newest + 10), 2])
  await ok('timemachine.delete_restore_point', { pointId: kept })
  expect(numbers()).toEqual(range(9, newest + 10))
  expect(folders()).toEqual(rows())
})

test('going back to a very old restore point finds its version there, and so does going forward again', async () => {
  await upTo(1)
  const says = (await opens()).says
  const old = await point()
  await upTo(newest + 10)
  const last = (await opens()).says
  const { before } = await s.world.ok<{ before: string }>(ann.session, 'timemachine.rewind', {
    projectId: project,
    pointId: old,
  })
  await tidy()
  expect(liveNow()).toBe(1)
  expect(await opens()).toEqual({ page: 200, script: 200, says })
  await ok('timemachine.rewind', { pointId: before })
  await tidy()
  expect(await opens()).toEqual({ page: 200, script: 200, says: last })
})

test.each([
  ['is not written down', null],
  ['cannot be read', '{'],
])('while of one restore point it %s which versions it has live, nothing goes at all', async (_, written) => {
  await upTo(2)
  const unknown = await point()
  forgotten(unknown, written)
  await upTo(newest + 10)
  for (let i = 0; i < 2 * buildLimits.keep; i++) built()
  expect(numbers()).toEqual(range(1, newest + 10 + 2 * buildLimits.keep))

  expect(await tidy()).toEqual([])
  const top = newest + 10 + 2 * buildLimits.keep
  expect(numbers()).toEqual([...range(top - buildLimits.keep + 1, top), ...range(9, newest + 10), 2])
  expect(folders()).toEqual(rows())
})

test('a restore point that could not be read this time keeps everything until it can be', async () => {
  await upTo(1)
  forgotten(await point())
  await upTo(newest + 5)
  const { incoming } = store().paths
  renameSync(incoming, `${incoming}-away`)
  try {
    expect(await tidy()).toHaveLength(1)
    expect(numbers()).toEqual(range(1, newest + 5))
  } finally {
    renameSync(`${incoming}-away`, incoming)
  }
  expect(await tidy()).toEqual([])
  expect(numbers()).toEqual([...range(4, newest + 5), 1])
})

test('a damaged restore point, which cannot be gone back to, does not keep old versions forever', async () => {
  await upTo(1)
  const damaged = await point()
  forgotten(damaged)
  await upTo(newest + 5)
  store().points.run('UPDATE point SET manifest = ? WHERE id = ?', [new Uint8Array([1, 2, 3]), damaged])
  expect(await tidy()).toEqual([])
  expect(numbers()).toEqual(range(4, newest + 5))
  const back = await s.world.invoke(ann.session, 'timemachine.rewind', { projectId: project, pointId: damaged })
  expect(back).toMatchObject({ ok: false, error: { message: text.rules.restorePointDamaged } })
  expect(await opens()).toMatchObject({ page: 200, script: 200 })
})

test('undoing a change does not bring back a version that is gone, whichever way it is asked for', async () => {
  await upTo(newest + 5)
  expect(numbers()).not.toContain(2)
  const { changes } = await s.world.ok<{ changes: { id: string; groupId: string; action: string }[] }>(
    ann.session,
    'history.read_changes',
    { projectId: project, limit: 500 },
  )
  const published = changes.filter((c) => c.action === 'apps.publish')
  // The one that replaced version 2.
  const third = published.at(-3)
  const row = { table: '_aina_apps', key: [page] }
  const undo = (input: object) => s.world.invoke(ann.session, 'history.undo', { projectId: project, ...input })
  expect(await undo({ changeId: third?.id })).toMatchObject({ ok: false, error: { code: 'undo_conflict' } })
  const insisted = { changeId: third?.id, resolutions: [{ ...row, choice: 'revert' }] }
  const no = { ok: false, error: { message: text.apps.rules.liveNotUndoable } }
  expect(await undo(insisted)).toMatchObject(no)
  expect(liveNow()).toBe(newest + 5)

  // Everything done in a row, which includes making the app: it goes, and taking that back does not bring it.
  const all = await undo({ groupId: third?.groupId, resolutions: [{ ...row, choice: 'revert' }] })
  expect(all.ok).toBe(true)
  expect(liveNow()).toBeNull()
  const [last] = (
    await s.world.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId: project })
  ).changes
  expect(await undo({ changeId: last?.id })).toMatchObject({ ok: false, error: { code: 'undo_conflict' } })
  expect(await undo({ changeId: last?.id, resolutions: [{ ...row, choice: 'revert' }] })).toMatchObject(no)
  expect(liveNow()).toBeNull()
})

test('a version that is gone can be put live by nobody, who are told so, and its preview is not there', async () => {
  const first = built()
  await live(first.id)
  await upTo(newest + 5)
  expect(await publish(s.world, ann, project, page, first.id)).toMatchObject({
    ok: false,
    error: { issues: [{ path: 'buildId', message: text.apps.issues.noBuild }] },
  })
  const asked = { projectId: project, nodeId: page, note: '換回去', number: 1, reason: '換回去' }
  expect(await s.world.invoke(s.world.agentSession(bot), 'apps.go_live', asked)).toMatchObject({
    ok: false,
    error: { issues: [{ path: 'number', message: text.apps.issues.noBuild }] },
  })
  expect(liveNow()).toBe(newest + 5)
  const { label } = s.world.aina.aina.apps.claimHost(project, page, [`app-${count}`])
  const person = visitor(s, s.world.login(ann.id))
  expect((await person.open(`/app/${label}/preview/1/`)).status).toBe(404)
  expect((await person.open(`/app/${label}/preview/${newest + 5}/`)).status).toBe(200)
})

test('a version that goes while its server is tried out does not go live', async () => {
  const old = built(page, true)
  await live(old.id)
  await upTo(newest + 2)
  expect(numbers()).toContain(1)
  const more = () => {
    for (let i = 0; i < 3; i++) builds.keep(store(), built().id, new Date().toISOString())
    built()
  }
  meanwhile = more
  expect(await publish(s.world, ann, project, page, old.id)).toMatchObject({
    ok: false,
    error: { issues: [{ message: text.apps.issues.noBuild }] },
  })
  expect(numbers()).not.toContain(1)
  expect(liveNow()).toBe(newest + 2)
})

test('an agent’s version that goes while its server is tried out does not go live either', async () => {
  const agent = s.world.agentSession(bot)
  /** As a push of its own puts one live. */
  const itPuts = (build: { id: BuildId; number: number }) => {
    const h = s.world.aina.gate.open(agent, project, { mode: 'write', role: 'develop' })
    if (!h.ok) throw new Error(h.error.code)
    const before = liveNow()
    builds.keep(store(), build.id, new Date().toISOString())
    commit(h.value, writeMetaFor(s.world.aina.aina, agent, 'apps.publish', {}), 'unchecked', (tx) => {
      const app = tx.get(appsTable, { node_id: page })
      if (app) tx.put(appsTable, { ...app, live: build.id })
      tx.detail({ change: 'app_published', number: build.number, before })
    })
  }
  const back = () =>
    s.world.invoke(agent, 'apps.go_live', { projectId: project, nodeId: page, note: '換回', number: 1, reason: '換回' })
  const old = built(page, true)
  await live(old.id)
  itPuts(built())
  const third = built()
  itPuts(third)
  // As a stop right after it went live leaves it. What takes its place writes down first that it was.
  store().log.run('UPDATE app_builds SET kept_at = NULL WHERE id = ?', [third.id])
  expect(await back()).toMatchObject({ ok: true })
  expect(liveNow()).toBe(1)
  expect(builds.find(store(), third.id)?.kept).toBe(true)
  itPuts(built())
  itPuts(built())
  meanwhile = () => {
    for (let i = 0; i <= newest; i++) builds.keep(store(), built().id, new Date().toISOString())
    built()
  }
  expect(await back()).toMatchObject({ ok: false, error: { issues: [{ message: text.apps.issues.noBuild }] } })
  expect(liveNow()).toBe(5)
})

test('what was live right before can be gone back to however old it is', async () => {
  const first = built()
  await live(first.id)
  await upTo(newest + 2)
  await live(first.id)
  const next = built()
  await live(next.id)
  for (let i = 0; i <= newest; i++) builds.keep(store(), built().id, new Date().toISOString())
  await tidy()
  expect(numbers()).toContain(1)
  await live(first.id)
  expect(await opens()).toMatchObject({ page: 200, script: 200 })
})

test('every version replaced in the last two days stays with the point made before it, and goes when time thins those out', async () => {
  const last = newest + 10
  const later = { days: 0 }
  const w = serveWorld({ now: () => new Date(Date.now() + later.days * 24 * 60 * 60_000) })
  try {
    const bo = w.world.user('小博')
    const id = await w.world.createProject(bo)
    const node = await createNode(w.world, bo.session, id, 'app', '地圖')
    const h = w.world.aina.gate.open(bo.session, id, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    const there = storeOf(h.value)
    for (let n = 1; n <= last; n++) {
      const done = await publish(w.world, bo, id, node, addVersion(there, node, `第 ${n} 版`).id)
      if (!done.ok) throw new Error(done.error.message)
    }
    const left = () => builds.ready(there, node).map((b) => b.number)
    await w.world.aina.tidyApps()
    expect(left()).toEqual(range(1, last))
    later.days = 3
    expect(w.world.aina.pointSchedule.tick().failed).toEqual([])
    await w.world.aina.tidyApps()
    expect(left()).toEqual(range(last - newest - 1, last))
  } finally {
    await w.close()
  }
})

test('folders no version names are cleared away, and nothing else is', async () => {
  await upTo(2)
  const dir = store().paths.appBuilds
  const [stray, other] = [join(dir, 'bld_01JSTRAY00000000000000000'), join(dir, '別人放的')]
  await Bun.write(join(stray, 'files', 'app.js'), 'x')
  await Bun.write(join(other, 'x'), 'x')
  await tidy()
  expect([existsSync(stray), existsSync(other)]).toEqual([false, true])
  expect(await opens()).toMatchObject({ page: 200, script: 200 })
})

test('versions from before are packed on the next round, and an error is still placed in the source', async () => {
  const map = JSON.stringify({ version: 3, sources: ['apps/x/src/main.tsx'], names: [], mappings: 'AAEA' })
  const [first, second, third] = [built(page, true), built(page, true), built(page, true)]
  const at = (id: string, ...path: string[]) => join(store().paths.appBuilds, id, ...path)
  for (const { id } of [first, second, third]) {
    writeFileSync(at(id, 'map.json'), map)
    writeFileSync(at(id, 'server.js.map'), map)
  }
  const places = () =>
    [first, second, third].map(({ id }) => [
      originalPlaces('at https://x/app-ABCDEFGH.js:1:1', builds.map(store(), id)),
      serverPlaces('at server.js:1:1', builds.serverMap(store(), id)),
    ])
  const before = places()
  expect(String(before)).toContain('apps/x/src/main.tsx:3:')
  await live(first.id)
  const css = () => statSync(at(first.id, 'files', 'app-ABCDEFGH.css')).ino
  const old = css()
  expect(await tidy()).toEqual([])
  // The one that was there longest is the one they share.
  expect(css()).toBe(old)
  expect(existsSync(at(first.id, 'map.json'))).toBe(false)
  expect(existsSync(at(first.id, 'server.js.map.gz'))).toBe(true)
  expect(places()).toEqual(before)
  const names = () => statSync(at(first.id, 'files', 'app-ABCDEFGH.css')).nlink
  expect(names()).toBe(3)

  // One of those it shared with goes, and it still opens.
  for (let i = 0; i < buildLimits.keep; i++) built()
  expect(numbers()).not.toContain(second.number)
  expect(names()).toBe(1)
  const { label } = s.world.aina.aina.apps.claimHost(project, page, [`app-${count}`])
  const app = await visitor(s, s.world.login(ann.id)).open(`/app/${label}/`)
  expect(await (await app.file(app.script().replace(/js$/, 'css'))).text()).toBe('b { color: red }')
  // A map nobody can read any more stops nothing.
  writeFileSync(at(first.id, 'map.json.gz'), 'not gzip')
  expect(builds.map(store(), first.id)).toBeNull()
})
