import { afterEach, expect, test } from 'bun:test'
import { issueLink } from '../auth/logins'
import { browser, site } from '../testing/browser'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

const adminActions: [string, Record<string, unknown>][] = [
  ['admin.list_users', {}],
  ['admin.create_invite', { username: null, isAdmin: true }],
  ['admin.revoke_invite', { inviteId: 'inv_01J00000000000000000000000' }],
  ['admin.revoke_reset_link', { linkId: 'lnk_01J00000000000000000000000' }],
  ['admin.create_reset_link', { userId: 'usr_01J00000000000000000000000' }],
  ['admin.set_disabled', { userId: 'usr_01J00000000000000000000000', disabled: true }],
  ['admin.set_admin', { userId: 'usr_01J00000000000000000000000', isAdmin: true }],
  ['admin.settings', {}],
  ['admin.update_settings', { passwordLogin: false }],
  ['admin.sso', {}],
  ['admin.set_sso_only', { only: true }],
  ['admin.issue_scim_token', {}],
  ['admin.revoke_scim_token', {}],
  ['admin.list_open_addresses', {}],
  ['admin.open_address', { host: '192.168.1.20', ports: [], browser: true, terminal: true, automation: true }],
  [
    'admin.set_address_use',
    { addressId: 'adr_01J00000000000000000000000', browser: true, terminal: true, automation: true },
  ],
  ['admin.close_address', { addressId: 'adr_01J00000000000000000000000' }],
]

test('to anyone but an admin, every admin action answers like an action that does not exist', async () => {
  const w = createWorld()
  w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const ghost = await w.http(ann.session, 'admin.no_such_action', {})
  for (const [name, input] of adminActions) {
    expect(await w.http(ann.session, name, input)).toEqual(ghost)
  }
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const mcp = await w.mcp(agent)
  expect((await mcp.tools()).filter((t) => t.includes('admin') || t.includes('invite'))).toEqual([])
  await mcp.close()
  expect(w.aina.aina.setting('password_login')).toBe('on')
  w.close()
})

test('disabling someone ends their browser and their agent token on the next request; enabling lets them back', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  const ann = w.user('小安', { username: 'ann' })
  const b = browser(w)
  await b.redeem(`/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`)
  const token = w.agentToken(w.agent(ann, 'Rakazo'))
  const bearer = () =>
    b.app.request(`${site}/api/actions/projects.list`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}',
    })
  expect((await b.action('projects.list')).status).toBe(200)
  expect((await bearer()).status).toBe(200)

  await w.ok(root.session, 'admin.set_disabled', { userId: ann.id, disabled: true })
  expect((await b.action('projects.list')).status).toBe(401)
  expect((await bearer()).status).toBe(401)
  expect(await w.ok(root.session, 'admin.list_users', {})).toMatchObject({
    users: [{ username: 'user1' }, { username: 'ann', disabled: true }],
  })
  expect(await w.invoke(root.session, 'admin.create_reset_link', { userId: ann.id })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })

  await w.ok(root.session, 'admin.set_disabled', { userId: ann.id, disabled: false })
  expect((await bearer()).status).toBe(200)
  // Their browser logins were ended when they were disabled; they log in again.
  expect((await b.action('projects.list')).status).toBe(401)
  w.close()
})

test('an admin cannot disable themselves, and the last admin cannot be demoted', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  expect(await w.invoke(root.session, 'admin.set_disabled', { userId: root.id, disabled: true })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await w.invoke(root.session, 'admin.set_admin', { userId: root.id, isAdmin: false })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  await w.ok(root.session, 'admin.set_admin', { userId: ann.id, isAdmin: true })
  await w.ok(ann.session, 'admin.set_admin', { userId: root.id, isAdmin: false })
  expect(await w.invoke(ann.session, 'admin.set_admin', { userId: ann.id, isAdmin: false })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await w.invoke(root.session, 'admin.list_users', {})).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  w.close()
})

test('being an admin shows no project content: the account list has no project names and projects stay not_found', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const secret = await w.createProject(ann, '薪資機密專案')
  await w.ok(ann.session, 'tree.create_node', {
    projectId: secret,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '薪資機密文件',
  })

  for (const [name, input] of adminActions) {
    const r = await w.http(root.session, name, { ...input, ...(input.userId ? { userId: ann.id } : {}) })
    expect(r.body).not.toContain('薪資機密')
  }
  expect(await w.http(root.session, 'projects.get', { projectId: secret })).toEqual(
    await w.http(root.session, 'projects.get', { projectId: w.unknownProjectId() }),
  )
  const found = await w.ok<{ hits: unknown[] }>(root.session, 'search.query', { query: '薪資機密' })
  expect(found.hits).toEqual([])
  w.close()
})

test('invites list until used or revoked; an invite cannot name a taken account', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true, username: 'root' })
  expect(await w.invoke(root.session, 'admin.create_invite', { username: 'root', isAdmin: false })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  const made = await w.ok<{ path: string; expiresAt: string }>(root.session, 'admin.create_invite', {
    username: 'bob',
    isAdmin: false,
  })
  expect(made.path).toMatch(/^\/auth\/invite\/[A-Za-z0-9_-]{43}$/)
  const listed = await w.ok<{ invites: { id: string; username: string | null }[] }>(
    root.session,
    'admin.list_users',
    {},
  )
  expect(listed.invites.map((i) => i.username)).toEqual(['bob'])
  await w.ok(root.session, 'admin.revoke_invite', { inviteId: listed.invites[0]?.id })
  expect(await w.ok(root.session, 'admin.list_users', {})).toMatchObject({ invites: [] })
  expect((await browser(w).open(made.path)).status).toBe(404)
  w.close()
})

test('addresses inside the network: none at first, checked as they are written, and never changed once listed', async () => {
  const w = createWorld()
  const root = w.user('管理員', { admin: true })
  type Listed = { addresses: { id: string; host: string; ports: number[]; browser: boolean; terminal: boolean }[] }
  const open = (host: string, ports: number[] = []) =>
    w.invoke(root.session, 'admin.open_address', { host, ports, browser: true, terminal: false, automation: false })
  expect(await w.ok<Listed>(root.session, 'admin.list_open_addresses', {})).toEqual({ addresses: [] })

  for (const host of ['127.0.0.1', '169.254.169.254', 'localhost', '8.8.8.8', '0.0.0.0/0', 'http://nas/', '']) {
    expect(await open(host)).toMatchObject({ ok: false, error: { code: 'invalid' } })
  }
  expect(await open('NAS.lan', [443, 80, 443])).toMatchObject({ ok: true })
  expect(await open('nas.lan', [80, 443])).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  const [nas] = (await w.ok<Listed>(root.session, 'admin.list_open_addresses', {})).addresses
  expect(nas).toMatchObject({ host: 'nas.lan', ports: [80, 443], browser: true, terminal: false, automation: false })

  const both = { addressId: nas?.id, browser: true, terminal: true, automation: true }
  const changed = await w.ok<Listed>(root.session, 'admin.set_address_use', both)
  expect(changed.addresses[0]).toMatchObject({ host: 'nas.lan', terminal: true })
  expect(await w.ok<Listed>(root.session, 'admin.close_address', { addressId: nas?.id })).toEqual({ addresses: [] })
  w.close()
})
