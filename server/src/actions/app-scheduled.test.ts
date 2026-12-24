/** `scheduled()` of an app's server: who may start it, as whom it runs, and what ends it half way. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { automationCaller, type Duty } from '../auth/automation'
import { mintSession } from '../core/actor'
import type { AppPlace } from '../core/app-places'
import type { BuildId, TriggerId } from '../core/ids'
import { type AppRuns, setupAppRuns, until } from '../testing/app-runs'
import { overview } from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'

setDefaultTimeout(30_000)

let x: AppRuns
let live: AppPlace
let duty: Duty
let stands = true
const at = { cron: '0 7 * * *', scheduledTime: 1_234 }
const byItself = () => automationCaller(duty, x.first.buildId as BuildId, () => stands)
const run = (place = live) => x.w.aina.backends.scheduled({ caller: byItself(), place, trial: null, at })
/** What came of each write the program asked for. */
const wrote = () => x.backend.asked.flatMap((a) => (/rows$/.test(a.what) ? [a.code] : []))

beforeAll(async () => {
  x = await setupAppRuns()
  const { live: now } = await overview(x.w, x.ann.session, x.projectId, x.nodeId)
  const label = new URL(now?.url ?? '').pathname.split('/')[2] ?? ''
  live = { label, at: { kind: 'live' } }
  duty = { triggerId: 'trg_one' as TriggerId, projectId: x.projectId, source: 'cron', person: x.ann.id }
})
afterAll(async () => {
  await x.s.close()
  cleanupTempDirs()
})
beforeEach(() => {
  stands = true
  x.during.ask = null
  x.outside.length = 0
  x.backend.ticks.length = 0
  x.backend.asked.length = 0
})

test('it runs as whoever answers for it, in a process of its own and with nobody’s own key', async () => {
  expect(await run()).toEqual({ ok: true })
  expect(await x.rows()).toEqual(['0 7 * * * 1234：小安可寫', '0 7 * * * 1234之後：done'])
  expect(x.backend.ticks).toEqual([{ ...at, share: x.ann.id, who: `trigger trg_one ${x.ann.id}` }])
  expect(x.outside.map((o) => [o.caller.person, o.caller.mode])).toEqual([[null, 'live']])
  // The history says what did it and through which app, and never that she did it herself.
  const { changes } = await x.w.ok<{ changes: { actor: object; via: object; reason: string }[] }>(
    x.ann.session,
    'history.list_changes',
    { projectId: x.projectId, limit: 1 },
  )
  expect(changes[0]).toMatchObject({
    actor: { kind: 'automation', source: 'cron', authorizedBy: x.ann.id },
    via: { kind: 'app', appId: x.nodeId },
    reason: '自動化執行 APP',
  })
})

test('what it says when it breaks comes with the place in the source', async () => {
  const bad = { ...at, cron: '13 13 13 * *' }
  const said = await x.w.aina.backends.scheduled({ caller: byItself(), place: live, trial: null, at: bad })
  expect(said).toMatchObject({ ok: false, why: 'threw' })
  expect('detail' in said && said.detail).toContain('排程壞了')
  expect('detail' in said && said.detail).toMatch(new RegExp(`${x.folder}/server/index\\.ts:\\d+`))
})

test('once it may not go on, nothing it asks for is answered and its process ends, though it does not', async () => {
  const before = (await x.rows()).length
  const go = Promise.withResolvers<void>()
  x.during.ask = () => go.promise
  const running = run()
  await until(() => x.outside.length === 1)
  stands = false
  // The program still waits: whoever waits for the run is told all the same.
  expect(await running).toMatchObject({ ok: false, why: 'not_found' })
  await until(() => x.backend.units().every((u) => !u.who.startsWith('trigger trg_one')))
  go.resolve()
  await until(() => wrote().length === 2)
  expect(wrote()).toEqual([null, 'not_found'])
  expect((await x.rows()).length).toBe(before + 1)
})

test('a person cannot start it on the live version, and on a preview it changes nothing', async () => {
  const [before, { session }] = [(await x.rows()).length, x.ann]
  const caller = {
    build: x.first.buildId as BuildId,
    from: 'login one',
    enter: ((resolve) => {
      const app = resolve(session)
      return app && { app, session: mintSession(session.actor, { kind: 'app', appId: app.nodeId }, app.scope) }
    }) as ReturnType<typeof byItself>['enter'],
  }
  const start = (place: AppPlace) => x.w.aina.backends.scheduled({ caller, place, trial: null, at })
  expect(await start(live)).toMatchObject({ ok: false, why: 'not_found' })
  expect(x.backend.ticks).toEqual([])
  expect(await start({ ...live, at: { kind: 'preview', number: x.first.number ?? 0 } })).toEqual({ ok: true })
  expect(wrote()).toEqual(['not_allowed', 'not_allowed'])
  expect(x.outside).toEqual([])
  expect((await x.rows()).length).toBe(before)
})
