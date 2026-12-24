import { afterEach, expect, test } from 'bun:test'
import { granteeOf } from '../core/actor'
import { scopeOf } from '../core/apps'
import { avatarPolicy } from '../core/avatar'
import type { NodeId } from '../core/ids'
import { readPng, writePng } from '../core/png'
import { text } from '../core/text'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'
import { receiveAvatar } from './avatar-upload'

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
async function setup(options: Parameters<typeof createWorld>[1] = {}) {
  const w = createWorld(undefined, options)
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

test('a person’s picture is for anyone signed in, an agent’s for those who share a project with its person', async () => {
  const { w, ann, ming, stranger, agent, session, seenAs, setAgents } = await setup()
  await setAgents([20, 160, 90])
  const mine = (await setOwn(w, ann, cropped())).image ?? ''
  const { agents } = await w.ok<{ agents: { image?: string }[] }>(ann.session, 'agents.list', {})
  const agents1 = agents[0]?.image ?? ''
  expect(agents1).toContain(agent.id)

  expect((await seenAs(ming)(agents1)).status).toBe(200)
  const refused = await seenAs(stranger)(agents1)
  const madeUp = await seenAs(stranger)(`/api/avatars/${stranger.id}/${'0'.repeat(64)}`)
  expect([refused.status, await refused.text()]).toEqual([404, await madeUp.text()])
  // Whoever signs in can find anyone to add them to a project, and is shown who they are (docs/decisions/60).
  for (const image of [mine, agents1]) {
    expect((await seenAs(ming)(image)).status).toBe(200)
    // Someone with a link has no login, and neither has curl.
    expect((await w.aina.http().request(`http://localhost:3000${image}`)).status).toBe(401)
  }
  // An app acts in the name of whoever opened it, and an agent for its person. Neither gets a picture.
  const { avatars } = w.aina.services.account
  const [, , , of = '', hash = ''] = mine.split('/')
  expect(avatars.serve(ann.session, of, hash)).not.toBeNull()
  expect(avatars.serve(session, of, hash)).toBeNull()
  const page = { id: 'nd_1' as NodeId, title: '小工具' }
  const app = scopeOf(w.unknownProjectId(), page, { read: [], write: [], files: false, sites: [] }, false)
  expect(avatars.serve({ ...ann.session, app }, of, hash)).toBeNull()

  // The person leaves, and the pictures go with the project.
  await w.ok(ming.session, 'members.leave', { projectId: await onlyProject(w, ming) })
  expect((await seenAs(ming)(mine)).status).toBe(200)
  expect((await seenAs(ming)(agents1)).status).toBe(404)
  // A turned-off account is nobody to add: only those who already work with it still see it.
  w.aina.aina.disableUser(ann.id)
  expect((await seenAs(stranger)(mine)).status).toBe(404)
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
  expect(agents1).toStartWith('/api/avatars/')

  const listing = await w.ok(ming.session, 'members.list', { projectId: project })
  expect(listing).toMatchObject({ owner: { userId: ann.id, image } })
  const points = await w.ok<{ points: unknown[] }>(ming.session, 'timemachine.list_restore_points', {
    projectId: project,
  })
  expect(points.points[0]).toMatchObject({ by: { agentId: agent.id, image: agents1, onBehalfOf: { image } } })
  const history = await w.ok<{ changes: { actor: unknown }[] }>(ming.session, 'history.read_changes', {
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

/** An agent with two personas behind it, and addresses for their pictures. */
async function sharedConnection(options: Parameters<typeof createWorld>[1] = {}) {
  const s = await setup(options)
  const as = async (name: string) =>
    (await s.w.ok<{ id: string }>(s.session, 'account.introduce', { name, reason: '登記' })).id
  const [bookkeeper, traveller] = [await as('記帳絲揪'), await as('旅遊絲揪')]
  const link = async (who: string, session = s.session) =>
    (
      await s.w.ok<{ url: string }>(session, 'account.set_agent_avatar', {
        image: 'upload',
        as: who,
        reason: '換頭貼',
      })
    ).url
  /** No cookie, no Origin, no token: what curl sends. */
  const put = async (url: string, body: Uint8Array | ReadableStream<Uint8Array>) => {
    const res = await s.w.aina.http().request(url, { method: 'PUT', body })
    return { status: res.status, body: await res.text() }
  }
  const hashes = () => {
    const rows = s.w.aina.aina.db.all<{ id: string; hash: string }>(
      'SELECT coalesce(user_id, agent_id, persona_id) AS id, hash FROM avatars ORDER BY id',
    )
    return Object.fromEntries(rows.map((r) => [r.id, r.hash]))
  }
  return { ...s, bookkeeper, traveller, link, put, hashes }
}

test('a one-time address takes one picture, for whoever asked for it, into no project', async () => {
  const { w, ann, project, bookkeeper, link, put, hashes } = await sharedConnection()
  const url = await link('記帳絲揪')
  expect((await put(url, plain(20, 160, 90))).status).toBe(200)
  expect(Object.keys(hashes())).toEqual([bookkeeper])
  expect((await filesClient(w, ann, project).list()).total).toBe(0)

  // Used once. A second use and a made-up address answer alike.
  const again = await put(url, plain(1, 2, 3))
  expect(again).toEqual(await put(`${url.slice(0, -4)}AAAA`, plain(1, 2, 3)))
  expect(again.status).toBe(404)

  // Two at once: one of them is the use.
  const next = await link('記帳絲揪')
  const both = await Promise.all([put(next, plain(200, 0, 0)), put(next, plain(0, 0, 200))])
  expect(both.map((r) => r.status).sort()).toEqual([200, 404])

  // Asking again ends the one before.
  const older = await link('記帳絲揪')
  await link('記帳絲揪')
  expect((await put(older, plain(1, 2, 3))).status).toBe(404)
  w.close()
})

test('an address that may no longer be used, or what cannot be an avatar, leaves the picture as it was', async () => {
  let at = Date.now()
  const { w, ann, agent, session, traveller, link, put, hashes } = await sharedConnection({ now: () => new Date(at) })
  expect((await put(await link('旅遊絲揪'), plain(20, 160, 90))).status).toBe(200)
  const kept = hashes()

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')
  expect((await put(await link('旅遊絲揪'), svg)).status).toBe(409)
  expect((await put(await link('旅遊絲揪'), new Uint8Array(avatarPolicy.maxFileBytes + 1))).status).toBe(413)
  const late = await link('旅遊絲揪')
  at += avatarPolicy.linkMs + 1
  expect((await put(late, plain(1, 2, 3))).status).toBe(404)
  expect(hashes()).toEqual(kept)

  // The token is revoked while the picture is on its way.
  const own = w.agentSession(agent)
  const byToken = await link('旅遊絲揪', own)
  const grantee = granteeOf(own)
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      await w.ok(ann.session, 'agents.revoke_token', {
        tokenId: grantee && 'tokenId' in grantee ? grantee.tokenId : '',
      })
      c.enqueue(new Uint8Array(plain(1, 2, 3)))
      c.close()
    },
  })
  expect((await put(byToken, body)).status).toBe(404)
  expect(hashes()).toEqual(kept)

  const forGone = await link('旅遊絲揪')
  await w.ok(ann.session, 'agents.remove_persona', { personaId: traveller })
  expect((await put(forGone, plain(1, 2, 3))).status).toBe(404)
  // The same name again is another one, which the old address does not reach.
  await w.ok(session, 'account.introduce', { name: '旅遊絲揪', reason: '回來' })
  expect((await put(forGone, plain(1, 2, 3))).status).toBe(404)

  const ofRevoked = await link('旅遊絲揪')
  await w.ok(ann.session, 'agents.revoke', { agentId: agent.id })
  expect((await put(ofRevoked, plain(1, 2, 3))).status).toBe(404)
  expect(hashes()).toEqual({})
  w.close()
})

test('pictures sent to such addresses are counted like any other change of avatar', async () => {
  const { w, link, put, hashes } = await sharedConnection()
  const statuses: number[] = []
  for (let i = 0; i < 10; i++) statuses.push((await put(await link('記帳絲揪'), plain(i, 0, 0))).status)
  const kept = hashes()
  statuses.push((await put(await link('記帳絲揪'), plain(200, 0, 0))).status)
  expect(statuses).toEqual([...Array(10).fill(200), 409])
  expect(hashes()).toEqual(kept)
  w.close()
})

test('a picture still on its way does not replace a newer one, or bring back one taken away', async () => {
  const { w, ann, agent, session, project, bookkeeper, traveller, link, put, hashes, upload } = await sharedConnection()
  /** Sends a picture to the address, doing `meanwhile` before the picture has arrived. */
  const slowly = (url: string, meanwhile: () => Promise<unknown>) =>
    put(
      url,
      new ReadableStream<Uint8Array>({
        async pull(c) {
          await meanwhile()
          c.enqueue(new Uint8Array(plain(1, 2, 3)))
          c.close()
        },
      }),
    )
  const newer = async () => {
    expect((await put(await link('記帳絲揪'), plain(20, 160, 90))).status).toBe(200)
  }
  const first = await slowly(await link('記帳絲揪'), newer)
  expect([first.status, first.body]).toEqual([409, expect.stringContaining(text.avatars.superseded)])

  const { id: fileId } = await upload(plain(200, 0, 0))
  const kept = hashes()
  const library = await slowly(await link('記帳絲揪'), () =>
    w.ok(session, 'account.set_agent_avatar', { image: { projectId: project, fileId }, as: '記帳絲揪', reason: '換' }),
  )
  expect(library.status).toBe(409)
  expect(hashes()[bookkeeper]).not.toBe(kept[bookkeeper])

  // Its person takes it away while the next is on its way, and so does the agent itself.
  const byPerson = await slowly(await link('記帳絲揪'), () =>
    w.ok(ann.session, 'agents.remove_persona_avatar', { personaId: bookkeeper }),
  )
  const bySelf = await slowly(await link('記帳絲揪'), () =>
    w.ok(session, 'account.set_agent_avatar', { image: null, as: '記帳絲揪', reason: '移除' }),
  )
  // Before anything is sent, too.
  const unused = await link('記帳絲揪')
  await w.ok(ann.session, 'agents.remove_persona_avatar', { personaId: bookkeeper })
  expect([byPerson.status, bySelf.status, (await put(unused, plain(1, 2, 3))).status]).toEqual([409, 409, 404])
  expect(hashes()).toEqual({})

  // Another one's change is no reason to refuse.
  const other = await slowly(await link('旅遊絲揪'), newer)
  expect(other.status).toBe(200)
  expect(Object.keys(hashes()).sort()).toEqual([bookkeeper, traveller].sort())
  expect(agent.id).not.toBe(bookkeeper)
  w.close()
})

test('a picture that never arrives whole changes nothing and is answered, not thrown', async () => {
  const { w, link, put, hashes } = await sharedConnection()
  await put(await link('記帳絲揪'), plain(20, 160, 90))
  const kept = hashes()
  // A length that was promised, and a sender that goes away before it is met.
  const res = await w.aina.http().request(await link('記帳絲揪'), {
    method: 'PUT',
    headers: { 'content-length': '100' },
    body: new ReadableStream<Uint8Array>({ pull: (c) => c.error(new DOMException('gone', 'AbortError')) }),
  })
  expect(res.status).toBe(400)

  // One that trickles is given up on, and its sender told to ask for another address.
  let taken = false
  const slow = await receiveAvatar(
    {
      receive: async (_secret, read) => {
        taken = (await read(avatarPolicy.maxFileBytes)) !== null
        return { kind: 'set' }
      },
    },
    new Request('http://localhost/api/avatars/put/x', {
      method: 'PUT',
      body: new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(1)) }),
    }),
    'x',
    50,
  )
  expect([slow.status, taken, await slow.text()]).toEqual([
    408,
    false,
    expect.stringContaining(text.avatars.uploadSlow),
  ])
  expect(hashes()).toEqual(kept)
  w.close()
})

test('set_avatar shows what it saved, cropped where the focus says', async () => {
  const { w, session, upload, project } = await setup()
  // Twice as wide as high, red on the left fifth and blue elsewhere.
  const rgba = new Uint8Array(400 * 400 * 4).map(
    (_, i) => ((i >> 2) % 400 < 80 ? [255, 0, 0, 255] : [0, 0, 255, 255])[i % 4] ?? 0,
  )
  const wide = await new Bun.Image(writePng(400, rgba)).resize(400, 200).png().bytes()
  const { id: fileId } = await upload(wide)
  const mcp = await w.mcp(session)
  const red = async (focus?: object) => {
    const r = await mcp.call('set_avatar', { image: { projectId: project, fileId }, focus, reason: '換頭貼' })
    const [picture] = r.images
    if (!picture) return expect.unreachable(r.text)
    const png = readPng(await new Bun.Image(Buffer.from(picture.data, 'base64')).png().bytes())
    expect([picture.mimeType, png.width, png.height]).toEqual(['image/webp', 256, 256])
    return (png.data[(128 * 256 + 4) * png.channels] ?? 0) > 200
  }
  expect(await red()).toBe(false)
  // Past the edge it rests against it, leaving nothing blank.
  expect(await red({ x: 0, y: 0 })).toBe(true)
  // A one-time address keeps the focus it was asked with.
  expect(await red()).toBe(false)
  const asked = await mcp.call('set_avatar', { image: 'upload', focus: { x: 0 }, reason: '換頭貼' })
  const { value } = JSON.parse(asked.text) as { value: { url: string } }
  await w.aina.http().request(value.url, { method: 'PUT', body: new Uint8Array(wide) })
  const [now] = (await mcp.call('whoami', { name: 'Rakazo' })).images
  const png = readPng(await new Bun.Image(Buffer.from(now?.data ?? '', 'base64')).png().bytes())
  expect(png.data[(128 * 256 + 4) * png.channels]).toBeGreaterThan(200)
  // A part that is misspelt is refused rather than passed over.
  expect((await mcp.call('set_avatar', { image: 'upload', focus: { z: 1 }, reason: '換頭貼' })).isError).toBe(true)
  await mcp.close()
  w.close()
})

test('whoami tells a connection about itself and no other', async () => {
  const { w, ann, agent, session, bookkeeper, traveller, link, put } = await sharedConnection()
  await put(await link('記帳絲揪'), plain(20, 160, 90))
  const other = w.agentSession(w.agent(ann, 'Other'))
  await w.ok(other, 'account.introduce', { name: '別人家的', reason: '登記' })

  expect(await w.ok<object>(session, 'account.whoami', {})).toEqual({
    connection: { id: agent.id, name: 'Rakazo', avatar: false },
    personas: expect.arrayContaining([
      { id: bookkeeper, name: '記帳絲揪', avatar: true },
      { id: traveller, name: '旅遊絲揪', avatar: false },
    ]),
  })
  const mcp = await w.mcp(session)
  expect((await mcp.call('whoami', { name: '記帳絲揪' })).images).toHaveLength(1)
  // A persona called what the connection is called: the connection's own is still to be had.
  await w.ok(session, 'account.introduce', { name: 'Rakazo', reason: '同名' })
  await put(await link('Rakazo'), plain(200, 0, 0))
  w.aina.aina.avatars.set({ agent: agent.id }, { hash: 'own', webp: new Uint8Array([1]), at: '' })
  const seen = async (args: Record<string, unknown>) => (await mcp.call('whoami', args)).images[0]?.data
  expect(await seen({ connection: true })).toBe('AQ==')
  expect(await seen({ name: 'Rakazo' })).not.toBe('AQ==')
  for (const name of ['別人家的', 'Other']) {
    const r = await mcp.call('whoami', { name })
    expect([r.isError, r.images.length]).toEqual([true, 0])
    // The same answer as for a name nobody has.
    expect(r.text.replaceAll(name, '沒人')).toBe((await mcp.call('whoami', { name: '沒人' })).text)
  }
  await mcp.close()
  expect((await w.invoke(ann.session, 'account.whoami', {})).ok).toBe(false)
  w.close()
})
