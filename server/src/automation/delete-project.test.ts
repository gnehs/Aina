import { afterEach, expect, spyOn, test } from 'bun:test'
import type { ProjectId } from '../core/ids'
import { day, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

test('a project deleted while it is sending: the connections close, nothing is written, and nothing is sent again', async () => {
  const x = await setup()
  const { w, ann, service } = x
  const other = await w.createProject(ann, '別的')
  await x.address(x.agent, ann)
  const key = { sites: [`svc.example.com:${service.port}`], header: 'x-key', prefix: '', value: 'a-long-enough-key' }
  const shared = await w.ok<{ id: string }>(ann.session, 'secrets.save_project', {
    ...{ projectId: x.projectId, name: '專案的', ...key },
  })
  const mine = await w.ok<{ id: string }>(ann.session, 'secrets.save_mine', { name: '我的', ...key })
  // Each of them would be tried again after a connection that broke.
  const calling = await x.save(ann.session, { name: '呼叫', source: webhook, action: x.call('/call', get) })
  await x.save(ann.session, { name: '叫醒', source: webhook, action: x.wake() })
  const stays = await x.save(ann.session, { name: '別的', source: webhook, action: x.call('/other', get) }, other)

  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  service.answers(() => held.then(() => new Response('late')))
  const run = (projectId: ProjectId, triggerId: string) => w.ok(ann.session, 'automation.run', { projectId, triggerId })
  for (const t of await x.list()) await run(x.projectId, t.id)
  await run(other, stays.id)
  w.aina.automation.tick()
  const send = (secretId: string, path: string) =>
    w.invoke(x.bot, 'secrets.send', { secretId, method: 'GET', url: x.url(path, 'svc.example.com'), reason: '查' })
  const [withShared, withMine] = [send(shared.id, '/shared'), send(mine.id, '/mine')]
  const paths = () => service.received.map((r) => r.path).sort()
  const all = ['/call', '/mine', '/other', '/shared', '/wake']
  await until(() => paths().length === all.length)
  expect(paths()).toEqual(all)

  const logged = spyOn(console, 'error').mockImplementation(() => undefined)
  const name = w.aina.aina.project(x.projectId)?.name
  await w.ok(ann.session, 'projects.retire', { projectId: x.projectId })
  expect(service.cutOff).toEqual([])
  await w.ok(ann.session, 'projects.delete', { projectId: x.projectId, name })
  await w.aina.deletion.settle()
  await until(() => service.cutOff.length === 3)
  expect(service.cutOff.toSorted()).toEqual(['/call', '/shared', '/wake'])
  expect(await withShared).toMatchObject({ ok: false, error: { code: 'not_found' } })

  // What is not of that project goes on.
  release()
  expect(await withMine).toMatchObject({ ok: true, value: { status: 200, body: 'late' } })
  await x.pass(day)
  await x.pass(day)
  expect(paths()).toEqual(all)
  const { db } = w.aina.aina
  expect(db.all('SELECT trigger_id, state FROM runs')).toEqual([{ trigger_id: stays.id, state: 'done' }])
  expect(db.all('SELECT secret_id FROM secret_uses')).toEqual([{ secret_id: mine.id }])
  expect(db.all('SELECT id FROM triggers')).toEqual([{ id: stays.id }])

  const [gone, never] = [
    await x.post(calling.url, '{}'),
    await x.post(calling.url?.replace(calling.id, 'trg_01JEXAMPLE0000000000000000') ?? '', '{}'),
  ]
  expect([gone.status, await gone.text()]).toEqual([404, await never.text()])
  expect(logged.mock.calls).toEqual([])
  logged.mockRestore()
  w.close()
})

const get = { method: 'GET', body: undefined }

async function until(done: () => boolean) {
  const end = Date.now() + 5_000
  while (!done() && Date.now() < end) await Bun.sleep(5)
}
