import { afterEach, expect, test } from 'bun:test'
import type { ProjectId } from '../core/ids'
import { daily, day, hour, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

type Waking = { triggers: { id: string; name: string; yours: boolean; project: { id: ProjectId } }[] }

test("waking someone else's agent waits for that person, and only they can say yes", async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'use', x.ann)
  await x.w.ok(x.ann.session, 'members.set_member_agents', { projectId: x.projectId, allowed: true })
  const robo = x.w.agent(bo, '小博的助手')
  await x.address(robo, bo)
  const t = await x.save(x.ann.session, { name: '早報', source: daily, action: x.wake(robo) })
  expect(t).toMatchObject({ consent: null, standing: { code: 'needs_consent' }, yours: false })
  await x.pass(hour)
  expect(x.service.received).toHaveLength(0)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'skipped', problem: { code: 'needs_consent' } }])

  const asked = await x.w.ok<Waking>(bo.session, 'agents.wakes', {})
  expect(asked.triggers).toMatchObject([{ id: t.id, name: '早報', yours: true, project: { id: x.projectId } }])
  const yes = { triggerId: t.id, allowed: true }
  expect(await x.w.invoke(x.ann.session, 'agents.allow_wake', yes)).toMatchObject({ error: { code: 'not_found' } })
  const his = x.w.agentSession(robo)
  expect(await x.w.invoke(his, 'agents.allow_wake', yes)).toMatchObject({ ok: false })
  await x.w.ok(bo.session, 'agents.allow_wake', yes)
  await x.pass(day)
  expect(x.service.received).toHaveLength(1)

  // What was agreed to is what the message and the times were.
  const changed = { triggerId: t.id, name: '早報', source: daily, action: x.wake(robo, '改做別的') }
  expect(await x.save(x.ann.session, changed)).toMatchObject({ consent: null })
  await x.w.ok(bo.session, 'agents.allow_wake', { ...yes, allowed: false })
  const again = { ...changed, action: x.wake(robo, '再改一次') }
  expect(await x.save(x.ann.session, again)).toMatchObject({ standing: { code: 'consent_refused' } })
  await x.pass(day)
  expect(x.service.received).toHaveLength(1)
  x.w.close()
})

test("an agent wakes only agents of its own person, and is not told of anyone else's", async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'use', x.ann)
  await x.w.ok(x.ann.session, 'members.set_member_agents', { projectId: x.projectId, allowed: true })
  const robo = x.w.agent(bo, '小博的助手')
  const input = { projectId: x.projectId, name: '早報', source: daily, reason: '試' }
  expect(await x.w.invoke(x.bot, 'automation.save', { ...input, action: x.wake(robo) })).toMatchObject({
    error: { code: 'invalid' },
  })
  await x.save(x.ann.session, { name: '早報', source: daily, action: x.wake(robo) })
  const seen = JSON.stringify(await x.list(x.bot))
  expect(seen).toContain('早報')
  for (const hidden of [robo.id, '小博的助手', '小博']) expect(seen).not.toContain(hidden)

  // For its own person's agents it may ask, and that person still has to agree.
  const own = await x.save(x.bot, { name: '自己', source: daily, action: x.wake() })
  expect(own).toMatchObject({ consent: null, savedBy: { kind: 'agent', name: '小幫手' } })
  x.w.close()
})

test('an agent is not woken for a project that is private to it, not even for a try that was waiting', async () => {
  const x = await setup()
  await x.address(x.agent, x.ann)
  const t = await x.save(x.ann.session, { name: '早報', source: daily, action: x.wake() })
  x.service.answers(() => new Response('no', { status: 500 }))
  await x.pass(day)
  const tried = x.service.received.length
  expect(tried).toBeGreaterThan(0)
  x.w.letAgents(x.ann, x.projectId, 'private')
  await x.pass(day)
  expect(x.service.received).toHaveLength(tried)
  expect(await x.runs(t.id)).toMatchObject([{ state: 'skipped' }, { problem: { code: 'agent_gone' } }])
  x.w.close()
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
    'history.list_changes',
    { projectId: x.projectId },
  )
  expect(changes.slice(0, 2)).toMatchObject([
    { action: 'automation.delete', detail: { change: 'trigger', name: '通知', did: 'deleted' } },
    { action: 'automation.save', detail: { change: 'trigger', name: '通知', did: 'created' } },
  ])
  expect(JSON.stringify(changes[1])).toContain('小幫手')
  x.w.close()
})
