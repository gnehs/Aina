import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld, type TestUser, type World } from './testing/world'

/**
 * Every list breaks ties in its time column by id. Here everything is made in one frozen millisecond,
 * so the order comes from the ids alone and must still be the order things were made in.
 */
afterEach(() => {
  setSystemTime()
  cleanupTempDirs()
})

const frozen = () => setSystemTime(new Date('2026-06-01T09:00:00.000Z'))
const count = 6
const names = Array.from({ length: count }, (_, i) => `item${i + 1}`)

async function admin(): Promise<{ w: World; root: TestUser }> {
  const w = createWorld()
  frozen()
  return { w, root: w.user('管理員', { admin: true, username: 'root' }) }
}

test('accounts made in the same millisecond list in the order they were made', async () => {
  const { w, root } = await admin()
  for (const n of names) w.user(n, { username: n })
  const { users } = await w.ok<{ users: { username: string }[] }>(root.session, 'admin.list_users', {})
  expect(users.map((u) => u.username)).toEqual(['root', ...names])
  w.close()
})

test('invites made in the same millisecond list newest first', async () => {
  const { w, root } = await admin()
  for (const n of names) await w.ok(root.session, 'admin.create_invite', { username: n, isAdmin: false })
  const { invites } = await w.ok<{ invites: { username: string }[] }>(root.session, 'admin.list_users', {})
  expect(invites.map((i) => i.username)).toEqual([...names].reverse())
  w.close()
})

test('reset links made in the same millisecond list newest first', async () => {
  const { w, root } = await admin()
  for (const n of names) {
    const u = w.user(n, { username: n })
    await w.ok(root.session, 'admin.create_reset_link', { userId: u.id })
  }
  const { resetLinks } = await w.ok<{ resetLinks: { username: string }[] }>(root.session, 'admin.list_users', {})
  expect(resetLinks.map((l) => l.username)).toEqual([...names].reverse())
  w.close()
})

test('projects made in the same millisecond list in the order they were made', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  for (const n of names) await w.createProject(ann, n)
  const { projects } = await w.ok<{ projects: { name: string }[] }>(ann.session, 'projects.list', {})
  expect(projects.map((p) => p.name).slice(1)).toEqual(names)
  w.close()
})

test('members added in the same millisecond list in the order they were added', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann, '共用')
  // Accounts made in reverse, so the members' own ids do not already give the order.
  const people = [...names].reverse().map((n) => w.user(n, { username: n }))
  for (const n of names) await w.ok(ann.session, 'members.add', { projectId, username: n, role: 'use' })
  const { members } = await w.ok<{ members: { userId: string }[] }>(ann.session, 'members.list', { projectId })
  const byName = new Map(people.map((p) => [p.id as string, names[count - 1 - people.indexOf(p)]]))
  expect(members.map((m) => byName.get(m.userId))).toEqual(names)
  w.close()
})

test('agents made in the same millisecond list in the order they were made', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  for (const n of names) await w.ok(ann.session, 'agents.create', { name: n, canCreateProjects: false })
  const { agents } = await w.ok<{ agents: { name: string }[] }>(ann.session, 'agents.list', {})
  expect(agents.map((a) => a.name)).toEqual(names)
  w.close()
})

test('tokens issued in the same millisecond list newest first', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const { id: agentId } = await w.ok<{ id: string }>(ann.session, 'agents.create', {
    name: 'Rakazo',
    canCreateProjects: false,
  })
  for (const n of names) {
    await w.ok(ann.session, 'agents.issue_token', { agentId, name: n, projects: 'all', expiresAt: null })
  }
  const { agents } = await w.ok<{ agents: { tokens: { name: string }[] }[] }>(ann.session, 'agents.list', {})
  expect(agents[0]?.tokens.map((t) => t.name)).toEqual([...names].reverse())
  w.close()
})

test('logins started in the same millisecond list newest first', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const ips = names.map((_, i) => `192.0.2.${i + 1}`)
  for (const ip of ips) w.login(ann.id, { userAgent: 'test', ip, devices: [] })
  const { logins } = await w.ok<{ logins: { ip: string | null }[] }>(ann.session, 'account.list_logins', {})
  // The session's own login was started first, by w.user().
  expect(logins.map((l) => l.ip)).toEqual([...[...ips].reverse(), null])
  w.close()
})

test('restore points made in the same millisecond list newest first', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann, '時光機')
  for (const n of names) await w.ok(ann.session, 'timemachine.create_restore_point', { projectId, name: n })
  const { points } = await w.ok<{ points: { name: string | null }[] }>(ann.session, 'timemachine.list_restore_points', {
    projectId,
  })
  expect(points.map((p) => p.name).filter((n) => n !== null && names.includes(n))).toEqual([...names].reverse())
  w.close()
})

test('changes made in the same millisecond list newest first', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann, '紀錄')
  for (const [i, n] of names.entries()) {
    await w.ok(ann.session, 'tree.create_node', { projectId, basis: i, parentId: null, kind: 'doc', title: n })
  }
  const { changes } = await w.ok<{ changes: { summary: string }[] }>(ann.session, 'history.list_changes', {
    projectId,
  })
  const titles = changes.map((c) => names.find((n) => JSON.stringify(c).includes(n)))
  expect(titles).toEqual([...names].reverse())
  w.close()
})

test('events in the same millisecond, which leave the project clock where it was, list newest first', async () => {
  const w = createWorld()
  frozen()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann, '紀錄')
  for (const n of names) await w.ok(ann.session, 'projects.rename', { projectId, name: n, ignoreSimilar: true })
  const { changes } = await w.ok<{ changes: { action: string; detail: { to?: string } | null }[] }>(
    ann.session,
    'history.list_changes',
    { projectId },
  )
  const renamed = changes.filter((c) => c.action === 'projects.rename').map((c) => c.detail?.to)
  expect(renamed).toEqual([...names].reverse())
  w.close()
})
