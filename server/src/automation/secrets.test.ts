import { afterEach, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDb } from '../store/sqlite'
import { hour, setup, stopServices, webhook } from '../testing/automation'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

const value = 'sk-Zq9+/hush"hush&7Yw'
type Setup = Awaited<ReturnType<typeof setup>>
const secret = (x: Setup, more: object = {}) => ({
  name: 'Example API',
  sites: [`svc.example.com:${x.service.port}`],
  header: 'Authorization',
  prefix: 'Bearer ',
  value,
  ...more,
})
type Answer = { status: number; body: string | null; headers: Record<string, string>; note: string | null }
const send = (x: Setup, secretId: string, more: object = {}) => ({
  ...{ secretId, method: 'GET', url: x.url('/v1'), reason: '查資料' },
  ...more,
})

test('aina sends the request with the secret in its header, and takes it out of what comes back', async () => {
  const x = await setup()
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  expect(await x.w.ok(x.bot, 'secrets.list', {})).toEqual({
    secrets: [
      {
        ...{ id, name: 'Example API', header: 'Authorization', project: null },
        sites: [`svc.example.com:${x.service.port}`],
      },
    ],
  })
  x.service.answers((r) => {
    const sent = r.headers.authorization ?? ''
    return new Response(
      [
        ...[sent, JSON.stringify({ sent }), encodeURIComponent(sent), Buffer.from(sent).toString('base64')],
        ...[Buffer.from(sent).toString('hex'), 'the rest'],
      ].join('\n'),
      { status: 201, headers: { link: `<https://x.example/?k=${encodeURIComponent(value)}>` } },
    )
  })
  const answer = await x.w.ok<Answer>(x.bot, 'secrets.send', send(x, id, { method: 'POST', body: '{"a":1}' }))
  expect(x.service.received).toMatchObject([
    { method: 'POST', path: '/v1', body: '{"a":1}', headers: { authorization: `Bearer ${value}` } },
  ])
  expect(x.service.received[0]?.headers['content-type']).toBe('application/json')
  expect(answer.status).toBe(201)
  expect(answer.body).toContain('the rest')
  expect(answer.body?.match(/〔金鑰〕/g)).toHaveLength(5)
  const all = JSON.stringify(answer)
  for (const form of [value, encodeURIComponent(value), Buffer.from(value).toString('hex')])
    expect(all).not.toContain(form)
  expect(Buffer.from(answer.body?.split('\n')[3] ?? '', 'base64').toString()).not.toContain('hush')
  x.w.close()
})

test('a secret goes only to the sites its owner named, and does not follow a redirect elsewhere', async () => {
  const x = await setup()
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const elsewhere = x.url('/steal', 'other.example.com')
  expect(await x.w.invoke(x.bot, 'secrets.send', send(x, id, { url: elsewhere }))).toMatchObject({
    error: { code: 'not_allowed' },
  })
  x.service.answers((r) => (r.path === '/steal' ? new Response('got it') : Response.redirect(elsewhere, 302)))
  const r = await x.w.invoke(x.bot, 'secrets.send', send(x, id))
  expect(r).toMatchObject({ error: { code: 'not_allowed', message: expect.stringContaining('轉到沒有允許的網站') } })
  expect(x.service.received.map((v) => v.path)).toEqual(['/v1'])
  x.w.close()
})

test('a call takes a secret along to its own sites and leaves it at home for the other sites it may go to', async () => {
  const x = await setup()
  const { id } = await x
    .act(x.ann.session, 'set_site', { site: `other.example.com:${x.service.port}`, allowed: true })
    .then(() => x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', { projectId: x.projectId, ...secret(x) }))
  x.service.answers((r) =>
    r.path === '/next' ? new Response(`${value}`) : Response.redirect(x.url('/next', 'other.example.com'), 307),
  )
  const t = await x.save(x.ann.session, { name: '呼叫', source: webhook, action: x.call('/v1', { secretId: id }) })
  await x.act(x.ann.session, 'run', { triggerId: t.id })
  await x.round()
  const [first, next] = x.service.received
  expect(first?.headers.authorization).toBe(`Bearer ${value}`)
  expect(next?.headers.authorization).toBeUndefined()
  const [run] = await x.runs(t.id)
  expect(
    await x.w.ok(x.ann.session, 'automation.run_detail', { projectId: x.projectId, runId: run?.id }),
  ).toMatchObject({
    response: '〔金鑰〕',
  })
  x.w.close()
})

test("a personal secret is for its person's agents alone; a project's is set by its owner and named to members", async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  x.w.grant(bo, x.projectId, 'use', x.ann)
  await x.w.ok(x.ann.session, 'members.set_member_agents', { projectId: x.projectId, allowed: true })
  const his = x.w.agentSession(x.w.agent(bo, '小博的助手'))
  const mine = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const shared = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', {
    projectId: x.projectId,
    ...secret(x, { name: '專案的' }),
  })
  for (const [id, code] of [
    [mine.id, 'not_found'],
    [shared.id, 'forbidden'],
    ['sec_01JEXAMPLE0000000000000000', 'not_found'],
  ] as const) {
    expect([id, await x.w.invoke(his, 'secrets.send', send(x, id))]).toMatchObject([id, { error: { code } }])
  }
  expect(await x.w.ok(his, 'secrets.list', {})).toEqual({ secrets: [] })
  // A token for one project does not reach what is its person's alone.
  const narrow = x.w.agentSession(x.agent, { projects: [x.projectId] })
  expect(await x.w.invoke(narrow, 'secrets.send', send(x, mine.id))).toMatchObject({ error: { code: 'not_found' } })
  await x.w.ok(narrow, 'secrets.send', send(x, shared.id))

  const viewer = x.w.user('小希')
  x.w.grant(viewer, x.projectId, 'view', x.ann)
  const seen = await x.w.ok(viewer.session, 'secrets.of_project', { projectId: x.projectId })
  expect(seen).toEqual({
    manages: false,
    names: [{ kind: 'key', id: shared.id, name: '專案的' }],
    secrets: [],
    usable: [],
  })
  const change = { projectId: x.projectId, secretId: shared.id, ...secret(x, { name: '專案的' }) }
  expect(await x.w.invoke(bo.session, 'secrets.save_project', change)).toMatchObject({ ok: false })
  expect(await x.w.invoke(x.bot, 'secrets.save_project', change)).toMatchObject({ ok: false })
  x.w.close()
})

test('where a kept secret goes cannot be changed without giving it again', async () => {
  const x = await setup()
  const { id: secretId } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const keep = { ...secret(x), value: undefined, secretId }
  await x.w.ok(x.ann.session, 'secrets.save_mine', { ...keep, name: '改名' })
  for (const more of [{ sites: ['other.example.com'] }, { header: 'x-key' }, { prefix: '' }]) {
    expect(await x.w.invoke(x.ann.session, 'secrets.save_mine', { ...keep, ...more })).toMatchObject({
      error: { code: 'invalid', issues: [{ path: 'value' }] },
    })
  }
  await x.w.ok(x.bot, 'secrets.send', send(x, secretId))
  expect(x.service.received[0]?.headers.authorization).toBe(`Bearer ${value}`)
  expect(await x.w.ok(x.ann.session, 'secrets.mine', {})).toMatchObject({
    secrets: [{ name: '改名', uses: [{ by: { kind: 'agent', name: '小幫手' }, method: 'GET', result: '200' }] }],
  })
  x.w.close()
})

test('a login is not written in the open, neither for a trigger nor beside a secret', async () => {
  const x = await setup()
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x, { header: 'X-Key' }))
  for (const header of ['Authorization', 'cookie', 'x-key', 'Host', 'Transfer-Encoding']) {
    const r = await x.w.invoke(x.bot, 'secrets.send', send(x, id, { headers: { [header]: 'v' } }))
    expect([header, r]).toMatchObject([header, { error: { code: 'invalid' } }])
  }
  const input = { projectId: x.projectId, name: '呼叫', source: webhook }
  const action = x.call('/in', { headers: { authorization: 'Bearer abc' } })
  expect(await x.w.invoke(x.ann.session, 'automation.save', { ...input, action })).toMatchObject({ ok: false })
  x.w.close()
})

test('no secret is written anywhere readable: not in a file, a restore point, history, an error or the log', async () => {
  const said: unknown[] = []
  const spies = (['log', 'warn', 'error'] as const).map((m) =>
    spyOn(console, m).mockImplementation((...args) => void said.push(...args)),
  )
  const x = await setup()
  x.service.answers((r) => new Response(JSON.stringify(r.headers), { status: 500 }))
  const mine = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const shared = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', {
    projectId: x.projectId,
    ...secret(x),
  })
  await x.w.ok(x.bot, 'secrets.send', send(x, mine.id))
  const call = await x.save(x.ann.session, {
    name: '呼叫',
    source: webhook,
    action: x.call('/v1', { secretId: shared.id }),
  })
  const signed = await x.save(x.ann.session, { name: '簽章', source: webhook, action: x.call('/signed') })
  const signing = 'a-signing-key-in-clear'
  await x.act(x.ann.session, 'set_signature', { triggerId: signed.id, signature: { header: 'x-sign', key: signing } })
  for (const t of [call, signed]) await x.act(x.ann.session, 'run', { triggerId: t.id })
  await x.pass(hour)
  await x.w.ok(x.ann.session, 'timemachine.create_restore_point', { projectId: x.projectId, name: '點' })
  const wrong = await x.w.invoke(x.ann.session, 'secrets.save_mine', secret(x, { header: 'bad header' }))
  const answers = await Promise.all([
    x.list(),
    x.w.ok(x.ann.session, 'secrets.mine', {}),
    x.w.ok(x.ann.session, 'secrets.of_project', { projectId: x.projectId }),
    x.w.ok(x.ann.session, 'history.read_changes', { projectId: x.projectId }),
    ...(await x.runs(call.id)).map((r) =>
      x.w.ok(x.ann.session, 'automation.run_detail', { projectId: x.projectId, runId: r.id }),
    ),
  ])
  x.w.close()
  for (const s of spies) s.mockRestore()

  const hook = signed.url?.split('/').at(-1) ?? ''
  const files = readdirSync(x.w.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  expect(files.length).toBeGreaterThan(4)
  for (const s of [value, JSON.stringify(value).slice(1, -1), signing, hook]) {
    expect(JSON.stringify([answers, wrong, said.map(String)])).not.toContain(s)
    for (const f of files) {
      const path = join(f.parentPath, f.name)
      expect([path, readFileSync(path).includes(s)]).toEqual([path, false])
    }
  }
})

test('no secret goes to the name that stands for aina inside a work folder', async () => {
  const x = await setup()
  const site = `aina.internal:${x.service.port}`
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x, { sites: [site] }))
  const url = x.url('/app.git/info/refs', 'aina.internal')
  expect(await x.w.invoke(x.bot, 'secrets.send', send(x, id, { url }))).toMatchObject({
    error: { code: 'not_allowed', message: expect.stringContaining('不能連到這個位址') },
  })
  expect(x.service.received).toEqual([])
  x.w.close()
})

test('with another master key nothing is sent, and each says that it has to be given again', async () => {
  const key = (n: number) => ({ AINA_MASTER_KEY: `${n}`.repeat(64) })
  const site = { masterKey: key(1) }
  const x = await setup(site)
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const shared = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', {
    projectId: x.projectId,
    ...secret(x),
  })
  const action = x.call('/v1', { secretId: shared.id })
  const t = await x.save(x.ann.session, { name: '呼叫', source: webhook, action })
  x.w.close()
  const { createWorld } = await import('../testing/world')
  const w = createWorld(x.w.dir, { masterKey: key(2) })
  const bot = w.agentSession(x.agent)
  expect(await w.invoke(bot, 'secrets.send', send(x, id))).toMatchObject({
    error: { code: 'not_allowed', message: expect.stringContaining('主金鑰') },
  })
  const ann = w.humanSession(x.ann.id)
  expect(await w.ok(ann, 'automation.list', { projectId: x.projectId })).toMatchObject({
    triggers: [{ id: t.id, standing: { code: 'secret_unreadable' } }],
  })
  w.close()
})

test('a secret from before the password manager is a key, goes out as it did and never turns into a login', async () => {
  const x = await setup()
  const mine = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const about = { projectId: x.projectId, ...secret(x, { name: '專案的' }) }
  const shared = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', about)
  const t = await x.save(x.ann.session, {
    name: '呼叫',
    source: webhook,
    action: x.call('/v1', { secretId: shared.id }),
  })
  x.w.close()
  // aina.db as the version before left it.
  const db = openDb(join(x.w.dir, 'aina.db'))
  db.exec(`
    DROP TABLE app_logins;
    ALTER TABLE secrets DROP COLUMN kind;
    DELETE FROM _aina_migrations WHERE set_name = 'aina' AND version >= 12;
  `)
  db.close()
  x.w.reopen()

  const listed = await x.w.ok<{ secrets: object[] }>(x.ann.session, 'secrets.mine', {})
  expect(listed.secrets).toMatchObject([{ id: mine.id, kind: 'key', name: 'Example API', readable: true }])
  expect(await x.w.ok(x.bot, 'secrets.send', send(x, mine.id))).toMatchObject({ status: 200 })
  await x.act(x.ann.session, 'run', { triggerId: t.id })
  await x.round()
  expect(x.service.received.map((r) => r.headers.authorization)).toEqual([`Bearer ${value}`, `Bearer ${value}`])
  const login = { name: '帳號', sites: ['www.example.com'], username: 'ann', password: 'password-1' }
  expect(await x.w.invoke(x.ann.session, 'secrets.save_my_login', { ...login, secretId: mine.id })).toMatchObject({
    error: { code: 'not_found' },
  })
  x.w.close()
})
