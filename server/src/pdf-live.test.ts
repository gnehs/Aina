/** A document as a PDF, printed by a real Chromium. How that one is kept in is browser/print.test.ts's to show. */
import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { findChromium } from './browser/launch'
import { newId } from './core/ids'
import type { Lost } from './exports/shape'
import { filesClient } from './testing/files'
import { jpegOf, speckled } from './testing/pictures'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld, type WorldOptions } from './testing/world'

afterEach(cleanupTempDirs)

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)
type Saved = { file: { id: string; name: string; mime: string; folder: string }; lost: Lost[] }
type Exported = { url: string; name: string; mime: string; lost: Lost[] }
const annId = newId.user()

async function setup(options: WorldOptions = {}) {
  const w = createWorld(undefined, options)
  const ann = w.user('小安', { id: annId })
  const projectId = await w.createProject(ann)
  const files = filesClient(w, ann, projectId)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const write = async <T>(action: string, input: object) =>
    w.ok<T>(ann.session, action, { projectId, basis: await basis(), ...input })
  const doc = async (title: string, markdown: string) => {
    const { id } = await write<{ id: string }>('tree.create_node', { parentId: null, kind: 'doc', title })
    await write('doc.insert_blocks', { nodeId: id, afterBlockId: null, markdown })
    return id
  }
  return { w, ann, projectId, files, basis, write, doc }
}

describe.skipIf(!exe)('with a browser service', () => {
  const browser = { browser: { ...process.env } }

  test('whoever may view can download it, and only whoever may write can put it in the library', async () => {
    const s = await setup(browser)
    const nodeId = await s.doc('京都', '清水寺')
    const bob = s.w.user('阿寶')
    s.w.grant(bob, s.projectId, 'view', s.ann)
    const input = { projectId: s.projectId, nodeId, format: 'pdf' }
    expect(await s.w.ok(bob.session, 'export.pdf_ready', {})).toEqual({ why: null })
    const out = await s.w.ok<Exported>(bob.session, 'export.run', input)
    expect(out).toMatchObject({ name: '京都.pdf', mime: 'application/pdf' })
    const got = await s.files.curl(out.url)
    expect(
      Buffer.from(await got.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-')
    expect(await s.w.invoke(bob.session, 'export.save', { ...input, basis: await s.basis() })).toMatchObject({
      ok: false,
    })
    const saved = await s.write<Saved>('export.save', { nodeId, format: 'pdf' })
    expect(saved.file).toMatchObject({ name: '京都.pdf', mime: 'application/pdf', folder: '匯出' })
    await s.w.aina.browser.stop()
    s.w.close()
  }, 60_000)

  test('Chinese, English and Japanese are drawn with the fonts that come along, which every reader can search', async () => {
    const s = await setup(browser)
    const nodeId = await s.doc(
      '京都旅行手冊',
      // Japanese and simplified Chinese in a Traditional Chinese document, and code.
      '**集合**在京都車站，網站 https://example.com\n\n京都駅の改札口で待ち合わせ。约好了\n\n`unbroken-reference-number`\n\n```\n註：一行見\n```',
    )
    const out = await s.w.ok<Exported>(s.ann.session, 'export.run', { projectId: s.projectId, nodeId, format: 'pdf' })
    const pdf = Buffer.from(await (await s.files.curl(out.url)).arrayBuffer()).toString('latin1')
    // A CFF font of the machine comes out as Type 3, which PDFKit breaks words apart in.
    expect(pdf).not.toContain('/Subtype /Type3')
    const fonts = [...pdf.matchAll(/\/BaseFont \/[A-Z]+\+([^\s/>]+)/g)].map(([, name = '']) => name.split('-')[0])
    expect(fonts).toContain('NotoSansTC')
    // What Traditional Chinese does not have comes from another of them, not from the machine.
    expect(fonts).toContain('NotoSansSC')
    expect(fonts.filter((name) => /PingFang|Hiragino|CJK/.test(name ?? ''))).toEqual([])
    // Code keeps a fixed width: the fonts that come along have none, so it is the machine's.
    expect(fonts.filter((name) => /Mono|Menlo/.test(name ?? ''))).not.toEqual([])
    await s.w.aina.browser.stop()
    s.w.close()
  }, 60_000)

  test('photos go in as JPEG, a WebP among them, drawn pictures stay exact, and a deleted one is listed', async () => {
    const s = await setup(browser)
    const png = speckled(900, 600)
    const webp = await new Bun.Image(png).webp({ quality: 80 }).bytes()
    const uploaded = [
      await s.files.upload('photo.jpg', await jpegOf(png)),
      await s.files.upload('photo.webp', webp),
      await s.files.upload('drawing.png', png),
      await s.files.upload('gone.png', speckled(20, 20)),
    ]
    const nodeId = await s.doc('照片', uploaded.map((f) => `![${f.name}](aina://file/${f.id}/1)`).join('\n\n'))
    await s.write('files.delete', { fileIds: [uploaded[3]?.id] })
    const out = await s.w.ok<Exported>(s.ann.session, 'export.run', { projectId: s.projectId, nodeId, format: 'pdf' })
    const pdf = Buffer.from(await (await s.files.curl(out.url)).arrayBuffer()).toString('latin1')
    expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(3)
    expect(pdf.match(/\/DCTDecode/g)).toHaveLength(2)
    expect(out.lost.map((l) => l.what)).toEqual(['檔案庫裡已經找不到的圖片'])
    // The page and the copies of the pictures went with the work folder.
    expect(readdirSync(s.w.aina.paths.project(s.projectId as never).exports)).toHaveLength(1)
    await s.w.aina.browser.stop()
    s.w.close()
  }, 60_000)
})
