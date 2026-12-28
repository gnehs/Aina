/** `?size=` through the addresses people, agents, guests and apps use (docs/decisions/80). */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SiteOptions } from '../app'
import type { NodeId, ProjectId } from '../core/ids'
import { createIsolates } from '../isolate/pool'
import { smallerMaker } from '../kinds/files/smaller/make'
import { checkout, createNode, openTo, overview, publish, serveWorld, visitor } from '../testing/apps'
import { filesClient } from '../testing/files'
import { fromCamera, jpegOf, speckled, told, webpWith } from '../testing/pictures'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

setDefaultTimeout(60_000)
afterAll(cleanupTempDirs)

const site = 'http://localhost:3000'
const heic = readFileSync(join(import.meta.dir, '../kinds/files/smaller/fixtures/turned.heic'))
const photo = fromCamera(await jpegOf(speckled(900, 600)), 6)

const make = smallerMaker()
/** The real child, counted, with something to happen while it works. */
function counted(meanwhile: () => void = () => {}) {
  const tries: string[] = []
  const options: SiteOptions['pictures'] = {
    make: async (owner, job) => {
      tries.push(job.from)
      const attempt = await make(owner, job)
      meanwhile()
      return attempt
    },
  }
  return { tries, options }
}

async function setup(pictures?: SiteOptions['pictures']) {
  const w = createWorld(undefined, pictures ? { pictures } : {})
  const ann = w.user('小安')
  const project = await w.createProject(ann, '旅行')
  const files = filesClient(w, ann, project)
  return { w, ann, project, files }
}
const kindOf = async (res: Response) => ({
  status: res.status,
  type: res.headers.get('content-type'),
  name: decodeURIComponent(res.headers.get('content-disposition')?.split("''")[1] ?? ''),
})
const answer = async (res: Response) => [res.status, await res.text()]
const cached = (w: World, project: string) => {
  const dir = join(w.dir, 'cache', 'pictures', project)
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

test('a size asks for a WebP with its own ETag; download and unknown sizes give the file as it is', async () => {
  const { w, project, files } = await setup()
  const f = await files.upload('清水寺.jpg', photo)
  const whole = await files.content(f)
  const res = await files.content(f, '?size=small')
  expect(await kindOf(res)).toEqual({ status: 200, type: 'image/webp', name: '清水寺.webp' })
  const made = Buffer.from(await res.arrayBuffer())
  expect(made.includes(told)).toBe(false)
  const etag = res.headers.get('etag') ?? ''
  expect(etag).not.toBe(whole.headers.get('etag'))
  for (const name of ['content-security-policy', 'cache-control', 'x-content-type-options', 'vary']) {
    expect([name, res.headers.get(name)]).toEqual([name, whole.headers.get(name)])
  }
  expect((await files.content(f, '?size=small', { 'if-none-match': etag })).status).toBe(304)
  for (const query of ['?download&size=small', '?size=small&download', '?size=640', '']) {
    const as = await files.content(f, query)
    expect([query, Buffer.from(await as.arrayBuffer()).equals(photo)]).toEqual([query, true])
  }
  expect(cached(w, project)).toHaveLength(1)
  w.close()
})

test('a HEIC is a picture at either size and itself when downloaded', async () => {
  const { w, files } = await setup()
  const f = await files.upload('IMG_0001.HEIC', heic)
  for (const size of ['small', 'large']) {
    expect(await kindOf(await files.content(f, `?size=${size}`))).toMatchObject({ type: 'image/webp' })
  }
  const download = await files.content(f, '?download')
  expect(Buffer.from(await download.arrayBuffer()).equals(heic)).toBe(true)
  w.close()
})

test('GIF, moving and broken pictures are given as they are, and a broken one is tried once', async () => {
  const spy = counted()
  const { w, project, files } = await setup(spy.options)
  const drawing = speckled(200, 200)
  const originals = {
    'a.gif': Buffer.concat([Buffer.from('GIF89a'), drawing]),
    'moving.webp': await webpWith(speckled(600, 600), 0x02),
    'broken.png': drawing.subarray(0, 100_000),
    'huge.heic': (() => {
      const bent = Buffer.from(heic)
      const size = bent.indexOf('ispe') + 8
      bent.writeUInt32BE(30_000, size)
      bent.writeUInt32BE(30_000, size + 4)
      return bent
    })(),
  }
  for (const [name, bytes] of Object.entries(originals)) {
    const f = await files.upload(name, bytes)
    for (let i = 0; i < 2; i++) {
      const res = await files.content(f, '?size=small')
      expect([name, res.status, Buffer.from(await res.arrayBuffer()).equals(bytes)]).toEqual([name, 200, true])
    }
  }
  // Once each for the three that had to be opened to tell; a GIF is never opened.
  expect(spy.tries).toHaveLength(3)
  expect(cached(w, project)).toEqual([])
  w.close()
})

test('who may not have a file gets for a size what they get for a file that is not there', async () => {
  const { w, ann, project, files } = await setup()
  const f = await files.upload('清水寺.jpg', photo)
  const missing = { id: `fil_${'0'.repeat(26)}`, version: 1 }
  const bob = w.user('小博')
  const stranger = filesClient(w, bob, project)
  const agent = w.agent(ann, '夥伴')
  w.letAgent(agent, project, 'private')
  const bearer = { authorization: `Bearer ${w.agentToken(agent)}` }
  const byAgent = (file: { id: string; version: number }) =>
    files.curl(`${site}/api/files/content/${project}/${file.id}/${file.version}?size=small`, { headers: bearer })
  // Made for someone who may, so that there is something to give away.
  expect((await files.content(f, '?size=small')).status).toBe(200)
  const nothing = await answer(await stranger.content(missing, '?size=small'))
  expect(nothing[0]).toBe(404)
  expect(await answer(await stranger.content(f, '?size=small'))).toEqual(nothing)
  expect(await answer(await byAgent(f))).toEqual(await answer(await byAgent(missing)))
  w.letAgent(agent, project, 'read')
  expect((await byAgent(f)).headers.get('content-type')).toBe('image/webp')
  w.close()
})

test('access taken back while a picture is being made is not answered with it', async () => {
  let take = () => {}
  const spy = counted(() => take())
  const { w, ann, project, files } = await setup(spy.options)
  const f = await files.upload('清水寺.jpg', photo)
  const bob = w.user('小博')
  w.grant(bob, project, 'view', ann)
  const theirs = filesClient(w, bob, project)
  take = () => w.aina.aina.deleteGrant(bob.id, project)
  expect((await theirs.content(f, '?size=small')).status).toBe(404)
  expect(spy.tries).toHaveLength(1)
  w.close()
})

/** Opens a view link to a page, or with null to the whole library, and asks for small pictures as a guest. */
async function guestOf(w: World, ann: TestUser, project: ProjectId, page: NodeId | null) {
  const { links } = await w.ok<{ links: { url: string }[] }>(ann.session, 'links.open', {
    ...{ projectId: project, nodeId: page, library: page === null },
  })
  const post = await w.aina.http().request(`${site}/api/shared/open`, {
    method: 'POST',
    headers: { origin: site, 'content-type': 'application/json' },
    body: JSON.stringify({ secret: links[0]?.url.split('#')[1] }),
  })
  const { value } = (await post.json()) as { value: { linkId: string } }
  const cookie = post.headers.get('set-cookie')?.split(';')[0] ?? ''
  const path = (file: { id: string }) => `/api/shared/${value.linkId}/files/${file.id}/1?size=small`
  return { path, get: (file: { id: string }) => w.aina.http().request(`${site}${path(file)}`, { headers: { cookie } }) }
}

test('a guest whose picture is still being made is asked to ask again', async () => {
  const { w, ann, project, files } = await setup(held().options)
  const shown = await files.upload('IMG_0001.HEIC', heic)
  const guest = await guestOf(w, ann, project, null)
  const res = await guest.get(shown)
  // The routes of a link are never kept by anything, private or not.
  expect(redirected(res)).toEqual({ status: 307, location: guest.path(shown), cache: 'no-store' })
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  w.close()
})

test('a guest gets a smaller one of the files their link shows, and of no others', async () => {
  const { w, ann, project, files } = await setup()
  const shown = await files.upload('清水寺.jpg', photo)
  const other = await files.upload('別的.jpg', await jpegOf(speckled(800, 800)))
  // Both exist, so that what a guest is refused is refused by who they are.
  expect((await files.content(other, '?size=small')).status).toBe(200)
  const page = await createNode(w, ann.session, project, 'doc', '行程')
  const { basis, blocks } = await w.ok<{ basis: number; blocks: { id: string }[] }>(ann.session, 'doc.blocks', {
    ...{ projectId: project, nodeId: page },
  })
  const picture = {
    ...{ id: 'a1', type: 'image', children: [] },
    props: {
      ...{ textAlignment: 'left', backgroundColor: 'default', name: '', caption: '' },
      url: `aina://file/${shown.id}/1`,
    },
  }
  await w.ok(ann.session, 'doc.put_blocks', {
    ...{ projectId: project, nodeId: page, basis, deletes: blocks.map((b) => b.id) },
    puts: [{ blockId: 'a1', after: null, content: JSON.stringify(picture) }],
  })
  const { get } = await guestOf(w, ann, project, page)
  expect((await get(shown)).headers.get('content-type')).toBe('image/webp')
  const nothing = await answer(await get({ id: `fil_${'0'.repeat(26)}` }))
  expect(nothing[0]).toBe(404)
  expect(await answer(await get(other))).toEqual(nothing)
  // Kept from agents, so kept from guests: the picture made a moment ago is as gone as the file.
  w.hide(ann, project, page)
  expect((await get(shown)).status).toBe(404)
  w.close()
})

describe('an app', () => {
  test('its page gets a smaller one of what it may read, and nothing of the rest', async () => {
    // A HEIC is never finished here.
    const s = serveWorld({
      pictures: {
        make: (owner, job) => (readFileSync(job.from).equals(heic) ? new Promise(() => {}) : make(owner, job)),
        timing: { waitMs: 5_000 },
      },
    })
    const w = s.world
    const ann: TestUser = w.user('小安')
    const project = await w.createProject(ann, '旅行')
    const files = filesClient(w, ann, project, s.site)
    const secret = await files.upload('薪資.jpg', photo, '法務')
    const id = await createNode(w, ann.session, project, 'app', '相片牆')
    const { folder } = await overview(w, ann.session, project, id)
    const agent = w.agent(ann, '夥伴')
    const repo = await checkout(s, project, w.agentToken(agent))
    repo.write({ [`${folder}/aina.json`]: '{}' })
    expect((await repo.push()).code).toBe(0)
    const [build] = (await overview(w, ann.session, project, id)).versions
    await publish(w, ann, project, id, build?.buildId ?? null)
    await openTo(w, ann, project, id, 'members')
    const { live } = await overview(w, ann.session, project, id)
    const page = await visitor(s, w.login(ann.id)).open(live?.url ?? '')
    const send = async (name: string, bytes: Buffer) => {
      const upload = await page.api('files.start_own_upload', { name, size: bytes.length })
      const { value } = (await upload.json()) as { value: { uploadId: string } }
      const sent = await page.ask(`uploads/${value.uploadId}?offset=0`, { method: 'PUT', body: bytes })
      return ((await sent.json()) as { value: { id: string } }).value
    }
    const own = await send('own.jpg', photo)
    const get = (file: string, size = '?size=small') => s.fetch(`${page.fileUrl(file, 0)}${size}`)
    const allowed = await get(own.id)
    expect([allowed.status, allowed.headers.get('content-type')]).toEqual([200, 'image/webp'])
    // The very same content outside its folder: already cached, and still not the app's to see.
    const nothing = await answer(await get(`fil_${'0'.repeat(26)}`))
    expect(nothing[0]).toBe(404)
    expect(await answer(await get(secret.id))).toEqual(nothing)
    // The signature is asked for first, whatever the size.
    expect((await s.fetch(`${page.fileUrl(own.id, 0).replace(/\/\d{13,15}\//, '/1/')}?size=small`)).status).toBe(404)
    // A picture still being made: asked again, under the headers of the app's files and readable by its page.
    const coming = await get((await send('own.heic', heic)).id)
    const address = new URL(coming.url)
    expect(redirected(coming)).toEqual({
      status: 307,
      location: `${address.pathname}${address.search}`,
      cache: 'private, no-store',
    })
    for (const name of [...guards, 'access-control-allow-origin']) {
      expect([name, coming.headers.get(name)]).toEqual([name, allowed.headers.get(name)])
    }
    await s.close()
  })
})

/** The real child, which starts when the test lets it. */
function held() {
  const gate = Promise.withResolvers<void>()
  const options: SiteOptions['pictures'] = {
    make: async (owner, job) => {
      await gate.promise
      return make(owner, job)
    },
    timing: { waitMs: 20 },
  }
  return { options, go: gate.resolve }
}

const redirected = (res: Response) => ({
  status: res.status,
  location: res.headers.get('location'),
  cache: res.headers.get('cache-control'),
})
const guards = ['content-security-policy', 'x-content-type-options', 'cross-origin-resource-policy', 'referrer-policy']

test('a HEIC that is still being made asks to be asked again; a JPEG is given as it is', async () => {
  const slow = held()
  const { w, project, files } = await setup(slow.options)
  const f = await files.upload('IMG_0001.HEIC', heic)
  const res = await files.content(f, '?size=small')
  const location = `/api/files/content/${project}/${f.id}/1?size=small`
  expect(redirected(res)).toEqual({ status: 307, location, cache: 'private, no-store' })
  const download = await files.content(f, '?download')
  for (const name of guards) expect([name, res.headers.get(name)]).toEqual([name, download.headers.get(name)])
  const jpeg = await files.upload('清水寺.jpg', photo)
  const whole = await files.content(jpeg, '?size=small')
  expect([whole.status, Buffer.from(await whole.arrayBuffer()).equals(photo)]).toEqual([200, true])
  slow.go()
  let last = res
  for (let i = 0; i < 20 && last.status === 307; i++) {
    await Bun.sleep(500)
    last = await files.content(f, '?size=small')
  }
  expect(await kindOf(last)).toMatchObject({ status: 200, type: 'image/webp' })
  w.close()
})

test('access taken back while the wait runs out is answered as not there, not asked again', async () => {
  let take = () => {}
  const { w, ann, project, files } = await setup({
    make: () => {
      take()
      return new Promise(() => {})
    },
    timing: { waitMs: 20 },
  })
  const f = await files.upload('IMG_0001.HEIC', heic)
  const bob = w.user('小博')
  w.grant(bob, project, 'view', ann)
  take = () => w.aina.aina.deleteGrant(bob.id, project)
  expect((await filesClient(w, bob, project).content(f, '?size=small')).status).toBe(404)
  w.close()
})

test('a HEIC that cannot be made now is given as it is, never asked again', async () => {
  const { w, files } = await setup({ make: async () => ({ kind: 'lost', why: 'timeout' }) })
  const f = await files.upload('IMG_0001.HEIC', heic)
  for (let i = 0; i < 2; i++) {
    const res = await files.content(f, '?size=small')
    expect([res.status, Buffer.from(await res.arrayBuffer()).equals(heic)]).toEqual([200, true])
  }
  w.close()
})

test('a child killed once is not held against the file for good: left alone ten minutes, then made', async () => {
  const pool = createIsolates()
  await pool.check()
  const real = smallerMaker(pool)
  let tries = 0
  let ahead = 0
  const w = createWorld(undefined, {
    now: () => new Date(Date.now() + ahead),
    pictures: {
      make: async (owner, job) => {
        const going = real(owner, job)
        if (++tries === 1) {
          while (pool.processes().length === 0) await Bun.sleep(1)
          for (const pid of pool.processes()) process.kill(pid, 'SIGKILL')
        }
        return going
      },
    },
  })
  const ann = w.user('小安')
  const files = filesClient(w, ann, await w.createProject(ann, '旅行'))
  const f = await files.upload('IMG_0001.HEIC', heic)
  const type = async () => (await files.content(f, '?size=small')).headers.get('content-type')
  expect([await type(), await type(), tries]).toEqual(['application/octet-stream', 'application/octet-stream', 1])
  ahead = 10 * 60_000
  expect([await type(), tries]).toEqual(['image/webp', 2])
  pool.stop()
  w.close()
})

test('a deleted project takes its pictures with it', async () => {
  const { w, ann, project, files } = await setup()
  const f = await files.upload('清水寺.jpg', photo)
  await files.content(f, '?size=small')
  expect(cached(w, project)).toHaveLength(1)
  await w.ok(ann.session, 'projects.retire', { projectId: project })
  await w.ok(ann.session, 'projects.delete', { projectId: project, name: '旅行' })
  await w.aina.deletion.settle()
  expect(existsSync(join(w.dir, 'cache', 'pictures', project))).toBe(false)
  w.close()
})
