/** A document as a PDF (docs/decisions/87), as far as no browser is needed: pdf-live.test.ts prints. */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { newId } from '../core/ids'
import type { DocBlock } from '../kinds/doc/blocks'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type WorldOptions } from '../testing/world'
import { writePage } from './page'

afterEach(cleanupTempDirs)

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

const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' } as const
const words = (text: string) => [{ type: 'text' as const, text, styles: {} }]

describe('the page a PDF is printed from', () => {
  const page = async (title: string, blocks: DocBlock[], doc: { images?: object; titles?: object } = {}) => {
    const out = new PassThrough()
    const parts: Buffer[] = []
    out.on('data', (c: Buffer) => parts.push(c))
    const all = blocks.map((block) => ({ block, md: '' }))
    const lost = writePage(
      out,
      title,
      { blocks: all, images: {}, titles: {}, ...doc } as never,
      'https://aina.test',
      'ja',
      [],
    ).lost
    out.end()
    await new Promise((resolve) => out.once('end', resolve))
    return { html: Buffer.concat(parts).toString(), lost: lost.map((l) => l.what) }
  }

  test('every word is escaped, wherever it was written', async () => {
    const bad = `</style><script>x</script>"'&`
    const cell = {
      type: 'tableCell' as const,
      content: words(bad),
      props: { colspan: 1 as const, rowspan: 1 as const, ...plain },
    }
    const { html } = await page(
      bad,
      [
        { id: 'a', type: 'paragraph', props: plain, content: words(bad), children: [] },
        {
          id: 'b',
          type: 'paragraph',
          props: plain,
          content: [{ type: 'link', href: `https://example.com/?q="><script>`, content: words(bad) }],
          children: [],
        },
        { id: 'c', type: 'codeBlock', props: { language: '' }, content: words(bad), children: [] },
        {
          id: 'd',
          type: 'table',
          props: { textColor: 'default' },
          content: { type: 'tableContent', columnWidths: [null], headerRows: 1, rows: [{ cells: [cell] }] },
          children: [],
        },
        {
          id: 'e',
          type: 'image',
          props: {
            textAlignment: 'left',
            backgroundColor: 'default',
            name: bad,
            caption: bad,
            url: '/api/files/get/x',
          },
          children: [],
        },
        { id: 'f', type: 'embed', props: { kind: 'database', target: 'n1', view: '' }, children: [] },
      ],
      { images: { e: { path: '/x', name: bad, mime: 'image/png', size: 1, number: 0 } }, titles: { f: bad } },
    )
    expect(html).not.toContain('<script')
    expect(html.match(/<\/style>/g)).toHaveLength(1)
    // Title twice, then the paragraph, link text, code, cell, alt, caption and embed.
    expect(html.match(/&lt;\/style&gt;&lt;script&gt;x&lt;\/script&gt;&quot;&#39;&amp;/g)).toHaveLength(9)
    expect(html).toContain('href="https://example.com/?q=&quot;&gt;&lt;script&gt;"')
    expect(html).toContain('<img src="/p/0" alt=')
    expect(html).toContain('<html lang="ja">')
  })

  test('an embed the reader cannot see says nothing of itself, and what cannot be shown is listed', async () => {
    const image = { textAlignment: 'left', backgroundColor: 'default', url: '/api/files/get/x' } as const
    const { html, lost } = await page(
      '標題',
      [
        { id: 'a', type: 'embed', props: { kind: 'database', target: 'secret', view: '' }, children: [] },
        { id: 'b', type: 'image', props: { ...image, name: '舊圖', caption: '不見了' }, children: [] },
        { id: 'c', type: 'image', props: { ...image, name: 'x.tif', caption: '掃描' }, children: [] },
      ],
      { images: { c: { path: '/x', name: 'x.tif', mime: 'image/tiff', size: 1 } } },
    )
    expect(html).toContain('<p class="embed">嵌入的內容</p>')
    expect(html).not.toContain('secret')
    expect(html).not.toContain('<img')
    expect(lost).toEqual([
      '嵌入的內容只留下標題',
      '檔案庫裡已經找不到的圖片',
      'PDF 放不下的圖片（格式不支援或太大），只留說明文字',
    ])
  })
})

describe('without a browser service', () => {
  test('a PDF is refused with the reason before anything is made, and the other formats still work', async () => {
    const s = await setup()
    const nodeId = await s.doc('京都', '清水寺')
    const why = '這台 Aina 沒有開瀏覽器服務，所以不能存成 PDF。管理員可以開啟'
    const input = { projectId: s.projectId, nodeId, format: 'pdf' }
    expect(await s.w.invoke(s.ann.session, 'export.run', input)).toMatchObject({ ok: false, error: { message: why } })
    const save = await s.w.invoke(s.ann.session, 'export.save', { ...input, basis: await s.basis() })
    expect(save).toMatchObject({ ok: false, error: { message: why } })
    expect(existsSync(s.w.aina.paths.project(s.projectId as never).exports)).toBe(false)
    expect(await s.w.ok(s.ann.session, 'export.pdf_ready', {})).toEqual({ why })
    await s.w.ok(s.ann.session, 'export.run', { ...input, format: 'docx' })
    s.w.close()
  })
})
