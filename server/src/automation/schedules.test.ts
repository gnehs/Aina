import { afterEach, expect, test } from 'bun:test'
import { nextTimes, readCron } from '../core/cron'
import { daily, day, hour, minute, often, second, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

const iso = (times: Date[]) => times.map((t) => t.toISOString())

test('a schedule is read in its own time zone, across the days clocks change', () => {
  expect(iso(nextTimes('0 9 * * *', 'Asia/Taipei', new Date('2026-12-01T00:00:00Z'), 2))).toEqual([
    '2026-12-01T01:00:00.000Z',
    '2026-12-02T01:00:00.000Z',
  ])
  // New York skips 02:30 on 8 March 2026 and has 01:30 twice on 1 November.
  expect(iso(nextTimes('30 2 * * *', 'America/New_York', new Date('2026-03-08T05:00:00Z'), 2))).toEqual([
    '2026-03-08T07:30:00.000Z',
    '2026-03-09T06:30:00.000Z',
  ])
  expect(iso(nextTimes('30 1 * * *', 'America/New_York', new Date('2026-11-01T04:00:00Z'), 2))).toEqual([
    '2026-11-01T05:30:00.000Z',
    '2026-11-02T06:30:00.000Z',
  ])
})

test('only five fields that come true some day are a schedule', () => {
  expect(readCron('  0  7 * * 1-5 ', 'Asia/Taipei')).toBe('0 7 * * 1-5')
  for (const bad of ['', '@daily', '0 0 7 * * *', '0 0 31 2 *', '61 * * * *', 'every day'])
    expect(readCron(bad, 'Asia/Taipei')).toBeNull()
})

test('a schedule shows its next three times in Taipei by default and runs once at each', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '早上', source: { kind: 'cron', cron: '0 9 * * *' }, action: x.call() })
  expect(t.source).toEqual({
    kind: 'cron',
    cron: '0 9 * * *',
    timezone: 'Asia/Taipei',
    next: ['2026-12-01T01:00:00.000Z', '2026-12-02T01:00:00.000Z', '2026-12-03T01:00:00.000Z'],
  } as never)
  await x.pass(hour - second)
  expect(x.service.received).toHaveLength(0)
  await x.pass(second)
  await x.round()
  await x.pass(minute)
  expect(x.service.received).toHaveLength(1)
  expect(await x.runs(t.id)).toMatchObject([
    { source: 'cron', state: 'done', status: 200, late: false, scheduledFor: '2026-12-01T01:00:00.000Z', attempts: 1 },
  ])
  await x.pass(day)
  expect(x.service.received).toHaveLength(2)
  x.w.close()
})

test('waking an agent goes to its address with its token, and is given up and shown after a few tries', async () => {
  const x = await setup()
  await x.address(x.agent, x.ann, { token: 'agent-token-123' })
  const t = await x.save(x.ann.session, { name: '早上', source: daily, action: x.wake() })
  await x.pass(hour)
  const [first] = x.service.received
  expect(first).toMatchObject({ method: 'POST', path: '/wake', headers: { authorization: 'Bearer agent-token-123' } })
  const said = JSON.parse(first?.body ?? '')
  expect(said).toMatchObject({
    project: { id: x.projectId },
    trigger: { id: t.id, name: '早上' },
    run: { source: 'cron' },
  })
  expect(said.text).toContain('查票價')

  x.service.answers(() => new Response('no', { status: 500 }))
  await x.pass(day)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'waiting', attempts: 1, problem: { code: 'refused' } }, {}])
  await x.pass(5 * second)
  expect(x.service.received).toHaveLength(2)
  await x.pass(5 * second)
  await x.pass(minute)
  await x.pass(5 * minute)
  await x.pass(hour)
  expect(x.service.received).toHaveLength(5)
  expect((await x.runs(t.id))[0]).toMatchObject({ state: 'failed', attempts: 4, status: 500 })
  x.w.close()
})

test('a call that may have been received is not sent twice', async () => {
  const x = await setup()
  x.service.answers(() => new Response('no', { status: 500 }))
  const post = await x.save(x.ann.session, { name: 'POST', source: webhook, action: x.call('/post') })
  const put = await x.save(x.ann.session, { name: 'PUT', source: webhook, action: x.call('/put', { method: 'PUT' }) })
  for (const t of [post, put]) await x.act(x.ann.session, 'run', { triggerId: t.id })
  await x.round()
  for (const ms of [10 * second, minute, 5 * minute, hour]) await x.pass(ms)
  expect(x.service.received.filter((r) => r.path === '/post')).toHaveLength(1)
  const puts = x.service.received.filter((r) => r.path === '/put')
  expect(puts).toHaveLength(4)
  expect(new Set(puts.map((r) => r.headers['idempotency-key'])).size).toBe(1)
  x.w.close()
})

test('a run that has not ended makes the next times skip, counted in one line', async () => {
  const x = await setup()
  const slow = Promise.withResolvers<void>()
  x.service.answers(() => slow.promise.then(() => new Response('ok')))
  const t = await x.save(x.ann.session, { name: '每分鐘', source: often, action: x.call() })
  x.skip(minute)
  x.w.aina.automation.tick()
  for (let i = 0; i < 3; i++) {
    x.skip(minute)
    x.w.aina.automation.tick()
  }
  slow.resolve()
  await x.w.aina.automation.idle()
  expect(await x.runs(t.id)).toMatchObject([
    { state: 'skipped', times: 3, problem: { code: 'still_running' } },
    { state: 'done' },
  ])
  await x.pass(minute)
  expect(x.service.received).toHaveLength(2)
  x.w.close()
})

test('whatever was missed while the server was off runs once', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '早上', source: daily, action: x.call() })
  x.skip(5 * day)
  x.w.reopen()
  await x.round()
  await x.round()
  expect(x.service.received).toHaveLength(1)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'done', late: true, scheduledFor: '2026-12-01T01:00:00.000Z' }])
  expect((await x.one(t.id))?.source.next?.[0]).toBe('2026-12-06T01:00:00.000Z')
  x.w.close()
})

test('one schedule and a whole project can be paused; what was waiting is not sent, and nothing is caught up', async () => {
  const x = await setup()
  x.service.answers(() => new Response('', { status: 503 }))
  const a = await x.save(x.ann.session, { name: '甲', source: daily, action: x.call('/a') })
  const b = await x.save(x.ann.session, { name: '乙', source: daily, action: x.call('/b') })
  await x.pass(hour)
  await x.act(x.ann.session, 'set_paused', { triggerIds: [a.id], paused: true })
  await x.act(x.ann.session, 'pause_all', { paused: true })
  await x.pass(day)
  expect(x.service.received).toHaveLength(2)
  expect(await x.runs(a.id)).toMatchObject([{ state: 'cancelled', problem: { code: 'stopped' } }])
  expect(await x.runs(b.id)).toMatchObject([
    { state: 'skipped', problem: { code: 'project_paused' } },
    { state: 'cancelled' },
  ])
  await x.act(x.ann.session, 'pause_all', { paused: false })
  await x.act(x.ann.session, 'set_paused', { triggerIds: [a.id], paused: false })
  await x.pass(minute)
  expect(x.service.received).toHaveLength(2)
  await x.pass(day)
  expect(x.service.received).toHaveLength(4)
  x.w.close()
})

test('only the newest runs are kept, and none for longer than a month', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '每分鐘', source: often, action: x.call() })
  for (let i = 0; i < 105; i++) await x.pass(minute)
  const kept = x.w.aina.aina.automation.runsOf(t.id as never, 1_000, null)
  expect(kept).toHaveLength(100)
  expect(x.service.received).toHaveLength(105)
  await x.act(x.ann.session, 'set_paused', { triggerIds: [t.id], paused: true })
  await x.pass(31 * day)
  expect(await x.runs(t.id)).toEqual([])
  x.w.close()
}, 30_000)
