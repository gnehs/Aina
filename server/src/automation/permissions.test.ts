import { afterEach, expect, test } from 'bun:test'
import { daily, day, hour, second, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

test('a site nobody approved is not sent to; the owner naming one is the approval, an agent naming one is not', async () => {
  const x = await setup()
  const site = `svc.example.com:${x.service.port}`
  const t = await x.save(x.bot, { name: '通知', source: daily, action: x.call() })
  expect(t).toMatchObject({ siteWanted: site, standing: { code: 'needs_site' } })
  await x.pass(hour)
  expect(x.service.received).toHaveLength(0)

  const approve = { projectId: x.projectId, site, allowed: true }
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  for (const s of [bo.session, x.bot]) {
    expect(await x.w.invoke(s, 'automation.set_site', approve)).toMatchObject({ ok: false })
  }
  await x.act(x.ann.session, 'set_site', { site, allowed: true })
  await x.pass(day)
  expect(x.service.received).toHaveLength(1)
  await x.act(x.ann.session, 'set_site', { site, allowed: false })
  await x.pass(day)
  expect(x.service.received).toHaveLength(1)
  expect(await x.save(x.ann.session, { triggerId: t.id, name: '通知', source: daily, action: x.call() })).toMatchObject(
    {
      standing: null,
    },
  )
  x.w.close()
})

test('only whoever develops in a project sees its automations, and the rest learn nothing', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '機密排程', source: webhook, action: x.call() })
  const bo = x.w.user('小博')
  const input = { projectId: x.projectId, triggerId: t.id }
  for (const role of [null, 'view', 'use'] as const) {
    if (role) x.w.grant(bo, x.projectId, role, x.ann)
    for (const [action, more] of [
      ['list', {}],
      ['runs', input],
      ['run', input],
      ['address', { ...input, renew: false }],
      ['delete', input],
    ] as const) {
      const r = await x.w.invoke(bo.session, `automation.${action}`, { ...input, ...more })
      expect([role, action, r.ok]).toEqual([role, action, false])
      expect(JSON.stringify(r)).not.toContain('機密排程')
      if (!role && !r.ok) expect(r.error.code).toBe('not_found')
    }
  }
  // And a trigger of another project is not there.
  const other = await x.w.createProject(x.ann, '別的專案')
  expect(await x.w.invoke(x.ann.session, 'automation.run', { projectId: other, triggerId: t.id })).toMatchObject({
    error: { code: 'not_found' },
  })
  x.w.close()
})

test('nothing runs once the person who answers for it has left or was disabled; another person takes it over', async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
  const input = { name: '通知', source: daily, action: x.call() }
  const t = await x.save(bo.session, input)
  await x.pass(hour)
  expect(x.service.received).toHaveLength(1)
  await x.w.ok(x.ann.session, 'admin.set_disabled', { userId: bo.id, disabled: true })
  await x.pass(day)
  expect(x.service.received).toHaveLength(1)
  expect((await x.one(t.id))?.standing).toMatchObject({ code: 'person_gone' })
  await x.save(x.ann.session, { triggerId: t.id, ...input })
  await x.pass(day)
  expect(x.service.received).toHaveLength(2)
  x.w.close()
})

test('an agent starts again only what an agent paused', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '通知', source: daily, action: x.call() })
  const set = (paused: boolean) => ({ projectId: x.projectId, triggerIds: [t.id], paused, reason: '試' })
  await x.w.ok(x.bot, 'automation.set_paused', set(true))
  await x.w.ok(x.bot, 'automation.set_paused', set(false))
  await x.act(x.ann.session, 'set_paused', { triggerIds: [t.id], paused: true })
  expect(await x.w.invoke(x.bot, 'automation.set_paused', set(false))).toMatchObject({
    error: { code: 'not_allowed' },
  })
  // Changing it does not start it either.
  await x.save(x.bot, { triggerId: t.id, name: '通知', source: daily, action: x.call() })
  await x.pass(day)
  expect(x.service.received).toHaveLength(0)
  x.w.close()
})

test('what an agent set up goes on as its person when the agent is shut out, until a person stops it', async () => {
  const x = await setup()
  await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
  const input = { name: '通知', source: daily, action: x.call() }
  const t = await x.save(x.bot, input)
  await x.act(x.ann.session, 'pause_all', { paused: true })
  // Nor does it get round that with another.
  await x.save(x.bot, input)
  await x.pass(day)
  expect(x.service.received).toHaveLength(0)
  await x.act(x.ann.session, 'pause_all', { paused: false })
  await x.w.ok(x.ann.session, 'agents.revoke', { agentId: x.agent.id })
  await x.pass(day)
  expect((await x.runs(t.id))[0]).toMatchObject({ state: 'done', by: { kind: 'agent', name: '小幫手' } })
  await x.act(x.ann.session, 'set_paused', { triggerIds: (await x.list()).map((v) => v.id), paused: true })
  const before = x.service.received.length
  await x.pass(day)
  expect(x.service.received).toHaveLength(before)
  x.w.close()
})

test('no two projects keep every place: one that comes free goes to whoever has the least going on', async () => {
  const x = await setup()
  const names = ['一', '二', '三']
  const go: (() => void)[] = []
  x.service.answers(() => new Promise((done) => go.push(() => done(new Response('ok')))))
  for (const [i, name] of names.entries()) {
    const project = i === 0 ? x.projectId : await x.w.createProject(x.ann, name)
    const site = { projectId: project, site: `svc.example.com:${x.service.port}`, allowed: true }
    await x.w.ok(x.ann.session, 'automation.set_site', site)
    const t = await x.save(x.ann.session, { name, source: webhook, action: x.call(`/${i}`) }, project)
    // The third comes last, behind everything the others have waiting.
    for (let n = 0; n < (i < 2 ? 8 : 1); n++) expect((await x.post(t.url, '{}')).status).toBe(200)
    x.skip(second)
  }
  const sent = () => x.service.received.map((r) => r.path)
  x.w.aina.automation.tick()
  while (sent().length < 8) await Bun.sleep(5)
  expect(sent()).not.toContain('/2')
  go[0]?.()
  while (sent().length < 9) await Bun.sleep(5)
  expect(sent().at(-1)).toBe('/2')
  x.service.answers(() => new Response('ok'))
  for (const end of go) end()
  await x.w.aina.automation.idle()
  x.w.close()
})

test('archiving stops everything: a webhook is told 410 and nothing of it is kept, and after that people choose', async () => {
  const x = await setup()
  const cron = await x.save(x.ann.session, { name: '排程', source: daily, action: x.call('/cron') })
  const hook = await x.save(x.ann.session, { name: '收信', source: webhook, action: x.call('/hook') })
  await x.post(hook.url, 'waiting')
  await x.w.ok(x.ann.session, 'projects.retire', { projectId: x.projectId, reason: '試' })
  expect((await x.post(hook.url, '封存後的內容')).status).toBe(410)
  await x.pass(5 * day)
  expect(x.service.received).toHaveLength(0)

  await x.w.ok(x.ann.session, 'projects.activate', { projectId: x.projectId, reason: '試' })
  expect((await x.list()).map((t) => [t.name, t.paused])).toEqual([
    ['排程', 'archived'],
    ['收信', 'archived'],
  ])
  expect((await x.runs(hook.id)).map((r) => r.state)).toEqual(['cancelled'])
  expect((await x.post(hook.url, 'x')).status).toBe(503)
  await x.pass(day)
  expect(x.service.received).toHaveLength(0)
  await x.act(x.ann.session, 'set_paused', { triggerIds: [cron.id], paused: false })
  await x.pass(hour - 1)
  expect(x.service.received).toHaveLength(0)
  await x.pass(1)
  expect(x.service.received.map((r) => r.path)).toEqual(['/cron'])
  x.w.close()
})

test('after a rewind everything waits for a person, and a rewind that fails changes nothing', async () => {
  const x = await setup()
  const t = await x.save(x.ann.session, { name: '排程', source: daily, action: x.call() })
  const missing = { projectId: x.projectId, pointId: 'rp_01JEXAMPLE0000000000000000' }
  expect(await x.w.invoke(x.ann.session, 'timemachine.rewind', missing)).toMatchObject({ ok: false })
  expect((await x.one(t.id))?.paused).toBeNull()
  await x.w.ok(x.ann.session, 'timemachine.create_restore_point', { projectId: x.projectId, name: '改版前' })
  const { points } = await x.w.ok<{ points: { id: string }[] }>(x.ann.session, 'timemachine.list_restore_points', {
    projectId: x.projectId,
  })
  await x.w.ok(x.ann.session, 'timemachine.rewind', { projectId: x.projectId, pointId: points[0]?.id })
  expect((await x.one(t.id))?.paused).toBe('rewound')
  await x.pass(day)
  expect(x.service.received).toHaveLength(0)
  x.w.close()
})

test('history says who did what with an automation', async () => {
  const x = await setup()
  const t = await x.save(x.bot, { name: '通知', source: daily, action: x.call() })
  await x.act(x.ann.session, 'delete', { triggerId: t.id })
  const { changes } = await x.w.ok<{ changes: { action: string; detail: unknown; by: unknown }[] }>(
    x.ann.session,
    'history.read_changes',
    { projectId: x.projectId },
  )
  expect(changes.slice(0, 2)).toMatchObject([
    { action: 'automation.delete', detail: { change: 'trigger', name: '通知', did: 'deleted' } },
    { action: 'automation.save', detail: { change: 'trigger', name: '通知', did: 'created' } },
  ])
  expect(JSON.stringify(changes[1])).toContain('小幫手')
  x.w.close()
})

test('a try that was waiting is not sent once the person who answers for it may no longer develop', async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  await x.act(x.ann.session, 'set_site', { site: `svc.example.com:${x.service.port}`, allowed: true })
  const action = x.call('/in', { method: 'GET', body: undefined })
  const t = await x.save(bo.session, { name: '通知', source: daily, action })
  x.service.answers(() => new Response('no', { status: 500 }))
  await x.pass(hour)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'waiting', attempts: 1 }])
  x.w.grant(bo, x.projectId, 'use', x.ann)
  await x.pass(hour)
  expect(x.service.received).toHaveLength(1)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'failed', problem: { code: 'person_gone' } }])
  x.w.close()
})
