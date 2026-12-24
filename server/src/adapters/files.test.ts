import { afterEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentAccess } from '../core/access'
import { bytesOf, filesClient, hangingAfter } from '../testing/files'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'
import { contentDisposition, parseRange } from './files'

afterEach(cleanupTempDirs)

async function setup(site: Parameters<typeof createWorld>[1] = {}) {
  const w = createWorld(undefined, site)
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  return { w, ann, projectId, files: filesClient(w, ann, projectId) }
}
const uploadsOf = (w: World, projectId: string) => {
  const dir = join(w.dir, 'projects', projectId, 'uploads')
  return existsSync(dir) ? readdirSync(dir) : []
}
type Link = { url: string; expiresAt: string; curl?: string }
const uploadLink = (w: World, who: TestUser, projectId: string, input: object) =>
  w.ok<Link>(who.session, 'files.upload_url', { projectId, ...input })
const downloadLink = (w: World, who: TestUser, projectId: string, fileId: string) =>
  w.ok<Link>(who.session, 'files.download_url', { projectId, fileId })

test('an upload in pieces continues where it stopped, across a restart', async () => {
  const { w, projectId, files } = await setup()
  const { uploadId } = await files.start('長檔.bin', 9)
  expect(await files.send(uploadId, 0, 'abc')).toEqual({ status: 200, body: { ok: true, received: 3 } })
  w.reopen()
  // The last answer never arrived, so the browser sends the same piece again and is told where to go on.
  expect((await files.send(uploadId, 0, 'abc')).body).toMatchObject({ received: 3, error: { code: 'wrong_offset' } })
  expect((await files.send(uploadId, 3, 'def')).body.received).toBe(6)
  const done = await files.send(uploadId, 6, 'ghi')
  expect(done.body.value).toMatchObject({ name: '長檔.bin', version: 1, size: 9 })
  expect(await files.text({ id: done.body.value?.id ?? '', version: 1 })).toBe('abcdefghi')
  expect(uploadsOf(w, projectId)).toEqual([])
  w.close()
})

test('bytes that arrived before a connection broke are kept, and nothing is listed until all are there', async () => {
  const { w, files } = await setup()
  const { uploadId } = await files.start('a.bin', 6)
  const broken = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(bytesOf('abcd')),
    pull: (c) => c.error(new Error('gone')),
  })
  expect((await files.send(uploadId, 0, broken)).body).toEqual({ ok: true, received: 4 })
  expect((await files.list()).total).toBe(0)
  expect((await files.send(uploadId, 4, 'ef')).body.value?.size).toBe(6)
  w.close()
})

test('a second connection takes an upload over from one that hangs', async () => {
  const { w, files } = await setup()
  const { uploadId } = await files.start('a.bin', 4)
  const hanging = hangingAfter('ab')
  const first = files.send(uploadId, 0, hanging.body)
  await hanging.taken
  const second = await files.send(uploadId, 2, 'cd')
  expect(second.body.value?.size).toBe(4)
  await first
  w.close()
})

test('a restart trusts only what was recorded as synced', async () => {
  const { w, projectId, files } = await setup()
  const { uploadId } = await files.start('a.bin', 6)
  await files.send(uploadId, 0, 'abc')
  w.close()
  writeFileSync(join(w.dir, 'projects', projectId, 'uploads', `${uploadId}.part`), 'abcXX')
  w.reopen()
  const done = await files.send(uploadId, 3, 'def')
  expect(await files.text({ id: done.body.value?.id ?? '', version: 1 })).toBe('abcdef')
  w.close()
})

test('an upload longer than announced is refused, an empty file is a file', async () => {
  const { w, files } = await setup()
  const { uploadId } = await files.start('a.bin', 3)
  expect((await files.send(uploadId, 0, 'abcd')).status).toBe(413)
  expect((await files.upload('空的.txt', '')).size).toBe(0)
  w.close()
})

test('many connections together leave the reserved space alone, though each brings little', async () => {
  const MiB = 1024 * 1024
  let free = () => Number.MAX_SAFE_INTEGER
  const { w, projectId, files } = await setup({ fileLimits: { reserveBytes: 512 * MiB }, freeBytes: () => free() })
  const dir = join(w.dir, 'projects', projectId, 'uploads')
  const onDisk = () => uploadsOf(w, projectId).reduce((sum, f) => sum + statSync(join(dir, f)).size, 0)
  free = () => 552 * MiB - onDisk()
  const send = async (i: number) => {
    const { uploadId } = await files.start(`${i}.bin`, 31 * MiB)
    let left = 31
    const body = new ReadableStream<Uint8Array>(
      { pull: (c) => (left-- > 0 ? c.enqueue(new Uint8Array(MiB)) : c.close()) },
      { highWaterMark: 0 },
    )
    return (await files.send(uploadId, 0, body)).status
  }
  const statuses = await Promise.all(Array.from({ length: 6 }, (_, i) => send(i)))
  expect(statuses).toContain(507)
  expect(onDisk() / MiB).toBeLessThan(40 + 32 + 6)
  w.close()
})

test('an upload finished before anything was sent is not complete, even one of no bytes', async () => {
  const { w, ann, projectId, files } = await setup()
  const { uploadId } = await files.start('空的.txt', 0)
  const finish = async () => w.invoke(ann.session, 'files.upload', { projectId, basis: await files.basis(), uploadId })
  expect(await finish()).toMatchObject({ ok: false, error: { code: 'not_allowed', message: '檔案還沒傳完' } })
  expect((await files.send(uploadId, 0, '')).body.value?.size).toBe(0)
  w.close()
})

test('only the person who started an upload can send to it, and only while they may still write', async () => {
  const { w, ann, projectId, files } = await setup()
  const bob = w.user('小博')
  w.grant(bob, projectId, 'use', ann)
  const theirs = filesClient(w, bob, projectId)
  const { uploadId } = await files.start('a.bin', 3)
  const missing = await theirs.send(`up_${'0'.repeat(26)}`, 0, 'abc')
  expect(await theirs.send(uploadId, 0, 'abc')).toEqual(missing)
  expect(missing.status).toBe(404)

  const own = await theirs.start('b.bin', 6)
  await theirs.send(own.uploadId, 0, 'abc')
  await w.ok(ann.session, 'members.remove', { projectId, userId: bob.id })
  expect(await theirs.send(own.uploadId, 3, 'def')).toEqual(missing)
  expect((await files.list()).total).toBe(0)
  w.close()
})

test('expired uploads and links are cleared with their bytes; running ones stay', async () => {
  let now = new Date()
  const { w, ann, projectId, files } = await setup({ now: () => now })
  const old = await files.start('old.bin', 6)
  await files.send(old.uploadId, 0, 'abc')
  await uploadLink(w, ann, projectId, { name: 'x.txt' })
  now = new Date(now.getTime() + 25 * 3_600_000)
  const fresh = await files.start('new.bin', 6)
  await w.aina.sweepUploads()
  expect(uploadsOf(w, projectId)).toEqual([`${fresh.uploadId}.json`])
  expect((await files.send(old.uploadId, 3, 'def')).status).toBe(404)
  w.close()
})

test('nothing uploaded is ever served as a page: every active type is a sandboxed, nameless download', async () => {
  const { w, files } = await setup()
  for (const [name, content] of [
    ['頁面.html', '<!doctype html><script>alert(1)</script>'],
    ['圖.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    ['資料.xml', '<?xml version="1.0"?><x/>'],
    ['假的.png', '<script>alert(1)</script>'],
    ['說明.txt', '純文字'],
    ['腳本.js', 'alert(1)'],
  ] as const) {
    const res = await files.content(await files.upload(name, content))
    const h = res.headers
    expect({ name, type: h.get('content-type'), as: h.get('content-disposition')?.split(';')[0] }).toEqual({
      name,
      type: 'application/octet-stream',
      as: 'attachment',
    })
    expect(h.get('x-content-type-options')).toBe('nosniff')
    expect(h.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'self'; sandbox")
    expect(await res.text()).toBe(content)
  }
  const png = await files.upload('照片.html', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))
  const shown = (await files.content(png)).headers
  expect([shown.get('content-type'), shown.get('content-disposition')?.split(';')[0]]).toEqual(['image/png', 'inline'])
  expect(shown.get('content-security-policy')).toContain('sandbox')
  expect((await files.content(png, '?download')).headers.get('content-disposition')).toStartWith('attachment')
  w.close()
})

test('a download can be continued, checked and named', async () => {
  const { w, files } = await setup()
  const f = await files.upload('七月報告.txt', '0123456789')
  const get = async (headers: Record<string, string>) => {
    const res = await files.content(f, '', headers)
    return [res.status, res.headers.get('content-range'), await res.text()]
  }
  expect(await get({ range: 'bytes=2-4' })).toEqual([206, 'bytes 2-4/10', '234'])
  expect(await get({ range: 'bytes=7-' })).toEqual([206, 'bytes 7-9/10', '789'])
  expect(await get({ range: 'bytes=-2' })).toEqual([206, 'bytes 8-9/10', '89'])
  expect(await get({ range: 'bytes=10-' })).toEqual([416, 'bytes */10', ''])
  expect(await get({ range: 'bytes=0-1,4-5' })).toEqual([200, null, '0123456789'])
  expect(await get({ range: 'bytes=2-4', 'if-range': '"other"' })).toEqual([200, null, '0123456789'])
  const whole = await files.content(f)
  const etag = whole.headers.get('etag') ?? ''
  expect(whole.headers.get('cache-control')).toBe('private, no-cache')
  expect(await get({ 'if-none-match': etag })).toEqual([304, null, ''])
  expect(whole.headers.get('content-disposition')).toBe(
    `attachment; filename="____.txt"; filename*=UTF-8''${encodeURIComponent('七月報告.txt')}`,
  )
  w.close()
})

test('a file name cannot break out of the Content-Disposition header', () => {
  expect(contentDisposition('attachment', `a"; filename=b'(1)*%.txt`)).toBe(
    `attachment; filename="a_; filename=b'(1)*_.txt"; filename*=UTF-8''a%22%3B%20filename%3Db%27%281%29%2A%25.txt`,
  )
  expect(parseRange('bytes=5-2', 10)).toBeNull()
  expect(parseRange('items=0-1', 10)).toBeNull()
})

test('the tools that hand out an address have it once in an answer, in a curl command only when asked', async () => {
  const { w, ann, projectId, files } = await setup()
  const mcp = await w.mcp(w.agentSession(w.agent(ann, 'Rakazo')))
  const fileId = (await files.upload('a.txt', '內容')).id
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: await files.basis(),
    parentId: null,
    kind: 'doc',
    title: '筆記',
  })
  for (const [tool, input, secret] of [
    ['create_upload_url', { name: 'b.txt', reason: '試' }, /\/api\/files\/put\/[^"' ]+/g],
    ['get_download_url', { fileId }, /\/api\/files\/get\/[^"' ]+/g],
    ['export_node', { nodeId, format: 'md' }, /\/api\/exports\/get\/[^"' ]+/g],
  ] as const) {
    const plain = (await mcp.call(tool, { projectId, ...input })).text
    expect([tool, plain.match(secret)?.length, plain.includes('curl -')]).toEqual([tool, 1, false])
    const asked = (await mcp.call(tool, { projectId, ...input, curl: true })).text
    const { value } = JSON.parse(asked) as { value: Partial<Link> }
    expect([tool, asked.match(secret)?.length, value.url]).toEqual([tool, 1, undefined])
    expect(value.curl).toContain('curl ')
  }
  await mcp.close()
  w.close()
})

test('an agent uploads with nothing but curl’s request, once, to the one name the link is for', async () => {
  const { w, ann, projectId, files } = await setup()
  const agent = w.agent(ann, 'Rakazo')
  const mcp = await w.mcp(w.agentSession(agent))
  const made = await mcp.call('create_upload_url', { projectId, folder: '報告', name: '七月.txt', reason: '月報' })
  const { value } = JSON.parse(made.text) as { value: Link }
  const put = (url: string, body: string) => files.curl(url, { method: 'PUT', body })
  expect((await put(value.url, '內容')).status).toBe(200)
  expect((await files.list()).files).toMatchObject([
    { folder: '報告', name: '七月.txt', updatedBy: { kind: 'agent', name: 'Rakazo' } },
  ])
  const again = await put(value.url, '別的內容')
  const madeUp = await put(value.url.replace(/.{4}$/, 'AAAA'), '別的內容')
  expect([again.status, await again.text()]).toEqual([madeUp.status, await madeUp.text()])
  expect(again.status).toBe(404)
  // It reads nothing.
  expect(await (await files.curl(value.url)).text()).not.toContain('內容')

  const got = await mcp.call('get_download_url', { projectId, fileId: (await files.list()).files[0]?.id })
  const down = await files.curl((JSON.parse(got.text) as { value: Link }).value.url)
  expect(await down.text()).toBe('內容')
  expect(down.headers.get('cache-control')).toBe('private, no-store')
  expect(down.headers.get('content-disposition')).toStartWith('attachment')
  const { changes } = await w.ok<{ changes: { action: string; reason: string }[] }>(
    ann.session,
    'history.read_changes',
    { projectId },
  )
  expect(changes[0]).toMatchObject({ action: 'files.upload', reason: '月報' })
  await mcp.close()
  w.close()
})

test('the download command never overwrites a file, with a curl that knows no new options', async () => {
  const { w, ann, projectId, files } = await setup()
  const bin = tempDir('aina-bin')
  // Only what curl has had from the start; anything else stops it, as an old curl stops.
  const curl = `#!/bin/sh
case "$1 $2 $4" in "-fsS -o http"*) printf downloaded > "$3" ;; *) exit 2 ;; esac`
  writeFileSync(join(bin, 'curl'), curl, { mode: 0o755 })
  const dir = tempDir('aina-agent')
  const run = (line: string) => {
    const r = Bun.spawnSync(['sh', '-c', line], {
      cwd: dir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    })
    return { exit: r.exitCode, said: r.stderr.toString().trim() }
  }
  const command = async (name: string) =>
    (
      await w.ok<Link>(ann.session, 'files.download_url', {
        projectId,
        fileId: (await files.upload(name, name)).id,
        curl: true,
      })
    ).curl ?? ''
  writeFileSync(join(dir, '.zshrc'), 'mine')
  symlinkSync(join(dir, 'elsewhere'), join(dir, 'CLAUDE.md'))
  for (const taken of ['.zshrc', 'CLAUDE.md']) {
    expect(run(await command(taken))).toEqual({ exit: 1, said: '目前的資料夾已經有同名的檔案，沒有下載' })
  }
  for (const free of ["a'b $HOME.txt", '-n', '七月.txt']) {
    expect([free, run(await command(free))]).toEqual([free, { exit: 0, said: '' }])
    expect(readFileSync(join(dir, free), 'utf8')).toBe('downloaded')
  }
  expect(readFileSync(join(dir, '.zshrc'), 'utf8')).toBe('mine')
  expect(readdirSync(dir)).toHaveLength(5)
  w.close()
})

test('a link never replaces a file it was not made for', async () => {
  const { w, ann, projectId, files } = await setup()
  const link = await uploadLink(w, ann, projectId, { name: 'a.txt' })
  await files.upload('a.txt', '後來有人放的')
  const res = await files.curl(link.url, { method: 'PUT', body: '蓋掉' })
  expect(res.status).toBe(409)
  expect((await files.list()).files).toMatchObject([{ version: 1 }])
  w.close()
})

test('a link’s size limit and hash are kept; after a wrong hash the right file still goes through', async () => {
  const { w, ann, projectId, files } = await setup()
  const right = '正確的內容'
  const sha256 = new Bun.CryptoHasher('sha256').update(right).digest('hex')
  const link = await uploadLink(w, ann, projectId, { name: 'a.txt', maxBytes: 50, sha256 })
  const put = async (body: string) => (await files.curl(link.url, { method: 'PUT', body })).status
  expect(await put('x'.repeat(51))).toBe(413)
  expect(await put('錯的')).toBe(409)
  expect((await files.list()).total).toBe(0)
  expect(await put(right)).toBe(200)
  w.close()
})

test('what a link has brought so far counts against the project, and is dropped when it no longer fits', async () => {
  const { w, ann, projectId, files } = await setup({ fileLimits: { maxProjectBytes: 100 } })
  const sizes = () =>
    uploadsOf(w, projectId)
      .filter((f) => f.endsWith('.part'))
      .map((f) => statSync(join(w.dir, 'projects', projectId, 'uploads', f)).size)
  /** A PUT that goes on only when told to. */
  const put = async (name: string) => {
    const link = await uploadLink(w, ann, projectId, { name })
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const writer = writable.getWriter()
    const answer = files.curl(link.url, { method: 'PUT', body: readable })
    return {
      send: (n: number) =>
        writer.write(new Uint8Array(n)).then(
          () => Bun.sleep(5),
          () => undefined,
        ),
      async end() {
        writer.close().catch(() => undefined)
        const res = await answer
        return { status: res.status, body: await res.text() }
      },
    }
  }
  const start = async (size: number) =>
    (await w.invoke(ann.session, 'files.start_upload', { projectId, folder: '', name: 'x', size })).ok

  const a = await put('a.bin')
  await a.send(60)
  expect(await start(41)).toBe(false)
  const b = await put('b.bin')
  await b.send(50)
  const refused = await b.end()
  expect(refused.status).toBe(413)
  expect(refused.body).toContain('空間不夠')
  expect(sizes()).toEqual([60])

  // Room that was there when the upload began is gone by the time its next bytes arrive.
  await files.upload('c.bin', new Uint8Array(35))
  await a.send(10)
  expect((await a.end()).status).toBe(413)
  expect(sizes()).toEqual([])
  expect(await start(65)).toBe(true)
  expect((await files.list()).total).toBe(1)
  w.close()
})

test('links stop working the moment their maker loses access, and when they expire', async () => {
  let now = new Date()
  const { w, ann, projectId, files } = await setup({ now: () => now })
  const f = await files.upload('a.txt', '內容')
  const bob = w.user('小博')
  const admin = w.user('管理員', { admin: true })
  const status = async (url: string, init: RequestInit = {}) => (await files.curl(url, init)).status
  const put = { method: 'PUT', body: 'x' }
  type Revoke = (session: TestUser['session']) => unknown
  const ways: Record<string, Revoke> = {
    'the person leaves the project': () => w.ok(ann.session, 'members.remove', { projectId, userId: bob.id }),
    'the person logs out': (session) => w.ok(session, 'account.logout', {}),
    'fifteen minutes pass': () => {
      now = new Date(now.getTime() + 15 * 60_000)
    },
    'the account is disabled': () => w.ok(admin.session, 'admin.set_disabled', { userId: bob.id, disabled: true }),
  }
  for (const [why, revoke] of Object.entries(ways)) {
    const who = { ...bob, session: w.humanSession(bob.id) }
    w.grant(bob, projectId, 'use', ann)
    const down = await downloadLink(w, who, projectId, f.id)
    const up = await uploadLink(w, who, projectId, { name: `${why}.txt` })
    expect([why, await status(down.url)]).toEqual([why, 200])
    await revoke(who.session)
    expect([why, await status(down.url), await status(up.url, put)]).toEqual([why, 404, 404])
  }

  const agent = w.agent(ann, 'Rakazo')
  const down = await w.ok<Link>(w.agentSession(agent), 'files.download_url', { projectId, fileId: f.id })
  expect(await status(down.url)).toBe(200)
  await w.ok(ann.session, 'agents.revoke', { agentId: agent.id })
  expect(await status(down.url)).toBe(404)
  w.close()
})

test.each(['for all agents', 'for this agent alone'] as const)(
  'a download on its way breaks off when the project is made private %s, and goes on when it is only read-only',
  async (whom) => {
    const { w, ann, projectId, files } = await setup()
    const f = await files.upload('大.bin', 'x'.repeat(12 * 1024 * 1024))
    const agent = w.agent(ann, 'Rakazo')
    const session = w.agentSession(agent)
    const set = (access: AgentAccess) =>
      whom === 'for all agents' ? w.letAgents(ann, projectId, access) : w.letAgent(agent, projectId, access)
    const { url } = await w.ok<Link>(session, 'files.download_url', { projectId, fileId: f.id })
    for (const access of ['read', 'private'] as const) {
      const [whole, part] = [await files.curl(url), await files.curl(url, { headers: { range: 'bytes=1-' } })]
      expect([whole.status, part.status]).toEqual([200, 206])
      for (const res of [whole, part]) {
        set('write')
        const reader = res.body?.getReader()
        expect((await reader?.read())?.value?.length).toBeGreaterThan(0)
        set(access)
        await Bun.sleep(250)
        const rest = async () => {
          while (!(await reader?.read())?.done);
          return 'all of it'
        }
        expect([access, await rest().catch(() => 'broken off')]).toEqual([
          access,
          access === 'read' ? 'all of it' : 'broken off',
        ])
      }
      set('write')
    }
    w.close()
  },
)

test('fifteen minutes are for starting: a link in use lasts as long as bytes keep coming, and works once', async () => {
  let now = new Date()
  const { w, ann, projectId, files } = await setup({ now: () => now })
  const minutes = (n: number) => {
    now = new Date(now.getTime() + n * 60_000)
  }
  const slowly = (parts: string[], between: () => unknown) =>
    new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          const part = parts.shift()
          if (part === undefined) return c.close()
          c.enqueue(bytesOf(part))
          await between()
        },
      },
      { highWaterMark: 0 },
    )
  const link = await uploadLink(w, ann, projectId, { name: '慢.txt' })
  minutes(14)
  const body = slowly(['一', '二', '三'], async () => {
    minutes(13 * 60)
    await w.aina.sweepUploads()
  })
  expect((await files.curl(link.url, { method: 'PUT', body })).status).toBe(200)
  const [made] = (await files.list()).files
  expect(await files.text({ id: made?.id ?? '', version: 1 })).toBe('一二三')
  expect((await files.curl(link.url, { method: 'PUT', body: '再一次' })).status).toBe(404)

  // Cut off half way, across a restart: the same address starts over while the upload is not idle for a day.
  const cut = await uploadLink(w, ann, projectId, { name: '斷.txt' })
  const broken = slowly(['半'], () => {
    throw new Error('gone')
  })
  await files.curl(cut.url, { method: 'PUT', body: broken })
  w.reopen()
  minutes(23 * 60)
  await w.aina.sweepUploads()
  expect((await files.curl(cut.url, { method: 'PUT', body: '完整' })).status).toBe(200)

  const idle = await uploadLink(w, ann, projectId, { name: '閒置.txt' })
  await files.curl(idle.url, { method: 'PUT', body: slowly(['半'], () => Promise.reject(new Error('gone'))) })
  minutes(24 * 60)
  expect((await files.curl(idle.url, { method: 'PUT', body: '太晚' })).status).toBe(404)
  w.close()
})

test('an upload whose login or token ended while it arrived is not listed', async () => {
  const { w, ann, projectId, files } = await setup()
  /** The content arrives whole, and before it ends `then` happens. */
  const body = (content: string, then: () => Promise<unknown>) => {
    let sent = false
    return new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          if (!sent) c.enqueue(bytesOf(content))
          else await then().then(() => c.close())
          sent = true
        },
      },
      { highWaterMark: 0 },
    )
  }
  const missing = await files.send(`up_${'0'.repeat(26)}`, 0, 'abc')
  const { uploadId } = await files.start('a.txt', 3)
  const logOut = () => w.ok(ann.session, 'account.logout_others', {})
  expect(await files.send(uploadId, 0, body('abc', logOut))).toEqual(missing)

  const agent = w.agent(ann, 'Rakazo')
  const session = w.agentSession(agent)
  const { url } = await w.ok<Link>(session, 'files.upload_url', { projectId, name: 'b.txt', reason: '測試' })
  const tokenId = session.actor.kind === 'agent' ? session.actor.tokenId : ''
  const revoke = () => w.ok(ann.session, 'agents.revoke_token', { tokenId })
  const res = await files.curl(url, { method: 'PUT', body: body('abc', revoke) })
  expect([res.status, await res.text()]).toEqual([404, await (await files.curl(url, { method: 'PUT' })).text()])
  expect((await w.ok<{ total: number }>(ann.session, 'files.list', { projectId })).total).toBe(0)
  expect(readdirSync(join(w.dir, 'projects', projectId, 'blobs'))).toEqual([])
  w.close()
})

test('a signed download link opens that one version and cannot be altered', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('a.txt', '第一版')
  const secret = await files.upload('b.txt', '別的檔案')
  const { url } = await downloadLink(w, ann, projectId, f.id)
  await files.upload('a.txt', '第二版')
  expect(await (await files.curl(url)).text()).toBe('第一版')
  const [body = '', mac = ''] = url.split('/').at(-1)?.split('.') ?? []
  const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace(f.id, secret.id)).toString('base64url')
  // As many characters as a real signature, but more bytes.
  const wide = '簽'.repeat(mac.length)
  for (const token of [`${forged}.${mac}`, `${body}.`, body, `${body}.${mac}.x`, 'x.y', `${body}.${wide}`]) {
    expect((await files.curl(`http://localhost:3000/api/files/get/${token}`)).status).toBe(404)
  }
  await files.write('files.delete', { fileIds: [f.id] })
  expect((await files.curl(url)).status).toBe(404)
  w.close()
})

test('another site cannot start, feed or read uploads with someone’s cookie', async () => {
  const { w, projectId, files } = await setup()
  const { uploadId } = await files.start('a.bin', 3)
  const evil = { origin: 'https://evil.example' }
  const res = await files.request(`/api/files/uploads/${projectId}/${uploadId}?offset=0`, {
    method: 'PUT',
    body: 'abc',
    headers: evil,
  })
  expect(res.status).toBe(403)
  const f = await files.upload('a.txt', '內容')
  expect((await files.content(f)).headers.get('cross-origin-resource-policy')).toBe('same-origin')
  expect((await files.curl(`http://localhost:3000/api/files/content/${projectId}/${f.id}/1`)).status).toBe(401)
  w.close()
})

test('the size limits come from the environment in MB, and a typo stops the start instead of being ignored', () => {
  const limits = (env: Record<string, string>) => {
    const w = createWorld(undefined, { env })
    const { value } = w.aina.settings
    const found = [value('files.max_mb'), value('files.project_mb')]
    w.close()
    return found
  }
  expect(limits({})).toEqual([2048, 51_200])
  expect(limits({ AINA_MAX_FILE_MB: '10', AINA_MAX_PROJECT_FILES_MB: '100' })).toEqual([10, 100])
  for (const bad of ['0', '-1', '2GB', '1.5'])
    expect(() => limits({ AINA_MAX_FILE_MB: bad })).toThrow('AINA_MAX_FILE_MB')
})
