import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Failpoint } from '../store/failpoint'
import { daily, day, hour, minute, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

type Setup = Awaited<ReturnType<typeof setup>>

/** One round in a process that is killed at `point`, then a restart. */
async function killAt(x: Setup, point: Failpoint, hook?: object) {
  x.w.close()
  const child = Bun.spawn(
    [
      ...['bun', join(import.meta.dir, '../testing/automation-child.ts'), x.w.dir],
      JSON.stringify({ now: new Date(x.now()).toISOString(), allow: `127.0.0.1:${x.service.port}`, hook }),
    ],
    { env: { ...process.env, AINA_FAILPOINT: point }, stdout: 'ignore', stderr: 'pipe' },
  )
  await child.exited
  expect({ signal: child.signalCode, stderr: await new Response(child.stderr).text() }).toEqual({
    signal: 'SIGKILL',
    stderr: '',
  })
  x.w.reopen()
}
/** The child looks names up for real, so there the service goes by its address. */
const local = () => setup({ outbound: { mayOpen: () => true } })

for (const [point, sent] of [
  // Before anything was written, and before anything was sent.
  ['schedule.before_commit', 1],
  ['run.begun', 1],
  // It arrived and the answer was lost: PUT goes again, with the same key for the other side to tell.
  ['run.answered', 2],
] as const) {
  test(`killed at ${point}: a scheduled PUT still ends as one run`, async () => {
    const x = await local()
    const action = x.call('/in', { method: 'PUT', url: x.service.url('/in') })
    const t = await x.save(x.ann.session, { name: '早上', source: daily, action })
    x.skip(hour)
    await killAt(x, point)
    x.w.close()
    // The restarted one may send to the service on this machine as well.
    const y = Bun.spawn(
      [
        ...['bun', join(import.meta.dir, '../testing/automation-child.ts'), x.w.dir],
        JSON.stringify({ now: new Date(x.now() + minute).toISOString(), allow: `127.0.0.1:${x.service.port}` }),
      ],
      { stdout: 'ignore', stderr: 'pipe' },
    )
    expect([await y.exited, await new Response(y.stderr).text()]).toEqual([0, ''])
    x.w.reopen()
    expect(await x.runs(t.id)).toMatchObject([{ state: 'done', status: 200 }])
    expect(x.service.received).toHaveLength(sent)
    expect(new Set(x.service.received.map((r) => r.headers['idempotency-key'])).size).toBe(1)
    x.w.close()
  }, 20_000)
}

test('killed while a POST is out: it is not sent again, and says that nobody knows', async () => {
  const x = await local()
  const t = await x.save(x.ann.session, {
    name: '早上',
    source: daily,
    action: x.call('/in', { url: x.service.url('/in') }),
  })
  x.skip(hour)
  await killAt(x, 'run.answered')
  await x.round()
  expect(await x.runs(t.id)).toMatchObject([{ state: 'failed', problem: { code: 'interrupted' } }])
  expect(x.service.received).toHaveLength(1)
  await x.pass(day)
  expect(await x.runs(t.id)).toHaveLength(2)
  x.w.close()
}, 20_000)

test('killed right after storing an event: the sender may try again, and it runs once', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '收信', source: webhook, action: x.call() })
  const secret = t.url?.split('/').at(-1)
  const event = { 'x-event-id': 'evt-1' }
  await killAt(x, 'hook.stored', { id: t.id, secret, headers: event, body: 'x' })
  expect(await (await x.post(t.url, 'x', event)).json()).toEqual({ ok: true, duplicate: true })
  await x.round()
  expect(x.service.received).toHaveLength(1)
  expect(await x.runs(t.id)).toMatchObject([{ source: 'webhook', state: 'done' }])
  x.w.close()
}, 20_000)
