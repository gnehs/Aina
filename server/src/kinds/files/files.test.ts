import { afterEach, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { bytesOf, filesClient, putFiles } from '../../testing/files'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld, type TestUser, type World } from '../../testing/world'

afterEach(cleanupTempDirs)

async function setup(site: Parameters<typeof createWorld>[1] = {}) {
  const w = createWorld(undefined, site)
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  return { w, ann, projectId, files: filesClient(w, ann, projectId) }
}
const blobs = (w: World, projectId: string) => readdirSync(join(w.dir, 'projects', projectId, 'blobs'))
const code = async (w: World, who: TestUser, action: string, input: object) => {
  const r = await w.invoke(who.session, action, input)
  return r.ok ? 'ok' : r.error.code
}
const places = (list: { files: { folder: string; name: string }[] }) => list.files.map((f) => `${f.folder}/${f.name}`)
const undoLast = async (w: World, who: TestUser, projectId: string) => {
  const { changes } = await w.ok<{ changes: { id: string }[] }>(who.session, 'history.list_changes', { projectId })
  return w.invoke(who.session, 'history.undo', { projectId, changeId: changes[0]?.id })
}

test('an uploaded file is listed with what it is, and reads back byte for byte', async () => {
  const { w, files } = await setup()
  const made = await files.upload('租約.pdf', '%PDF-1.4 內容', '合約/2026')
  expect(made).toMatchObject({
    folder: '合約/2026',
    name: '租約.pdf',
    version: 1,
    mime: 'application/pdf',
    family: 'pdf',
    size: bytesOf('%PDF-1.4 內容').length,
    updatedBy: { kind: 'human', name: '小安' },
  })
  expect(await files.text(made)).toBe('%PDF-1.4 內容')
  w.close()
})

test('the same name in the same folder is a new version, and the old one can be read and brought back', async () => {
  const { w, files } = await setup()
  const v1 = await files.upload('報告.txt', '第一版')
  const v2 = await files.upload('報告.txt', '第二版')
  const elsewhere = await files.upload('報告.txt', '別的資料夾', '封存')
  expect({ id: v2.id, version: v2.version }).toEqual({ id: v1.id, version: 2 })
  expect(elsewhere.id).not.toBe(v1.id)
  expect(await files.text({ id: v1.id, version: 1 })).toBe('第一版')

  const back = await files.write<{ version: number }>('files.restore_version', { fileId: v1.id, version: 1 })
  expect(back.version).toBe(3)
  expect(await files.text({ id: v1.id, version: 3 })).toBe('第一版')
  expect(await files.text({ id: v1.id, version: 2 })).toBe('第二版')
  w.close()
})

test('the same content is stored once, and uploading what is already there changes nothing', async () => {
  const { w, ann, projectId, files } = await setup()
  await files.upload('a.txt', '一樣的內容')
  await files.upload('b.txt', '一樣的內容')
  expect(blobs(w, projectId)).toHaveLength(1)
  const { basis } = await files.list()
  expect((await files.upload('a.txt', '一樣的內容')).version).toBe(1)
  expect((await files.list()).basis).toBe(basis)
  expect(await code(w, ann, 'files.list', { projectId, since: basis })).toBe('ok')
  expect(await w.ok(ann.session, 'files.list', { projectId, since: basis })).toEqual({ basis, unchanged: true })
  w.close()
})

test('files move, folders move with everything in them, and a taken name is refused as a whole', async () => {
  const { w, ann, projectId, files } = await setup()
  const a = await files.upload('a.txt', 'a', '舊')
  const b = await files.upload('b.txt', 'b', '舊/裡面')
  await files.upload('a.txt', '另一個 a', '新')
  await files.write('files.move_folder', { from: '舊', to: '新/舊的' })
  expect(places(await files.list())).toEqual(['新/a.txt', '新/舊的/a.txt', '新/舊的/裡面/b.txt'])
  expect(places(await files.list({ folder: '新/舊的' }))).toEqual(['新/舊的/a.txt', '新/舊的/裡面/b.txt'])

  const input = { projectId, basis: await files.basis(), fileIds: [b.id, a.id], folder: '新' }
  expect(await code(w, ann, 'files.move', input)).toBe('not_allowed')
  expect(places(await files.list())).toEqual(['新/a.txt', '新/舊的/a.txt', '新/舊的/裡面/b.txt'])
  const into = { projectId, basis: await files.basis(), from: '新', to: '新/自己' }
  expect(await code(w, ann, 'files.move_folder', into)).toBe('not_allowed')
  w.close()
})

test('files are deleted and restored in batches; one whose name was taken comes back numbered', async () => {
  const { w, files } = await setup()
  const a = await files.upload('a.txt', 'a')
  const b = await files.upload('b.txt', 'b')
  await files.write('files.delete', { fileIds: [a.id, b.id] })
  expect((await files.list()).total).toBe(0)
  expect(await files.text(a)).toBe(404)
  await files.upload('a.txt', '新的 a')
  await files.write('files.restore', { fileIds: [a.id, b.id] })
  expect(places(await files.list())).toEqual(['/a (2).txt', '/a.txt', '/b.txt'])
  expect(await files.text(a)).toBe('a')
  w.close()
})

test('thousands of files with one name are restored or refused without holding the server up', async () => {
  const { w, ann, projectId, files } = await setup()
  const timed = async (action: string, input: object) => {
    const at = performance.now()
    const answer = await code(w, ann, action, { projectId, basis: await files.basis(), ...input })
    return { answer, soon: performance.now() - at < 3000 }
  }
  // Working through them pair by pair took 11 and 6 seconds; this takes a tenth of one.
  const trashed = putFiles(w, ann, projectId, () => ({ name: 'index.html', deleted: true }), 4000)
  expect(await timed('files.restore', { fileIds: trashed })).toEqual({ answer: 'ok', soon: true })
  const names = new Set((await files.list()).files.map((f) => f.name))
  expect([names.size, names.has('index.html'), names.has('index (4000).html')]).toEqual([4000, true, true])

  const apart = putFiles(w, ann, projectId, (i) => ({ name: 'index.html', folder: `頁面/${i}` }), 4000)
  const move = { fileIds: apart, folder: '一起' }
  expect(await timed('files.move', move)).toEqual({ answer: 'not_allowed', soon: true })
  w.close()
})

test('tags are added and removed, and search finds names and tags but not contents or deleted files', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('租約.txt', '內文提到飯店')
  await files.write('files.tag', { fileIds: [f.id], add: ['待簽', '房東'] })
  await files.write('files.tag', { fileIds: [f.id], add: ['已簽'], remove: ['待簽'] })
  expect((await files.list({ query: '已簽 租約' })).files[0]?.tags).toEqual(['房東', '已簽'])

  type Hits = { hits: { nodeId: string | null; title: string; match: { key: unknown[] } | null }[] }
  const search = async (query: string) => (await w.ok<Hits>(ann.session, 'search.query', { query })).hits
  expect(await search('房東')).toMatchObject([{ projectId, nodeId: null, title: '租約.txt', match: { key: [f.id] } }])
  expect(await search('租約')).toHaveLength(1)
  expect(await search('飯店')).toEqual([])
  await files.write('files.delete', { fileIds: [f.id] })
  expect(await search('租約')).toEqual([])
  w.close()
})

test('names keep people’s writing but never become a path, a control sequence or an endless string', async () => {
  const { w, ann, projectId, files } = await setup()
  const dirty = await files.upload('..\\..\\etc/pass\u0000wd\u202Etxt.exe', 'x', '../../外面//./裡面')
  expect({ folder: dirty.folder, name: dirty.name }).toEqual({
    folder: '_/_/外面/裡面',
    name: '.._.._etc_pass_wd_txt.exe',
  })
  const long = await files.upload(`${'長'.repeat(300)}.pdf`, 'y')
  expect(Buffer.byteLength(long.name)).toBeLessThanOrEqual(255)
  expect(long.name.endsWith('長.pdf')).toBe(true)
  // 「é」 written as two characters is the same name as 「é」 written as one.
  const one = await files.upload('caf\u00e9.txt', '1')
  expect((await files.upload('cafe\u0301.txt', '2')).id).toBe(one.id)

  const rename = async (name: string) =>
    code(w, ann, 'files.rename', { projectId, basis: await files.basis(), fileId: one.id, name })
  for (const bad of ['a/b', 'a\\b', '..', ' ', 'a\nb', 'a\u202eb', '長'.repeat(100)])
    expect(await rename(bad)).toBe('invalid')
  expect(await rename('照片 👨‍👩‍👧.jpg')).toBe('ok')
  expect(readdirSync(w.dir).sort()).toEqual(expect.not.arrayContaining(['外面', 'etc']))
  expect(blobs(w, projectId).every((f) => /^[0-9a-f]{64}$/.test(f))).toBe(true)
  w.close()
})

test('every kind of change is in the history and can be undone', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('a.txt', '第一版')
  await files.upload('a.txt', '第二版')
  expect((await undoLast(w, ann, projectId)).ok).toBe(true)
  expect((await files.list()).files[0]?.version).toBe(1)
  expect(await files.text(f)).toBe('第一版')
  expect(await files.text({ id: f.id, version: 2 })).toBe(404)
  // Undoing the undo brings the second version back, content included.
  expect((await undoLast(w, ann, projectId)).ok).toBe(true)
  expect(await files.text({ id: f.id, version: 2 })).toBe('第二版')

  for (const [action, input] of [
    ['files.rename', { fileId: f.id, name: 'b.txt' }],
    ['files.move', { fileIds: [f.id], folder: '別處' }],
    ['files.tag', { fileIds: [f.id], add: ['標籤'] }],
    ['files.delete', { fileIds: [f.id] }],
  ] as const) {
    await files.write(action, input)
    expect((await undoLast(w, ann, projectId)).ok).toBe(true)
    expect((await files.list()).files).toMatchObject([{ folder: '', name: 'a.txt', tags: [], version: 2 }])
  }
  const { changes } = await w.ok<{ changes: { action: string }[] }>(ann.session, 'history.list_changes', { projectId })
  const seen = changes.map((c) => c.action)
  for (const kind of ['upload', 'rename', 'move', 'tag', 'delete']) expect(seen).toContain(`files.${kind}`)
  w.close()
})

test('one file’s own history leaves other files’ changes out', async () => {
  const { w, ann, projectId, files } = await setup()
  const a = await files.upload('a.txt', 'a')
  await files.upload('b.txt', 'b')
  await files.write('files.rename', { fileId: a.id, name: 'c.txt' })
  const { changes } = await w.ok<{ changes: { action: string }[] }>(ann.session, 'history.list_changes', {
    projectId,
    row: { table: '_aina_files', key: [a.id] },
  })
  expect(changes.map((c) => c.action)).toEqual(['files.rename', 'files.upload'])
  w.close()
})

test('undoing the first upload is refused while a later version stands on it', async () => {
  const { w, ann, projectId, files } = await setup()
  await files.upload('a.txt', '第一版')
  const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.list_changes', { projectId })
  const f = await files.upload('a.txt', '第二版')
  const changeId = changes[0]?.id
  expect(await code(w, ann, 'history.undo', { projectId, changeId })).toBe('undo_conflict')
  const resolutions = [{ table: '_aina_files', key: [f.id], choice: 'revert' }]
  expect(await code(w, ann, 'history.undo', { projectId, changeId, resolutions })).not.toBe('ok')
  expect(await files.text(f)).toBe('第二版')
  w.close()
})

test('after a rewind every listed version still has its content', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('a.txt', '第一版')
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  await files.upload('a.txt', '第二版')
  await files.upload('b.txt', '後來的')
  await files.write('files.delete', { fileIds: [f.id] })
  await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id })
  expect(places(await files.list())).toEqual(['/a.txt'])
  expect(await files.text(f)).toBe('第一版')
  const { points } = await w.ok<{ points: { id: string }[] }>(ann.session, 'timemachine.list_restore_points', {
    projectId,
  })
  await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: points[0]?.id })
  const { files: trashed } = await files.list({ deleted: true })
  await files.write('files.restore', { fileIds: trashed.map((t) => t.id) })
  expect(await files.text({ id: f.id, version: 2 })).toBe('第二版')
  w.close()
})

test('a viewer reads and downloads but changes nothing; an outsider learns nothing', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('a.txt', '內容')
  const viewer = w.user('小明')
  const outsider = w.user('路人')
  w.grant(viewer, projectId, 'view', ann)
  const theirs = filesClient(w, viewer, projectId)
  expect(await theirs.text(f)).toBe('內容')
  const start = { projectId, folder: '', name: 'b.txt', size: 1 }
  expect(await code(w, viewer, 'files.start_upload', start)).toBe('forbidden')
  expect(await code(w, viewer, 'files.upload_url', { projectId, name: 'b.txt' })).toBe('forbidden')
  expect(await code(w, viewer, 'files.delete', { projectId, basis: 0, fileIds: [f.id] })).toBe('forbidden')

  const strangers = filesClient(w, outsider, projectId)
  const none = filesClient(w, outsider, w.unknownProjectId())
  expect(await (await strangers.content(f)).text()).toBe(await (await none.content(f)).text())
  expect(await code(w, outsider, 'files.list', { projectId })).toBe('not_found')
  w.close()
})

test('limits are per file and per project, and a full disk is said plainly without stopping other writes', async () => {
  let free = Number.MAX_SAFE_INTEGER
  const { w, ann, projectId, files } = await setup({
    fileLimits: { maxFileBytes: 100, maxProjectBytes: 150, reserveBytes: 1000 },
    freeBytes: () => free,
  })
  const start = (size: number) =>
    w.invoke(ann.session, 'files.start_upload', { projectId, folder: '', name: 'x', size })
  const why = async (size: number) => {
    const r = await start(size)
    return r.ok ? 'ok' : r.error.message
  }
  expect(await why(101)).toContain('單一檔案最多')
  await files.upload('a', 'a'.repeat(80))
  expect(await why(71)).toContain('空間不夠')
  // A promised upload counts before its bytes arrive.
  expect(await why(60)).toBe('ok')
  expect(await why(11)).toContain('空間不夠')

  free = 1005
  expect(await why(10)).toContain('磁碟')
  const node = { projectId, basis: await files.basis(), parentId: null, kind: 'doc', title: '照常' }
  expect(await code(w, ann, 'tree.create_node', node)).toBe('ok')
  w.close()
})

test('space promised to someone who can no longer upload is free again', async () => {
  const w = createWorld(undefined, { fileLimits: { maxProjectBytes: 100 } })
  const ann = w.user('小安')
  const admin = w.user('管理員', { admin: true })
  const bob = w.user('小博')
  const agent = w.agent(ann, 'Rakazo')
  type ProjectId = Awaited<ReturnType<World['createProject']>>
  const ways: Record<string, (projectId: ProjectId) => Promise<unknown>> = {
    'the person leaves the project': (projectId) => w.ok(ann.session, 'members.remove', { projectId, userId: bob.id }),
    'the person may only read now': async (projectId) => w.grant(bob, projectId, 'view', ann),
    'the agent is revoked': () => w.ok(ann.session, 'agents.revoke', { agentId: agent.id }),
    'the account is disabled': () => w.ok(admin.session, 'admin.set_disabled', { userId: bob.id, disabled: true }),
  }
  for (const [why, lose] of Object.entries(ways)) {
    const projectId = await w.createProject(ann)
    w.grant(bob, projectId, 'use', ann)
    w.aina.aina.setGrant({ agent: agent.id }, projectId, 'use', ann.id)
    const start = async (session: TestUser['session']) =>
      (await w.invoke(session, 'files.start_upload', { projectId, folder: '', name: 'x', size: 80, reason: '測試' })).ok
    expect([why, await start(why.includes('agent') ? w.agentSession(agent) : bob.session)]).toEqual([why, true])
    expect([why, await start(ann.session)]).toEqual([why, false])
    await lose(projectId)
    expect([why, await start(ann.session)]).toEqual([why, true])
  }
  w.close()
})

test('one person, with their agents, cannot take every upload a project may have at once', async () => {
  const { w, ann, projectId, files } = await setup()
  const bob = w.user('小博')
  w.grant(bob, projectId, 'use', ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'use' }] }))
  const first = await files.start('0', 1)
  for (let i = 1; i < 100; i++) await files.start(String(i), 1)
  for (let i = 0; i < 100; i++) await w.ok(agent, 'files.upload_url', { projectId, name: `${i}.txt`, reason: '測試' })
  const input = { projectId, folder: '', name: 'x', size: 1 }
  const refused = await w.invoke(ann.session, 'files.start_upload', input)
  expect(refused.ok ? '' : refused.error.message).toContain('最多 200 個')
  expect(await code(w, bob, 'files.start_upload', input)).toBe('ok')
  await w.ok(ann.session, 'files.cancel_upload', { projectId, uploadId: first.uploadId })
  expect(await code(w, ann, 'files.start_upload', input)).toBe('ok')
  w.close()
})

test('the importer’s read gives one exact version and refuses one larger than it asked for', async () => {
  const { w, ann, projectId, files } = await setup()
  const f = await files.upload('資料.csv', 'a,b\n1,2')
  await files.upload('資料.csv', 'a,b\n3,4')
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error('no handle')
  const read = w.aina.services.project.files.read
  const got = read(h.value, { fileId: f.id, version: 1 }, { maxBytes: 100 })
  expect(await new Response(got.stream()).text()).toBe('a,b\n1,2')
  expect(await Bun.file(got.path).text()).toBe('a,b\n1,2')
  expect(read(h.value, { fileId: f.id }, { maxBytes: 100 }).version).toBe(2)
  expect(() => read(h.value, { fileId: f.id }, { maxBytes: 3 })).toThrow()
  w.close()
})
