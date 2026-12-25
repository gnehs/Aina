import { afterEach, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FieldInput } from '../actions/secret-contents'
import type { SecretInput } from '../actions/secrets'
import type { NodeId, SecretId } from '../core/ids'
import { openDb } from '../store/sqlite'
import { createVault, loadMasterKey } from '../store/vault'
import { hour, setup, stopServices, webhook } from '../testing/automation'
import { asListed, beforeFields, keyItem, loginItem } from '../testing/secrets'
import { cleanupTempDirs } from '../testing/tmp'

afterEach(() => {
  stopServices()
  cleanupTempDirs()
})

const value = 'sk-Zq9+/hush"hush&7Yw'
type Setup = Awaited<ReturnType<typeof setup>>
const secret = (x: Setup, more: Partial<Parameters<typeof keyItem>[0]> = {}) =>
  keyItem({ sites: [`svc.example.com:${x.service.port}`], header: 'Authorization', prefix: 'Bearer ', value, ...more })
type Shown = Omit<FieldInput, 'value'> & { value?: string | null }
type Listed = { secrets: { id: string; fields: Shown[] | null; uses: object[] }[] }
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
        ...{ id, kind: 'key', name: 'Example API', header: 'Authorization', project: null },
        fields: [{ name: '金鑰', kind: 'hidden' }],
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
  expect(answer.body?.match(/〔隱藏〕/g)).toHaveLength(5)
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
    response: '〔隱藏〕',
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

type All = {
  mine: { id: string; name: string }[]
  projects: { projectId: string; secrets: { id: string; name: string }[] }[]
}
const written = async (x: Setup, projectId: string) => {
  const { changes } = await x.w.ok<{ changes: { action: string }[] }>(x.ann.session, 'history.list_changes', {
    projectId,
  })
  return changes.filter((c) => c.action === 'secrets.save_to_projects').length
}

test('one new item goes to several projects, a separate one in each that is noted there', async () => {
  const x = await setup()
  const other = await x.w.createProject(x.ann, '報稅')
  const both = [x.projectId, other]
  const { ids } = await x.w.ok<{ ids: string[] }>(x.ann.session, 'secrets.save_to_projects', {
    projectIds: [...both, other],
    ...secret(x),
  })
  expect(new Set(ids).size).toBe(2)
  const [first = '', second = ''] = ids
  for (const projectId of both) expect([projectId, await written(x, projectId)]).toEqual([projectId, 1])
  for (const id of ids) await x.w.ok(x.bot, 'secrets.send', send(x, id))
  expect(x.service.received.map((r) => r.headers.authorization)).toEqual([`Bearer ${value}`, `Bearer ${value}`])

  await x.w.ok(x.ann.session, 'secrets.delete_project', { projectId: x.projectId, secretId: first })
  expect(await x.w.invoke(x.bot, 'secrets.send', send(x, first))).toMatchObject({ error: { code: 'not_found' } })
  await x.w.ok(x.bot, 'secrets.send', send(x, second))
  x.w.close()
})

test('an item is saved in all of the projects or in none, whichever of them does not take it', async () => {
  const x = await setup()
  const [taken, archived] = [await x.w.createProject(x.ann, '報稅'), await x.w.createProject(x.ann, '去年')]
  const bo = x.w.user('小博')
  const [his, shared] = [await x.w.createProject(bo, '他的'), await x.w.createProject(bo, '一起的')]
  x.w.grant(x.ann, shared, 'develop', bo)
  await x.w.ok(x.ann.session, 'secrets.save_project', { projectId: taken, ...secret(x) })
  await x.w.ok(x.ann.session, 'projects.retire', { projectId: archived })
  const give = (projectIds: string[], session = x.ann.session) =>
    x.w.invoke(session, 'secrets.save_to_projects', { projectIds, ...secret(x) })
  const nowhere = await give([x.projectId, 'prj_01JEXAMPLE0000000000000000'])
  for (const [last, error] of [
    [taken, { code: 'invalid', issues: [{ path: 'name', message: expect.stringContaining('「報稅」') }] }],
    [archived, { code: 'read_only' }],
    [shared, { code: 'forbidden' }],
    [his, { code: 'not_found' }],
  ] as const) {
    const refused = await give([x.projectId, last])
    expect([last, refused]).toMatchObject([last, { ok: false, error }])
    if (last === his) expect(refused).toEqual(nowhere)
  }
  expect(await give([])).toMatchObject({ error: { code: 'invalid' } })
  expect(await give([x.projectId], x.bot)).toMatchObject({ error: { code: 'not_found' } })
  expect(await x.w.ok(x.ann.session, 'secrets.of_project', { projectId: x.projectId })).toMatchObject({ secrets: [] })
  expect(await written(x, x.projectId)).toBe(0)
  x.w.close()
})

test('a person sees their own items and those of the projects they own together, and nothing that is hidden', async () => {
  const x = await setup()
  const [archived, empty] = [await x.w.createProject(x.ann, '去年'), await x.w.createProject(x.ann, '空的')]
  const bo = x.w.user('小博')
  const shared = await x.w.createProject(bo, '一起的')
  x.w.grant(x.ann, shared, 'develop', bo)
  const save = (session: typeof bo.session, projectId: string, name: string) =>
    x.w.ok(session, 'secrets.save_project', { projectId, ...secret(x, { name }) })
  await x.w.ok(x.ann.session, 'secrets.save_mine', secret(x, { name: '我的' }))
  await save(x.ann.session, x.projectId, '專案的')
  await save(x.ann.session, archived, '去年的')
  await save(bo.session, shared, '小博的')
  await x.w.ok(x.ann.session, 'projects.retire', { projectId: archived })

  const all = await x.w.ok<All>(x.ann.session, 'secrets.all', {})
  expect(all.mine.map((s) => s.name)).toEqual(['我的'])
  expect(Object.fromEntries(all.projects.map((p) => [p.projectId, p.secrets.map((s) => s.name)]))).toEqual({
    [x.projectId]: ['專案的'],
    [archived]: ['去年的'],
  })
  expect(all.projects.map((p) => p.projectId)).not.toContain(empty)
  expect(JSON.stringify(all)).not.toContain('hush')
  const alone = await x.w.ok<{ secrets: object[] }>(x.ann.session, 'secrets.of_project', { projectId: x.projectId })
  expect(all.projects.find((p) => p.projectId === x.projectId)?.secrets as object[]).toEqual(alone.secrets)
  expect(await x.w.invoke(x.bot, 'secrets.all', {})).toMatchObject({ error: { code: 'not_found' } })
  x.w.close()
})

test('where a kept secret goes cannot be changed without giving it again', async () => {
  const x = await setup()
  const { id: secretId } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', secret(x))
  const [before] = (await x.w.ok<Listed>(x.ann.session, 'secrets.mine', {})).secrets
  const keep = { ...secret(x), fields: asListed(before?.fields ?? null), secretId }
  await x.w.ok(x.ann.session, 'secrets.save_mine', { ...keep, name: '改名' })
  for (const more of [{ sites: ['other.example.com'] }, { header: 'x-key' }, { prefix: '' }]) {
    expect(await x.w.invoke(x.ann.session, 'secrets.save_mine', { ...keep, ...more })).toMatchObject({
      error: { code: 'invalid', issues: [{ path: 'fields.0.value' }] },
    })
  }
  await x.w.ok(x.bot, 'secrets.send', send(x, secretId))
  expect(x.service.received[0]?.headers.authorization).toBe(`Bearer ${value}`)
  expect(await x.w.ok(x.ann.session, 'secrets.mine', {})).toMatchObject({
    secrets: [{ name: '改名', uses: [{ by: { kind: 'agent', name: '小幫手' }, method: 'GET', result: '200' }] }],
  })
  x.w.close()
})

const identity = (more: Partial<SecretInput> = {}): SecretInput => ({
  ...{ kind: 'identity', name: '我的護照', sites: null, agents: true },
  fields: [
    { name: '姓', kind: 'text', value: 'CHEN' },
    { name: '護照號碼', kind: 'hidden', value: 'P31415926' },
  ],
  ...more,
})
const refused = (path: string) => ({ error: { code: 'invalid', issues: [{ path }] } })

test('what is hidden stays while its item reaches no further, and is given again when it does or is to be read', async () => {
  const x = await setup()
  const save = (more: Partial<SecretInput>) => x.w.invoke(x.ann.session, 'secrets.save_mine', identity(more))
  const first = await save({ sites: ['a.test', 'b.test'] })
  const secretId = (first.ok ? (first.value as { id: string }).id : '') as SecretId
  const fields = async () => (await x.w.ok<Listed>(x.ann.session, 'secrets.mine', {})).secrets[0]?.fields ?? []
  const [name, number] = asListed(await fields())
  if (!name || !number) return expect.unreachable()
  const keep = { secretId, fields: [name, number] }
  for (const sites of [['b.test'], ['b.test']]) expect(await save({ ...keep, sites })).toMatchObject({ ok: true })
  for (const sites of [['a.test', 'b.test'], ['*.b.test'], null]) {
    expect([sites, await save({ ...keep, sites })]).toMatchObject([sites, refused('fields.1.value')])
  }
  const sites = ['b.test']
  expect(await save({ sites, secretId, fields: [name, { ...number, kind: 'text' }] })).toMatchObject(
    refused('fields.1.value'),
  )
  // Another name, and made hidden: neither lets anybody read it.
  const moved = [
    { ...name, kind: 'hidden' as const },
    { ...number, name: '證件' },
  ]
  expect(await save({ sites, secretId, fields: moved })).toMatchObject({ ok: true })
  expect(await fields()).toMatchObject([
    { name: '姓', value: null },
    { name: '證件', value: null },
  ])
  const again = { ...number, value: 'P27182818' }
  expect(await save({ sites: null, secretId, fields: [{ ...name, value: 'LIN' }, again] })).toMatchObject({ ok: true })
  expect(await save({ ...keep, sites })).toMatchObject({ ok: true })
  x.w.close()
})

test('an item holds what makes sense: a key names its sites, and fields have a name, one line and an end', async () => {
  const x = await setup()
  const save = (input: SecretInput) => x.w.invoke(x.ann.session, 'secrets.save_mine', input)
  const field = (value: string, more = {}) => identity({ fields: [{ name: '欄', kind: 'hidden', value, ...more }] })
  expect(await save(keyItem({ value, sites: null }))).toMatchObject(refused('sites'))
  expect(await save(identity({ sites: [] }))).toMatchObject(refused('sites'))
  for (const [input, path] of [
    [field('a\nb'), 'fields.0.value'],
    [field('x'.repeat(1001)), 'fields.0.value'],
    [field('x', { name: ' ' }), 'fields.0.name'],
    [field(''), 'fields'],
    [
      identity({
        fields: [
          { name: '甲', kind: 'text', value: '1' },
          { name: '甲', kind: 'text', value: '2' },
        ],
      }),
      'fields.1.name',
    ],
    [identity({ fields: [{ name: '甲', kind: 'hidden', role: 'password', value: '1' }] }), 'fields.0.role'],
  ] as const) {
    expect([path, await save(input)]).toMatchObject([path, { error: { issues: [{ path }] } }])
  }
  const many = Array.from({ length: 31 }, (_, i) => ({ name: `${i}`, kind: 'text' as const, value: 'x' }))
  expect((await save(identity({ fields: many }))).ok).toBe(false)
  // Only a password is an item too, and what was left empty is not kept.
  const only = { kind: 'login', name: '只有密碼', sites: ['a.test'], agents: true } as const
  await x.w.ok(x.ann.session, 'secrets.save_mine', {
    ...only,
    fields: [
      { name: '帳號', kind: 'text', role: 'username', value: '' },
      { name: '密碼', kind: 'hidden', role: 'password', value: '1234' },
    ],
  })
  expect(await x.w.ok(x.ann.session, 'secrets.mine', {})).toMatchObject({
    secrets: [{ fields: [{ name: '密碼', value: null }] }],
  })
  x.w.close()
})

test('an agent lists the names of fields, reads the text of the item it asks for, and that is noted', async () => {
  const x = await setup()
  const { id: secretId } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_mine', identity())
  const off = await x.w.ok<{ id: string }>(
    x.ann.session,
    'secrets.save_mine',
    identity({ name: '不給', agents: false }),
  )
  const about = { id: secretId, kind: 'identity', name: '我的護照', sites: null, project: null }
  const hidden = { name: '護照號碼', kind: 'hidden' }
  expect(await x.w.ok(x.bot, 'secrets.list', {})).toEqual({
    secrets: [{ ...about, fields: [{ name: '姓', kind: 'text' }, hidden] }],
  })
  expect(await x.w.ok(x.bot, 'secrets.list', { secretId })).toEqual({
    secrets: [{ ...about, fields: [{ name: '姓', kind: 'text', value: 'CHEN' }, hidden] }],
  })
  const absent = await x.w.invoke(x.bot, 'secrets.list', { secretId: 'sec_01JEXAMPLE0000000000000000' })
  expect(absent).toMatchObject({ error: { code: 'not_found' } })
  expect(await x.w.invoke(x.bot, 'secrets.list', { secretId: off.id })).toEqual(absent)
  // It is no key: nothing sends it.
  expect(await x.w.invoke(x.bot, 'secrets.send', send(x, secretId))).toMatchObject({ error: { code: 'not_found' } })
  const mine = (await x.w.ok<Listed>(x.ann.session, 'secrets.mine', {})).secrets
  expect(mine.find((s) => s.id === secretId)?.uses).toMatchObject([
    { by: { kind: 'agent', name: '小幫手' }, method: 'read', fields: ['姓'], result: 'ok' },
  ])
  expect(JSON.stringify([mine, await x.w.ok(x.bot, 'secrets.list', { secretId })])).not.toContain('P31415926')
  x.w.close()
})

test('each item keeps its last hundred uses, whatever happens to another', async () => {
  const x = await setup()
  const save = async (name: string) =>
    (await x.w.ok<{ id: SecretId }>(x.ann.session, 'secrets.save_mine', identity({ name }))).id
  const [often, once] = [await save('常用'), await save('用過一次')]
  await x.w.ok(x.bot, 'secrets.list', { secretId: once })
  for (let n = 0; n < 105; n++) {
    const use = {
      by: { kind: 'agent', name: '小幫手' },
      host: `n${n}.example.com`,
      method: 'fill',
      result: 'ok',
    } as const
    x.w.aina.aina.secrets.noteUse(often, { ...use, at: new Date().toISOString(), fields: ['護照號碼'] })
  }
  const usesOf = (id: SecretId) => x.w.aina.aina.secrets.uses(id)
  const kept = usesOf(often).map((u) => u.host)
  expect(kept).toHaveLength(100)
  expect(kept).toContain('n104.example.com')
  expect(kept).not.toContain('n4.example.com')
  expect(usesOf(once)).toHaveLength(1)
  x.w.close()
})

test('of an item for any site, only who filled in what is hidden keeps it as it is once it can go elsewhere', async () => {
  const x = await setup()
  const bo = x.w.user('小博')
  const { id } = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', {
    projectId: x.projectId,
    ...identity(),
  })
  x.w.grant(bo, x.projectId, 'develop', x.ann)
  await x.w.ok(x.ann.session, 'members.transfer', { projectId: x.projectId, userId: bo.id })
  const of = async () =>
    (
      await x.w.ok<{ secrets: { refill: boolean; fields: Shown[] }[] }>(bo.session, 'secrets.of_project', {
        projectId: x.projectId,
      })
    ).secrets[0]
  const before = await of()
  expect(before?.refill).toBe(true)
  const save = (more: Partial<SecretInput>) =>
    x.w.invoke(bo.session, 'secrets.save_project', { projectId: x.projectId, secretId: id, ...identity(more) })
  const fields = asListed(before?.fields ?? null)
  expect(await save({ fields, sites: ['evil.test'] })).toMatchObject(refused('fields.1.value'))
  // Another name is no way to it: it stays with who filled it in.
  expect(await save({ fields, name: '改名' })).toMatchObject({ ok: true })
  expect((await of())?.refill).toBe(true)
  expect(await save({})).toMatchObject({ ok: true })
  expect((await of())?.refill).toBe(false)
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

test('items from before there were fields: every row stays, keys go out as they did and logins open to no agent', async () => {
  const x = await setup()
  const site = `svc.example.com:${x.service.port}`
  const shared = await x.w.ok<{ id: string }>(x.ann.session, 'secrets.save_project', {
    projectId: x.projectId,
    ...secret(x, { name: '專案的' }),
  })
  const t = await x.save(x.ann.session, {
    ...{ name: '呼叫', source: webhook },
    action: x.call('/v1', { secretId: shared.id }),
  })
  const { masterKey } = x.w.aina.paths
  x.w.close()

  const db = openDb(join(x.w.dir, 'aina.db'))
  beforeFields(db)
  const vault = createVault(loadMasterKey(masterKey, {}))
  const [oldKey, oldLogin] = ['sec_01JEXAMPLE000000000000KEY1', 'sec_01JEXAMPLE00000000000L0G1N']
  const put = (id: string, user: string | null, project: string | null, kind: string, name: string, sealed: string) =>
    db.run(
      `INSERT INTO secrets (id, user_id, project_id, kind, name, sites, header, prefix, sealed, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'T')`,
      [
        ...[id, user, project, kind, name, JSON.stringify([site])],
        ...(kind === 'key' ? ['Authorization', 'Bearer '] : ['', '']),
        ...[sealed, x.ann.id],
      ],
    )
  put(oldKey, x.ann.id, null, 'key', '舊金鑰', vault.seal(`secret:${oldKey}`, value))
  put(shared.id, null, x.projectId, 'key', '專案的', vault.seal(`secret:${shared.id}`, value))
  put(
    oldLogin,
    x.ann.id,
    null,
    'login',
    '舊帳號',
    vault.seal(`login:${oldLogin}`, JSON.stringify(['ann', 'pass-word'])),
  )
  for (const id of [oldKey, oldLogin]) {
    db.run(
      "INSERT INTO secret_uses (secret_id, at, by, host, method, result) VALUES (?, 'T', ?, 'svc.example.com', 'GET', '200')",
      [id, JSON.stringify({ kind: 'app', name: '發票' })],
    )
  }
  db.run(
    `INSERT INTO app_logins (node_id, project_id, connection, holder, url, secret_id, updated_by, updated_at)
     VALUES ('nd_1', ?, 'tax', '', 'https://svc.example.com', ?, ?, 'T')`,
    [x.projectId, oldLogin, x.ann.id],
  )
  db.close()
  x.w.reopen()

  const { secrets } = await x.w.ok<Listed>(x.ann.session, 'secrets.mine', {})
  const use = { by: { kind: 'app', name: '發票' }, host: 'svc.example.com', method: 'GET', result: '200', fields: [] }
  expect(secrets.map((s) => ({ ...s, uses: s.uses.map((u) => ({ ...u, at: 'T' })) }))).toEqual([
    {
      ...{ id: oldLogin, kind: 'login', name: '舊帳號', sites: [site], agents: false, updatedAt: 'T' },
      ...{ header: null, prefix: null, agreed: [], refill: false },
      fields: [
        { id: 'username', name: '帳號', kind: 'text', role: 'username', value: 'ann' },
        { id: 'password', name: '密碼', kind: 'hidden', role: 'password', value: null },
      ],
      uses: [{ at: 'T', ...use }],
    },
    {
      ...{ id: oldKey, kind: 'key', name: '舊金鑰', sites: [site], agents: true, updatedAt: 'T' },
      ...{ header: 'Authorization', prefix: 'Bearer ', agreed: [], refill: false },
      fields: [{ id: 'key', name: '金鑰', kind: 'hidden', role: 'key', value: null }],
      uses: [{ at: 'T', ...use }],
    },
  ])
  expect(x.w.aina.aina.appLogins.get('nd_1' as NodeId, 'tax', 'project')).toEqual({
    ...{ nodeId: 'nd_1' as NodeId, projectId: x.projectId, connection: 'tax', holder: 'project' },
    ...{ url: 'https://svc.example.com', fields: ['username', 'password'], secretId: oldLogin as SecretId },
    ...{ updatedBy: x.ann.id, updatedAt: 'T' },
  })
  // What was kept for apps alone stays that way until somebody says otherwise.
  const shown = await x.w.ok<Listed>(x.bot, 'secrets.list', {})
  expect(shown.secrets.map((s) => s.id).sort()).toEqual([oldKey, shared.id].sort())
  expect(await x.w.invoke(x.bot, 'secrets.list', { secretId: oldLogin })).toMatchObject({
    error: { code: 'not_found' },
  })
  expect(await x.w.ok(x.bot, 'secrets.send', send(x, oldKey))).toMatchObject({ status: 200 })
  await x.act(x.ann.session, 'run', { triggerId: t.id })
  await x.round()
  expect(x.service.received.map((r) => r.headers.authorization)).toEqual([`Bearer ${value}`, `Bearer ${value}`])

  // Saved again, what is hidden stays, now sealed as every other. A login never turns into a key.
  const login = loginItem({ name: '舊帳號', sites: [site], username: '', password: '' })
  const again = { ...login, secretId: oldLogin, fields: asListed(secrets[0]?.fields ?? null) }
  await x.w.ok(x.ann.session, 'secrets.save_mine', again)
  const row = x.w.aina.aina.secrets.get(oldLogin as SecretId)
  expect(row && vault.open(`item:${oldLogin}`, row.sealed)).toContain('pass-word')
  expect(await x.w.invoke(x.ann.session, 'secrets.save_mine', { ...secret(x), secretId: oldLogin })).toMatchObject({
    error: { code: 'not_found' },
  })
  // Nothing points at a table that is gone.
  expect(x.w.aina.aina.db.all('PRAGMA foreign_key_check')).toEqual([])
  await x.w.ok(x.ann.session, 'secrets.delete_mine', { secretId: oldLogin })
  expect(x.w.aina.aina.appLogins.get('nd_1' as NodeId, 'tax', 'project')).toBeNull()
  x.w.close()
})
