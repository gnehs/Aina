/** Schedules and webhooks that run an app: as whom, how often, what keeps them from it, and what is written down. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import type { Session } from '../core/actor'
import { newId } from '../core/ids'
import { type AppRuns, setupAppRuns, until } from '../testing/app-runs'
import { createNode } from '../testing/apps'
import { daily, day, minute, type RunView, second, type TriggerView, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

setDefaultTimeout(30_000)

let x: AppRuns
type Saved = TriggerView & { action: { kind: string; title: string | null } }

const act = <T = unknown>(name: string, input: object = {}, who: Session = x.ann.session) =>
  x.w.ok<T>(who, name, { projectId: x.projectId, ...(who.actor.kind === 'agent' && { reason: '測試' }), ...input })
const save = (source: object, more: object = {}, who?: Session, triggerId?: string) =>
  act<Saved>(
    'automation.save',
    { ...(triggerId && { triggerId }), name: '自己跑', source, action: { kind: 'app', nodeId: x.nodeId, ...more } },
    who,
  )
const hooked = async (hook = 'payments') => {
  const t = await save(webhook, { hook })
  return { ...t, url: t.url ?? '' }
}
const post = (url: string, body: string, headers: Record<string, string> = {}) =>
  x.s.fetch(url, { method: 'POST', body, headers })
/** Everything due happens and ends. */
const round = async () => {
  x.w.aina.automation.tick()
  await x.w.aina.automation.idle()
}
const pass = async (ms: number) => {
  x.s.advance(ms)
  await round()
}
const runs = async (triggerId: string) =>
  (await act<{ runs: RunView[] }>('automation.runs', { triggerId, limit: 50 })).runs
const detail = (runId?: string) => act<{ response: string | null }>('automation.run_detail', { runId })
const listed = async (who?: Session) =>
  (await x.w.ok<{ triggers: Saved[] }>(who ?? x.ann.session, 'automation.list', { projectId: x.projectId })).triggers
const standing = async (id: string) => (await listed()).find((t) => t.id === id)?.standing?.code ?? null
const said = async (id: string) => (await runs(id)).map((r) => [r.state, r.problem?.code ?? null, r.attempts] as const)

beforeAll(async () => {
  x = await setupAppRuns()
})
afterAll(async () => {
  await x.s.close()
  cleanupTempDirs()
})
beforeEach(async () => {
  x.during.ask = null
  x.backend.failing = null
  x.backend.off = null
  x.outside.length = 0
  x.backend.ticks.length = 0
  x.backend.seen.length = 0
  for (const { id } of await listed()) await act('automation.delete', { triggerId: id })
})

test('a schedule calls scheduled() with its cron and the time it was due, once however many were missed', async () => {
  const t = await save(daily)
  expect([t.standing, t.action.title]).toEqual([null, '行程整理'])
  const [due = ''] = t.source.next ?? []
  const before = (await x.rows()).length
  await pass(3 * day)
  expect(x.backend.ticks).toMatchObject([{ cron: daily.cron, scheduledTime: Date.parse(due), share: x.ann.id }])
  expect(await runs(t.id)).toMatchObject([{ state: 'done', source: 'cron', late: true, scheduledFor: due }])
  expect((await x.rows()).length).toBe(before + 2)
  await act('automation.run', { triggerId: t.id })
  await round()
  expect(await runs(t.id)).toMatchObject([
    { state: 'done', source: 'manual', by: { kind: 'person', name: '小安' } },
    {},
  ])
})

test('one that breaks or takes too long is not tried again: nobody knows how far it got', async () => {
  const t = await save({ ...daily, cron: '13 13 13 * *' })
  await act('automation.run', { triggerId: t.id })
  await round()
  await pass(10 * minute)
  expect(await said(t.id)).toEqual([['failed', 'app_threw', 1]])
  // Those who may develop the app are told where.
  const [run] = await runs(t.id)
  expect((await detail(run?.id)).response).toMatch(new RegExp(`排程壞了[^]*${x.folder}/server/index\\.ts:\\d+`))
  const other = await save(daily)
  for (const why of ['timeout', 'crashed'] as const) {
    x.backend.failing = why
    await act('automation.run', { triggerId: other.id })
    await round()
    await pass(10 * minute)
    expect((await said(other.id))[0]).toEqual(['failed', `app_${why}`, 1])
  }
})

test('one there was no place for has not begun, so it waits and goes again', async () => {
  const t = await save(daily)
  x.backend.failing = 'busy'
  await act('automation.run', { triggerId: t.id })
  await round()
  expect(await said(t.id)).toEqual([['waiting', 'app_busy', 1]])
  x.backend.failing = null
  await pass(11 * second)
  expect(await said(t.id)).toEqual([['done', null, 2]])
  expect(x.backend.ticks).toHaveLength(1)
})

test('a webhook that was checked arrives at the name it was given, with nothing of the sender but its body', async () => {
  const t = await hooked()
  const signature = { header: 'x-hub-signature-256' }
  const { key } = await act<{ key: string }>('automation.set_signature', { triggerId: t.id, signature })
  const sign = (body: string, k = key) => `sha256=${createHmac('sha256', k).update(body).digest('hex')}`
  const event = { 'x-github-delivery': 'evt-1', cookie: 'a=b', authorization: 'Bearer x', 'content-type': 'text/plain' }
  const forged = [{}, { [signature.header]: sign('付款 1', 'wrong') }, { [signature.header]: sign('付款 2') }]
  for (const bad of forged) expect((await post(t.url, '付款 1', { ...event, ...bad })).status).toBe(401)
  await round()
  expect([await runs(t.id), x.backend.seen]).toEqual([[], []])

  const good = { ...event, [signature.header]: sign('付款 1') }
  expect((await post(t.url, '付款 1', good)).status).toBe(200)
  await round()
  // The same event again, and once more long after, is not acted on.
  expect(await (await post(t.url, '付款 1', good)).json()).toEqual({ ok: true, duplicate: true })
  await pass(6 * day)
  expect(await (await post(t.url, '付款 1', good)).json()).toEqual({ ok: true, duplicate: true })
  await round()
  expect(x.backend.seen).toHaveLength(1)
  const [run] = await runs(t.id)
  expect(run).toMatchObject({ state: 'done', status: 200, source: 'webhook' })
  expect(JSON.parse((await detail(run?.id)).response ?? '')).toEqual({
    ...{ method: 'POST', pathname: '/api/hooks/payments', bytes: 4 },
    headers: { 'content-type': 'text/plain', 'idempotency-key': 'evt-1' },
  })
  expect((await x.rows()).filter((r) => r === '付款 1')).toHaveLength(1)
})

test('what arrived is kept when the app breaks, and can be played again as the same event', async () => {
  const t = await hooked()
  expect((await post(t.url, '壞掉', { 'webhook-id': 'evt-9' })).status).toBe(200)
  expect((await post(t.url, '退回')).status).toBe(200)
  await round()
  await pass(10 * minute)
  expect(new Set(await said(t.id))).toEqual(
    new Set([
      ['failed', 'app_refused', 1],
      ['failed', 'app_threw', 1],
    ]),
  )
  const broke = (await runs(t.id)).find((r) => r.problem?.code === 'app_threw')
  await act('automation.run', { triggerId: t.id, runId: broke?.id })
  await round()
  const keys = x.backend.seen.map((r) => new Map(r.headers).get('idempotency-key'))
  expect(keys.filter((k) => k === 'evt-9')).toHaveLength(2)
  const refused = (await runs(t.id)).find((r) => r.problem?.code === 'app_refused')
  expect([refused?.status, (await detail(refused?.id)).response]).toEqual([422, '不要這個'])
})

test('of many sizes, what is too large is refused before it is stored', async () => {
  const t = await hooked()
  for (const size of [0, 1, 1_000, 256 * 1024]) {
    expect((await post(t.url, 'x'.repeat(size))).status).toBe(200)
    await round()
    const [run] = await runs(t.id)
    expect(JSON.parse((await detail(run?.id)).response ?? '').bytes).toBe(size)
  }
  expect((await post(t.url, 'x'.repeat(256 * 1024 + 1))).status).toBe(413)
  expect(await runs(t.id)).toHaveLength(4)
})

test('many events at once: each is acted on once, and calls to the outside do not wait for them', async () => {
  const t = await hooked()
  const names = Array.from({ length: 30 }, (_, n) => `一起來 ${n}`)
  const sent = await Promise.all(names.map((n, i) => post(t.url, n, { 'x-event-id': `evt-${i}` })))
  expect(new Set(sent.map((r) => r.status))).toEqual(new Set([200]))
  await round()
  expect((await x.rows()).filter((r) => r.startsWith('一起來')).sort()).toEqual([...names].sort())

  // Four that never answer are all of this project that run at once.
  for (let n = 0; n < 6; n++) await post(t.url, '不回應')
  x.w.aina.automation.tick()
  const sending = async () => (await runs(t.id)).filter((r) => r.state === 'sending').length
  await until(() => x.backend.seen.length === 34)
  expect(await sending()).toBe(4)
  const call = { kind: 'call', method: 'GET', url: 'http://127.0.0.1:9/' }
  const other = await act<Saved>('automation.save', { name: '呼叫', source: daily, action: call })
  await act('automation.run', { triggerId: other.id })
  x.w.aina.automation.tick()
  await until(async () => (await runs(other.id))[0]?.state !== 'waiting')
  expect(await sending()).toBe(4)

  // Pausing ends those at once, though the app never answers, and takes back the two that wait.
  await act('automation.set_paused', { triggerIds: [t.id], paused: true })
  await x.w.aina.automation.idle()
  const ended = (await said(t.id)).slice(0, 6).map(([, why]) => why)
  expect(ended.sort()).toEqual([...Array(4).fill('app_ended'), 'stopped', 'stopped'])
})

test('what is taken back half way ends the run there', async () => {
  const bo = x.w.user('小波')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  const t = await save(daily, {}, bo.session)
  const before = (await x.rows()).length
  for (const [take, giveBack] of [
    [() => act('members.remove', { userId: bo.id }), async () => x.w.grant(bo, x.projectId, 'develop', x.ann)],
    [() => x.goLive(null), () => x.goLive(x.first.buildId)],
  ] as const) {
    x.during.ask = take
    await act('automation.run', { triggerId: t.id })
    await round()
    x.during.ask = null
    expect((await said(t.id))[0]).toEqual(['failed', 'app_ended', 1])
    await giveBack()
  }
  // Each had written once before, and nothing after.
  expect((await x.rows()).slice(before).map((r) => r.includes('之後'))).toEqual([false, false])
})

test('nothing runs while anything it needs is missing, and the reason is there to read', async () => {
  const [t, hook] = [await save(daily), await hooked()]
  const { detail: agreed } = (await x.overview()).versions[0]?.connects[0] ?? {}
  const named = { nodeId: x.nodeId, name: 'weather' }
  const bo = x.w.user('小波二')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  const his = await save(daily, {}, bo.session)
  for (const [why, id, take, giveBack] of [
    ['app_not_live', t.id, () => x.goLive(null), () => x.goLive(x.first.buildId)],
    [
      'app_needs_consent',
      t.id,
      () => act('apps.withdraw_connection', named),
      () => act('apps.agree_connection', { ...named, detail: agreed }),
    ],
    [
      'person_gone',
      his.id,
      () => x.w.ok(x.ann.session, 'admin.set_disabled', { userId: bo.id, disabled: true }),
      () => x.w.ok(x.ann.session, 'admin.set_disabled', { userId: bo.id, disabled: false }),
    ],
    [
      'project_paused',
      t.id,
      () => act('automation.pause_all', { paused: true }),
      () => act('automation.pause_all', { paused: false }),
    ],
  ] as const) {
    await take()
    expect([why, await standing(id)]).toEqual([why, why])
    expect(await x.w.invoke(x.ann.session, 'automation.run', { projectId: x.projectId, triggerId: id })).toMatchObject({
      ok: false,
      error: { code: 'not_allowed' },
    })
    // The sender is told to come back, and nothing is counted as having come.
    if (id === t.id) expect((await post(hook.url, '晚點再來', { 'x-event-id': 'later' })).status).toBe(503)
    await pass(day)
    expect((await runs(id))[0]).toMatchObject({ state: 'skipped', problem: { code: why } })
    await giveBack()
    expect(await standing(id)).toBeNull()
  }
  // Hers went on while only he was missing.
  expect(x.backend.ticks.map((k) => k.who)).toEqual([`trigger ${t.id} ${x.ann.id}`])

  // Where programs cannot be kept apart nothing runs, and what arrives is kept for later.
  x.backend.off = '這裡隔不開程式'
  x.backend.failing = 'unavailable'
  expect((await listed()).find((v) => v.id === t.id)?.standing).toEqual({
    ...{ code: 'app_unavailable', message: '這裡隔不開程式' },
  })
  expect((await post(hook.url, '晚點再來', { 'x-event-id': 'later' })).status).toBe(200)
  await round()
  expect((await said(hook.id))[0]).toEqual(['waiting', 'app_unavailable', 1])
  // As after a restart, where the program that runs them is there a moment after aina is.
  x.backend.failing = null
  await pass(11 * second)
  expect((await said(hook.id))[0]).toEqual(['done', null, 2])
  // What broke off once it had begun may have done something: never twice.
  x.backend.failing = 'crashed'
  await act('automation.run', { triggerId: t.id })
  await round()
  expect((await said(t.id))[0]).toEqual(['failed', 'app_crashed', 1])
})

test('whoever takes one over has nothing to do with whoever had it before', async () => {
  const bo = x.w.user('小波三')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  const t = await save(webhook, { hook: 'taken' }, bo.session)
  await post(t.url ?? '', '他的')
  await round()
  await save(webhook, { hook: 'taken' }, undefined, t.id)
  await post(t.url ?? '', '不回應')
  x.w.aina.automation.tick()
  await until(async () => (await said(t.id))[0]?.[0] === 'sending' && x.backend.units().length > 0)
  await x.w.ok(x.ann.session, 'admin.set_disabled', { userId: bo.id, disabled: true })
  // Longer than it takes to notice who may no longer go on.
  await Bun.sleep(300)
  expect((await said(t.id))[0]).toEqual(['sending', null, 1])
  await act('automation.set_paused', { triggerIds: [t.id], paused: true })
  await x.w.aina.automation.idle()
})

test('an agent may set one up for an app it can see, and is told of no other', async () => {
  const mine = await save(webhook, { hook: 'from-agent' }, x.bot)
  const set = { kind: 'agent', name: '小幫手', owner: { id: x.ann.id, name: '小安' } }
  expect([mine.savedBy, mine.standing]).toEqual([set, null])
  // What it did later says who had set it up then, whoever changes it afterwards.
  await post(mine.url ?? '', '早')
  await round()
  await save(webhook, { hook: 'from-agent' }, undefined, mine.id)
  expect(await runs(mine.id)).toMatchObject([{ source: 'webhook', state: 'done', by: set }])
  const secret = await createNode(x.w, x.ann.session, x.projectId, 'app', '薪水計算')
  x.w.hide(x.ann, x.projectId, secret)
  const tried = (nodeId: string) =>
    x.w.invoke(x.bot, 'automation.save', {
      ...{ projectId: x.projectId, name: '看看', source: daily, reason: '測試' },
      action: { kind: 'app', nodeId },
    })
  expect(await tried(secret)).toEqual(await tried(newId.node()))
  // A person may name it, and reads why it does not run. The agent is not told that it is there.
  const hers = await save(daily, { nodeId: secret })
  expect(hers.standing?.code).toBe('app_gone')
  expect((await listed(x.bot)).map((t) => t.id)).toEqual([mine.id])
  const at = { projectId: x.projectId, triggerId: hers.id }
  for (const [name, more] of [
    ['automation.runs', {}],
    ['automation.run', { reason: '測試' }],
    ['automation.delete', { reason: '測試' }],
  ] as const) {
    expect(await x.w.invoke(x.bot, name, { ...at, ...more })).toMatchObject({ ok: false, error: { code: 'not_found' } })
  }
})

test('of an app an agent cannot see, it reads neither what an automation did for it nor that one ever ran it', async () => {
  const t = await save(webhook, { hook: 'secret' })
  await post(t.url ?? '', '薪水 50000')
  await round()
  const [run] = await runs(t.id)
  const history = async (who: Session) => {
    const { changes } = await x.w.ok<{ changes: { action: string; reason: string | null }[] }>(
      who,
      'history.list_changes',
      { projectId: x.projectId, limit: 5 },
    )
    return changes
  }
  const seen = async () => JSON.stringify([await history(x.bot), await listed(x.bot)])
  expect(await seen()).toContain('自己跑')
  x.w.hide(x.ann, x.projectId, x.nodeId)
  expect(await seen()).not.toMatch(/自己跑|行程整理/)
  expect((await history(x.ann.session)).map((c) => c.action)).toContain('automation.save')
  // From now on it does something the agent may know of. What it did before stays what it was.
  const call = { kind: 'call', method: 'POST', url: 'https://svc.example.com/in' }
  await act('automation.save', { triggerId: t.id, name: '改成通知', source: webhook, action: call })
  const [now] = await listed(x.bot)
  expect([now?.id, now?.lastRun]).toEqual([t.id, null])
  const mine = { projectId: x.projectId }
  expect(await x.w.ok(x.bot, 'automation.runs', { ...mine, triggerId: t.id })).toEqual({ runs: [], more: false })
  for (const [name, input] of [
    ['automation.run_detail', { runId: run?.id }],
    ['automation.run', { triggerId: t.id, runId: run?.id, reason: '測試' }],
  ] as const) {
    expect(await x.w.invoke(x.bot, name, { ...mine, ...input })).toMatchObject({ error: { code: 'not_found' } })
  }
  expect((await detail(run?.id)).response).toContain('/api/hooks/secret')
  x.w.hide(x.ann, x.projectId, x.nodeId, false)
})

test('what is saved has to fit together', async () => {
  const at = { projectId: x.projectId, name: '試' }
  const app = { kind: 'app', nodeId: x.nodeId }
  for (const [source, action, path] of [
    [webhook, app, 'action.hook'],
    [daily, { ...app, hook: 'payments' }, 'action.hook'],
    [webhook, { ...app, hook: '../admin' }, 'action.hook'],
    [daily, { ...app, nodeId: x.trips }, 'action.nodeId'],
  ] as const) {
    const r = await x.w.invoke(x.ann.session, 'automation.save', { ...at, source, action })
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path }] } })
  }
})

test('a rewind half way ends it, and it waits for a person', async () => {
  const t = await save(daily)
  const { id: pointId } = await act<{ id: string }>('timemachine.create_restore_point', { name: '之前' })
  const before = await x.rows()
  const go = Promise.withResolvers<void>()
  x.during.ask = () => go.promise
  await act('automation.run', { triggerId: t.id })
  await until(() => x.outside.length === 1)
  await act('timemachine.rewind', { pointId })
  await x.w.aina.automation.idle()
  go.resolve()
  await Bun.sleep(50)
  const [state, why] = (await said(t.id))[0] ?? []
  expect([state, ['app_interrupted', 'app_ended'].includes(why ?? '')]).toEqual(['failed', true])
  expect([await standing(t.id), await x.rows()]).toEqual(['paused', before])
})

test('a stop of Aina half way: it ends as not known and does not run a second time', async () => {
  const t = await save(daily)
  x.during.ask = () => new Promise(() => undefined)
  await act('automation.run', { triggerId: t.id })
  await until(() => x.outside.length === 1)
  x.s.restart()
  await pass(minute)
  expect(await said(t.id)).toEqual([['failed', 'app_interrupted', 1]])
  expect(x.backend.ticks).toHaveLength(1)
})

test('nothing of an archived project runs', async () => {
  const [t, hook] = [await save(daily), await hooked()]
  await x.w.ok(x.ann.session, 'projects.retire', { projectId: x.projectId, reason: '試' })
  expect((await post(hook.url, '太晚了')).status).toBe(410)
  await pass(2 * day)
  expect([await runs(t.id), x.backend.ticks]).toEqual([[], []])
})
