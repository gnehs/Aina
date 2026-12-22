import { afterEach, expect, spyOn, test } from 'bun:test'
import { filesClient } from '../../testing/files'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

const imageProps = () => ({
  textAlignment: 'left',
  backgroundColor: 'default',
  name: '',
  url: 'aina://file/fl_00000000000000000000000000/1',
  caption: '',
})

/** A 2×1 PNG. */
const png = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEElEQVR4nGP4z8DwnwEIAA0GAf9d0LlPAAAAAElFTkSuQmCC'),
  (c) => c.charCodeAt(0),
)

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'use' }] }))
  const files = filesClient(w, ann, projectId)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: await basis(),
    parentId: null,
    kind: 'doc',
    title: '遊記',
  })
  const call = async (action: string, input: object, at?: number) =>
    w.invoke(agent, action, { projectId, nodeId, basis: at ?? (await basis()), reason: '整理', ...input })
  const ok = async (action: string, input: object) => {
    const r = await call(action, input)
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return (r.value as { written: { id: string; markdown: string }[] }).written
  }
  const insert = (markdown: string, after: string | null = null) =>
    ok('doc.insert_blocks', { afterBlockId: after, markdown })
  const read = async () => (await w.ok<{ markdown: string }>(agent, 'doc.read', { projectId, nodeId })).markdown
  const blocks = async () =>
    (
      await w.ok<{ blocks: { id: string; content: string }[] }>(ann.session, 'doc.blocks', { projectId, nodeId })
    ).blocks.map((b) => JSON.parse(b.content) as { id: string; type: string; props: Record<string, unknown> })
  const put = async (block: { id: string; [key: string]: unknown }, at?: number) =>
    w.invoke(ann.session, 'doc.put_blocks', {
      projectId,
      nodeId,
      basis: at ?? (await basis()),
      puts: [{ blockId: block.id, content: JSON.stringify(block) }],
      deletes: [],
    })
  return { w, ann, agent, files, basis, call, ok, insert, read, blocks, put, projectId, nodeId }
}

test('a library picture goes through Markdown and back with its alt text, width and caption', async () => {
  const s = await setup()
  const f = await s.files.upload('地圖.png', png)
  const line = `![京都 [地圖]](aina://file/${f.id}/1?width=480&size=2x1&caption=%E8%AA%AA%E6%98%8E%20%281%29)`
  const [made] = await s.insert(line)
  const [block] = await s.blocks()
  expect(block?.props).toMatchObject({
    url: `aina://file/${f.id}/1`,
    name: '京都 [地圖]',
    caption: '說明 (1)',
    previewWidth: 480,
    naturalWidth: 2,
    naturalHeight: 1,
  })
  const written = await s.read()
  expect(written).toContain('?width=480&size=2x1&caption=')
  await s.ok('doc.replace_block', { blockId: made?.id, markdown: written })
  expect(await s.blocks()).toEqual([block] as never)
  s.w.close()
})

test('a picture written without its size gets the size of the file', async () => {
  const s = await setup()
  const f = await s.files.upload('a.png', png)
  await s.insert(`![](aina://file/${f.id}/1)`)
  expect(await s.read()).toBe(`![](aina://file/${f.id}/1?size=2x1)\n`)
  s.w.close()
})

test('a file named many times in one write is measured once', async () => {
  const s = await setup()
  const f = await s.files.upload('小圖.png', png)
  const sha256 = new Bun.CryptoHasher('sha256').update(png).digest('hex')
  const line = `![](aina://file/${f.id}/1)`
  const read = spyOn(Bun, 'file')
  const written = await s.insert([line, line, line].join('\n\n'))
  const times = read.mock.calls.filter(([path]) => String(path).includes(sha256)).length
  read.mockRestore()
  expect(written.map((b) => b.markdown.trim())).toEqual(Array(3).fill(`![](aina://file/${f.id}/1?size=2x1)`))
  expect(times).toBe(1)
  s.w.close()
})

test('a person is refused in words for a person', async () => {
  const s = await setup()
  const r = await s.put({ id: crypto.randomUUID(), type: 'image', props: imageProps(), children: [] })
  const said = JSON.stringify(r)
  expect(said).toContain('重新上傳')
  expect(said).not.toContain('create_upload_url')
  s.w.close()
})

test('no write may bring in a picture from anywhere but the library, and each way of writing says so', async () => {
  const s = await setup()
  const svg = await s.files.upload('x.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  const note = await s.files.upload('n.png', 'not a picture')
  const good = await s.files.upload('a.png', png)
  const [there] = await s.insert('段落')
  const bad = [
    'https://example.com/a.png',
    `aina://file/${svg.id}/1`,
    `aina://file/${note.id}/1`,
    `aina://file/${good.id}/2`,
    'aina://file/fl_01JEXAMPLE0000000000000000/1',
  ]
  for (const url of bad) {
    const markdown = `![](${url})`
    for (const r of [
      await s.call('doc.insert_blocks', { afterBlockId: null, markdown }),
      await s.call('doc.replace_block', { blockId: there?.id, markdown }),
      await s.call('doc.replace_span', { find: '段落', replace: markdown }),
    ]) {
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
    const block = {
      id: 'b1',
      type: 'image',
      props: { textAlignment: 'left', backgroundColor: 'default', name: '', url, caption: '' },
      children: [],
    }
    expect(await s.put(block)).toMatchObject({ ok: false, error: { code: 'invalid' } })
  }
  expect(await s.read()).toBe('段落\n')
  s.w.close()
})

test('a picture already in a doc can still be moved and resized after its file is gone or replaced', async () => {
  const s = await setup()
  const f = await s.files.upload('a.png', png)
  await s.insert(`前\n\n![](aina://file/${f.id}/1)`)
  await s.files.write('files.delete', { fileIds: [f.id] })
  const image = (await s.blocks()).find((b) => b.type === 'image')
  if (!image) throw new Error('no picture')
  expect(await s.put({ ...image, props: { ...image.props, previewWidth: 240 } })).toMatchObject({ ok: true })
  await s.ok('doc.replace_span', { find: '前', replace: '改' })
  expect(await s.read()).toContain(`?width=240&size=2x1`)
  s.w.close()
})

test('resizing a picture and editing another paragraph from the same basis both stand', async () => {
  const s = await setup()
  const f = await s.files.upload('a.png', png)
  const written = await s.insert(`段落\n\n![](aina://file/${f.id}/1)`)
  const at = await s.basis()
  const image = (await s.blocks()).find((b) => b.type === 'image')
  if (!image) throw new Error('no picture')
  expect(await s.put({ ...image, props: { ...image.props, previewWidth: 240 } }, at)).toMatchObject({ ok: true })
  const other = await s.call('doc.replace_block', { blockId: written[0]?.id, markdown: '另一段' }, at)
  expect(other).toMatchObject({ ok: true })
  s.w.close()
})

test('export carries the version the doc names, and nothing for a deleted file', async () => {
  const s = await setup()
  const f = await s.files.upload('a.png', png)
  await s.insert(`![圖](aina://file/${f.id}/1)`)
  const exported = () =>
    s.w.ok<{ name: string; lost: { what: string }[] }>(s.ann.session, 'export.run', {
      projectId: s.projectId,
      nodeId: s.nodeId,
      format: 'md',
    })
  await s.files.upload('a.png', 'different bytes')
  expect(await exported()).toMatchObject({ name: '遊記.zip', lost: [] })
  await s.files.write('files.delete', { fileIds: [f.id] })
  const out = await exported()
  expect(out.name).toBe('遊記.md')
  expect(out.lost.map((l) => l.what)).toEqual(['檔案庫裡已經找不到的圖片'])
  s.w.close()
})

test('importing Markdown turns a picture on the web into a link', async () => {
  const s = await setup()
  const f = await s.files.upload('n.md', '![外面的圖](https://example.com/a.png)\n')
  const { nodeId } = await s.files.write<{ nodeId: string }>('import.run', { fileId: f.id, parentId: null })
  const { markdown } = await s.w.ok<{ markdown: string }>(s.ann.session, 'doc.read', {
    projectId: s.projectId,
    nodeId,
  })
  expect(markdown).toBe('[外面的圖](https://example.com/a.png)\n')
  s.w.close()
})
