import { afterEach, expect, test } from 'bun:test'
import { writePng } from '../account/avatar/png'
import { scopeOf } from '../core/apps'
import { avatarPolicy } from '../core/avatar'
import type { NodeId } from '../core/ids'
import { text } from '../core/text'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const plain = (r: number, g: number, b: number) =>
  writePng(
    256,
    new Uint8Array(256 * 256 * 4).map((_, i) => [r, g, b, 255][i % 4] ?? 0),
  )
const cropped = (r = 200, g = 80, b = 40) => plain(r, g, b).toString('base64')

type Me = { image?: string; displayName: string }
const setOwn = (w: World, who: TestUser, image: string | null) => w.ok<Me>(who.session, 'account.set_avatar', { image })
const own = async (w: World, who: TestUser) => (await w.ok<Me>(who.session, 'account.me', {})).image

/** 小安 shares a project with 小明; 小安's agent Rakazo works in it. 路人 shares nothing with them. */
async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const ming = w.user('小明')
  const stranger = w.user('路人')
  const project = await w.createProject(ann)
  w.grant(ming, project, 'use', ann)
  const agent = w.agent(ann, 'Rakazo')
  const session = w.agentSession(agent)
  const seenAs = (who: TestUser) => filesClient(w, who, project).request
  const upload = (content: Uint8Array) => filesClient(w, ann, project).upload('頭貼.png', content)
  const setAgents = async (color: [number, number, number]) => {
    const { id: fileId } = await upload(plain(...color))
    await w.ok(session, 'account.set_agent_avatar', { image: { projectId: project, fileId }, reason: '換頭貼' })
  }
  return { w, ann, ming, stranger, project, agent, session, seenAs, upload, setAgents }
}

test('a person sets a picture, which is kept as a new WebP that no page can run', async () => {
  const { w, ann, seenAs } = await setup()
  const { image } = await setOwn(w, ann, cropped())
  const res = await seenAs(ann)(image ?? '')
  expect(res.status).toBe(200)
  expect(Object.fromEntries(res.headers)).toMatchObject({
    'content-type': 'image/webp',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; frame-ancestors 'self'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    'cache-control': 'private, max-age=31536000, immutable',
  })
  const size = await new Bun.Image(await res.bytes()).metadata()
  expect(size).toMatchObject({ width: 256, height: 256, format: 'webp' })

  // Another picture has another address, and the old one leads nowhere.
  const next = await setOwn(w, ann, cropped(10, 20, 200))
  expect(next.image).not.toBe(image)
  expect((await seenAs(ann)(image ?? '')).status).toBe(404)
  expect(await setOwn(w, ann, null)).not.toHaveProperty('image')
  expect((await seenAs(ann)(next.image ?? '')).status).toBe(404)
  w.close()
})

test('what cannot be opened changes nothing and is not kept', async () => {
  const { w, ann } = await setup()
  const { image } = await setOwn(w, ann, cropped())
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
  expect(await w.invoke(ann.session, 'account.set_avatar', { image: svg })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed', message: text.avatars.unreadable.format },
  })
  const heavy = 'A'.repeat(Math.ceil(avatarPolicy.maxCroppedBytes / 3) * 4 + 4)
  expect(await w.invoke(ann.session, 'account.set_avatar', { image: heavy })).toMatchObject({
    error: { code: 'invalid' },
  })
  expect(await own(w, ann)).toBe(image)
  w.close()
})

test('only those who see the person or the agent get the picture; for others there is none', async () => {
  const { w, ann, ming, stranger, agent, session, seenAs, setAgents } = await setup()
  await setAgents([20, 160, 90])
  const mine = (await setOwn(w, ann, cropped())).image ?? ''
  const { agents } = await w.ok<{ agents: { image?: string }[] }>(ann.session, 'agents.list', {})
  const agents1 = agents[0]?.image ?? ''
  expect(agents1).toContain(agent.id)

  for (const image of [mine, agents1]) {
    expect((await seenAs(ming)(image)).status).toBe(200)
    const refused = await seenAs(stranger)(image)
    const madeUp = await seenAs(stranger)(`/api/avatars/${stranger.id}/${'0'.repeat(64)}`)
    expect([refused.status, await refused.text()]).toEqual([404, await madeUp.text()])
    // Someone with a link has no login, and neither has curl.
    expect((await w.aina.http().request(`http://localhost:3000${image}`)).status).toBe(401)
  }
  // An app acts in the name of whoever opened it, and an agent for its person. Neither gets a picture.
  const { avatars } = w.aina.services.account
  const [, , , of = '', hash = ''] = mine.split('/')
  expect(avatars.serve(ann.session, of, hash)).not.toBeNull()
  expect(avatars.serve(session, of, hash)).toBeNull()
  const page = { id: 'nd_1' as NodeId, title: '小工具' }
  const app = scopeOf(w.unknownProjectId(), page, { read: [], write: [], files: false }, false)
  expect(avatars.serve({ ...ann.session, app }, of, hash)).toBeNull()

  // The person leaves, and the pictures go with the project.
  await w.ok(ming.session, 'members.leave', { projectId: await onlyProject(w, ming) })
  expect((await seenAs(ming)(mine)).status).toBe(404)
  expect((await seenAs(ming)(agents1)).status).toBe(404)
  w.close()
})
const onlyProject = async (w: World, who: TestUser) => {
  const { projects } = await w.ok<{ projects: { id: string }[] }>(who.session, 'projects.list', {})
  return projects[0]?.id
}

test('a picture comes with every name a person is shown, and with none an agent is', async () => {
  const { w, ann, ming, project, agent, session, setAgents } = await setup()
  await setAgents([20, 160, 90])
  const image = await own(w, ann).then(async (none) => {
    expect(none).toBeUndefined()
    return (await setOwn(w, ann, cropped())).image
  })
  await w.ok(session, 'timemachine.create_restore_point', { projectId: project, reason: '先存一份' })
  const { agents } = await w.ok<{ agents: { image?: string }[] }>(ann.session, 'agents.list', {})
  const agents1 = agents[0]?.image

  const listing = await w.ok(ming.session, 'members.list', { projectId: project })
  expect(listing).toMatchObject({
    owner: { userId: ann.id, image },
    agents: [{ agentId: agent.id, image: agents1, owner: { image } }],
  })
  const points = await w.ok<{ points: unknown[] }>(ming.session, 'timemachine.list_restore_points', {
    projectId: project,
  })
  expect(points.points[0]).toMatchObject({ by: { agentId: agent.id, image: agents1, onBehalfOf: { image } } })
  const history = await w.ok<{ changes: { actor: unknown }[] }>(ming.session, 'history.list_changes', {
    projectId: project,
  })
  expect(history.changes.some((c) => (c.actor as { image?: string }).image === image)).toBe(true)

  for (const action of ['timemachine.list_restore_points', 'history.list_changes', 'files.list']) {
    expect(JSON.stringify(await w.ok(session, action, { projectId: project }))).not.toContain('/api/avatars/')
  }
  expect(JSON.stringify(await w.ok(session, 'projects.list', {}))).not.toContain('/api/avatars/')
  w.close()
})

test('an agent changes its own picture with one tool and reaches no other', async () => {
  const { w, ann, ming, project, agent, session, upload, setAgents } = await setup()
  await setOwn(w, ann, cropped())
  const mine = await own(w, ann)
  const mcp = await w.mcp(session)
  expect((await mcp.tools()).filter((t) => t.includes('avatar'))).toEqual(['set_avatar'])
  await mcp.close()
  await setAgents([20, 160, 90])
  expect(await own(w, ann)).toBe(mine)
  expect(await w.invoke(session, 'account.set_avatar', { image: null, reason: '試' })).toMatchObject({ ok: false })
  expect(await own(w, ann)).toBe(mine)

  // A file it cannot reach is the same as none.
  const elsewhere = await w.createProject(ming, '小明的')
  const { id: fileId } = await filesClient(w, ming, elsewhere).upload('a.png', plain(1, 2, 3))
  const set = (image: unknown) => w.invoke(session, 'account.set_agent_avatar', { image, reason: '換頭貼' })
  const hidden = await set({ projectId: elsewhere, fileId })
  expect(hidden).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(await set({ projectId: w.unknownProjectId(), fileId })).toEqual(hidden)
  const page = await upload(Buffer.from('<!doctype html><script>1</script>'))
  expect(await set({ projectId: project, fileId: page.id })).toMatchObject({
    error: { message: text.avatars.unreadable.format },
  })

  // Its person takes it away; someone else in the project cannot.
  const remove = (who: TestUser) => w.invoke(who.session, 'agents.remove_avatar', { agentId: agent.id })
  expect(await remove(ming)).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(w.aina.aina.avatars.seenBy(ann.id).has(agent.id)).toBe(true)
  expect(await remove(ann)).toMatchObject({ ok: true })
  expect(w.aina.aina.avatars.seenBy(ann.id).has(agent.id)).toBe(false)
  w.close()
})

test('the picture goes when the agent or the account does', async () => {
  const { w, ann, agent, setAgents } = await setup()
  const kept = () => w.aina.aina.db.all<{ hash: string }>('SELECT hash FROM avatars')
  await setAgents([20, 160, 90])
  expect(kept()).toHaveLength(1)
  await w.ok(ann.session, 'agents.revoke', { agentId: agent.id })
  expect(kept()).toEqual([])
  const gone = w.user('要刪的人')
  await setOwn(w, gone, cropped())
  // No action deletes an account yet. Whichever will takes the row, and the picture goes with it.
  w.aina.aina.db.run('DELETE FROM logins WHERE user_id = ?', [gone.id])
  w.aina.aina.db.run('DELETE FROM users WHERE id = ?', [gone.id])
  expect(kept()).toEqual([])
  w.close()
})

test('changing it again and again is stopped, for that one only', async () => {
  const { w, ann, ming } = await setup()
  const tries = await Promise.all(
    Array.from({ length: 11 }, () => w.invoke(ann.session, 'account.set_avatar', { image: cropped() })),
  )
  expect(tries.filter((r) => r.ok)).toHaveLength(10)
  expect(tries.find((r) => !r.ok)).toMatchObject({ error: { message: text.avatars.tooOften(6) } })
  // Taking it away is always possible.
  await setOwn(w, ann, null)
  await setOwn(w, ming, cropped())
  w.close()
})
