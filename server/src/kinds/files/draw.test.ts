/** Pictures an agent draws into the library. What the child itself may do is apps/drawing/'s to test. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { skillsIn } from '../../actions/skills'
import { type FileId, newId } from '../../core/ids'
import { imageSizeOf } from '../../core/image-size'
import { languages } from '../../core/languages'
import { writePng } from '../../core/png'
import { filesClient } from '../../testing/files'
import { speckled } from '../../testing/pictures'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import { pictureLimits } from './draw'

setDefaultTimeout(60_000)

const w = createWorld()
const ann = w.user('小安')
const agent = w.agentSession(w.agent(ann, '小幫手'))
let projectId: Awaited<ReturnType<typeof w.createProject>>
let elsewhere: typeof projectId
beforeAll(async () => {
  projectId = await w.createProject(ann)
  elsewhere = await w.createProject(ann)
})
afterAll(() => {
  w.close()
  cleanupTempDirs()
})

type Drawn = {
  file: { id: FileId; name: string; folder: string; version: number; mime: string; updatedBy: unknown }
  picture: { mime: string; base64: string }
}
const size = { width: 300, height: 200 }
const page = (inside: string) =>
  `<div style="display:flex;width:300px;height:200px;background:#123456;color:#fff">${inside}</div>`
const files = (of = projectId) => filesClient(w, ann, of)
const list = async () => (await files().list()).files
async function draw(html: string, more: object = {}, who = agent) {
  const { basis } = await files().list()
  const input = { projectId, basis, html, ...size, name: 'a.png', reason: '畫一張圖', ...more }
  return w.invoke(who, 'files.draw', input)
}
async function drawn(html: string, more: object = {}): Promise<Drawn> {
  const r = await draw(html, more)
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value as Drawn
}
const refused = async (html: string, more: object = {}, who = agent) => {
  const r = await draw(html, more, who)
  if (r.ok) throw new Error('it was drawn')
  return r.error
}
const red = writePng(
  8,
  new Uint8Array(8 * 8 * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)),
)
const pictureOf = (id: string) => page(`<img src="file:${id}" style="width:100px;height:200px">`)

describe('an agent draws a picture', () => {
  test('sees it, draws it again under the same name, and each is a version that can be undone', async () => {
    const mcp = await w.mcp(agent)
    const call = async (html: string, more: object = {}) => {
      const { basis } = await files().list()
      const input = { projectId, basis, html, ...size, folder: '海報', name: '市集.png', reason: '畫海報', ...more }
      return mcp.call('draw_picture', input)
    }
    const look = await call(page('<b>市集</b>'), { dry_run: true })
    expect(look.images).toHaveLength(1)
    // What was only looked at takes no room.
    expect(await files().list()).toMatchObject({ files: [], usage: { usedBytes: 0 } })

    const first = await call(page('<b>市集</b>'))
    expect(first.images).toEqual(look.images)
    expect(first.text).not.toContain('base64')
    const again = await call(page('<b>週末市集</b>'))
    expect(again.images[0]?.data).not.toBe(first.images[0]?.data ?? '')
    expect(await list()).toMatchObject([{ folder: '海報', name: '市集.png', version: 2 }])
    // The same picture once more is no change.
    await call(page('<b>週末市集</b>'))
    expect(await list()).toMatchObject([{ version: 2 }])
    await mcp.close()

    const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
    await w.ok(ann.session, 'history.undo', { projectId, changeId: changes[0]?.id })
    expect(await list()).toMatchObject([{ version: 1 }])
  })

  test('the name decides the format, and what is kept is what was shown', async () => {
    for (const [name, mime] of [
      ['a.png', 'image/png'],
      ['a.JPG', 'image/jpeg'],
      ['a.webp', 'image/webp'],
    ] as const) {
      const { file, picture } = await drawn(page('<b>a</b>'), { name, folder: '格式' })
      const bytes = Buffer.from(picture.base64, 'base64')
      expect([file.mime, picture.mime, imageSizeOf(bytes, bytes.length)]).toMatchObject([mime, mime, size])
      expect(file.updatedBy).toMatchObject({ kind: 'agent' })
      expect(Buffer.from(await (await files().content(file)).arrayBuffer()).equals(bytes)).toBe(true)
    }
    for (const name of ['a', 'a.svg', 'a.pdf']) expect((await refused(page('a'), { name })).code).toBe('invalid')
  })

  test('it can show pictures of the library, of the project it is in', async () => {
    const mine = await files().upload('紅.png', new Uint8Array(red))
    const { picture } = await drawn(pictureOf(mine.id), { folder: '素材' })
    const without = await drawn(page('<b>a</b>'), { folder: '素材' })
    expect(picture.base64).not.toBe(without.picture.base64)
    const words = await files().upload('字.txt', '不是圖')
    expect((await refused(pictureOf(words.id))).message).toContain('不是看得懂的')
  })

  test('one in the trash, one of another project and one that never was are all the same to it', async () => {
    const theirs = await files(elsewhere).upload('紅.png', new Uint8Array(red))
    const gone = await files().upload('丟掉.png', new Uint8Array(red))
    await files().write('files.delete', { fileIds: [gone.id] })
    const said = async (id: string) => {
      const { code, message } = await refused(pictureOf(id))
      expect(message).toContain(id)
      return [code, message.replaceAll(id, 'ID')]
    }
    const never = await said(newId.file())
    for (const id of [theirs.id, gone.id, `${newId.file()}.png`, 'photo']) expect(await said(id)).toEqual(never)
    // Only what is shown is looked up.
    await drawn(page(`<b>file:${newId.file()}</b>`), { dry_run: true })
  })

  test('one drawn on what has changed since is refused, and changes nothing', async () => {
    const { basis } = await files().list()
    await drawn(page('<b>a</b>'), { name: '同時.png' })
    expect((await refused(page('<b>b</b>'), { name: '同時.png', basis })).code).toBe('conflict')
    expect((await list()).find((f) => f.name === '同時.png')).toMatchObject({ version: 1 })
  })

  test('whoever may only read cannot draw, and a stranger learns nothing', async () => {
    const before = await list()
    w.letAgents(ann, projectId, 'read')
    expect((await refused(page('<b>a</b>'))).code).toBe('forbidden')
    w.letAgents(ann, projectId, 'private')
    expect((await refused(page('<b>a</b>'))).code).toBe('not_found')
    w.letAgents(ann, projectId, 'write')
    expect((await refused(page('<b>a</b>'), {}, w.user('路人').session)).code).toBe('not_found')
    const { basis } = await files().list()
    const unsaid = await w.invoke(agent, 'files.draw', { projectId, basis, html: page('a'), ...size, name: 'b.png' })
    expect(unsaid).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await list()).toEqual(before)
  })

  test('there is an end to how much', async () => {
    expect((await refused(page('a'.repeat(65 * 1024)))).code).toBe('invalid')
    expect((await refused(page('a'), { width: pictureLimits.side + 1 })).code).toBe('invalid')
    expect((await refused(page('a'), { height: 1 })).code).toBe('invalid')
    const many = await Promise.all(
      Array.from({ length: pictureLimits.files + 1 }, async (_, i) => {
        const { id } = await files().upload(`${i}.png`, new Uint8Array(red), '很多')
        return `<img src="file:${id}" style="width:9px;height:9px">`
      }),
    )
    expect((await refused(page(many.join('')))).message).toContain(`${pictureLimits.files} 個檔案`)
    const big = await files().upload('大.png', Buffer.concat([red, Buffer.alloc(pictureLimits.fileBytes)]))
    expect((await refused(pictureOf(big.id))).message).toContain('8 MB')
    // Noise does not get smaller as a PNG.
    const noise = await files().upload('雜訊.png', new Uint8Array(speckled(1400, 1400)))
    const wide = `<img src="file:${noise.id}" style="width:2000px;height:2000px">`
    const large = { width: 2000, height: 2000 }
    expect((await refused(wide, large)).message).toContain('.jpg')
  })
})

test('the examples of draw-picture are drawn as they are, in every language', async () => {
  for (const language of languages) {
    const skill = skillsIn(language).get('draw-picture')
    const sizes = [...(skill?.content ?? '').matchAll(/\((\w+\.html)\) \| (\d+) × (\d+)/g)]
    expect(sizes).toHaveLength(3)
    for (const [, path = '', width, height] of sizes) {
      const html = skill?.files.get(path) ?? ''
      const r = await draw(html, { width: Number(width), height: Number(height), dry_run: true })
      expect([language, path, r.ok || r.error.message]).toEqual([language, path, true])
    }
  }
})
