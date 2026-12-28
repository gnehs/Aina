/** Pages somebody else wrote, drawn in the child. That a child reaches nothing at all is isolate/'s to test. */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPng, writePng } from '../../core/png'
import { createIsolates } from '../../isolate/pool'
import { speckled } from '../../testing/pictures'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import type { PageInput } from './child'
import { checked, createDrawing } from './draw'

setDefaultTimeout(60_000)

const pool = createIsolates({ startMs: 120_000 })
const drawing = createDrawing(pool)
afterAll(() => {
  pool.stop()
  cleanupTempDirs()
})

const most = 2 * 1024 * 1024
const size = { width: 400, height: 200 }
const draw = (html: string, pictures: Record<string, string> = {}, as: PageInput['as'] = [{ type: 'png', most }]) =>
  drawing.page('prj_a', { html, pictures, ...size, as })
const wrong = async (html: string, pictures: Record<string, string> = {}) => {
  const r = await draw(html, pictures)
  return r.ok ? 'drawn' : 'problems' in r ? r.problems : r.why
}
const box = (inside: string, style = 'background:#123456') =>
  `<div style="display:flex;width:400px;height:200px;${style}">${inside}</div>`
const red = writePng(
  8,
  new Uint8Array(8 * 8 * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)),
)
const text = red.toString('base64')

test('it shows the pictures it is given, those within it, and the icons', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#00ff00"/></svg>'
  const at = (src: string) => `<img src="${src}" style="width:100px;height:200px">`
  const inside = ['./assets/my%20red.png', 'green.svg', `data:image/png;base64,${text}`, 'icon:stop#ffffff'].map(at)
  const r = await draw(`<!doctype html><html><body style="margin:0">${box(inside.join(''))}</body></html>`, {
    'assets/my red.png': text,
    'green.svg': Buffer.from(svg).toString('base64'),
  })
  if (!r.ok) throw new Error(JSON.stringify(r))
  const { data, channels, width } = readPng(await new Bun.Image(r.bytes).png().bytes())
  const colour = (x: number) => {
    const i = (100 * width + x) * channels
    return Buffer.from(data.subarray(i, i + 3)).toString('hex')
  }
  expect([50, 150, 250].map(colour)).toEqual(['ff0000', '00ff00', 'ff0000'])
  expect(Buffer.from(data).includes(Buffer.from('ffffffff', 'hex'))).toBe(true)
})

test('it says what it could not show, and draws nothing then', async () => {
  const img = (src: string) => box(`<img src="${src}" style="width:9px;height:9px"><b>a</b>`)
  const bad = Buffer.from('no picture').toString('base64')
  expect(await wrong(img('cat.png'))).toEqual([{ why: 'missing', what: 'cat.png' }])
  expect(await wrong(img('100%.png'))).toEqual([{ why: 'missing', what: '100%.png' }])
  expect(await wrong(img('constructor'))).toEqual([{ why: 'missing', what: 'constructor' }])
  expect(await wrong(img('bad.png'), { 'bad.png': bad })).toEqual([{ why: 'picture', what: 'bad.png' }])
  const cut = red.subarray(0, 60).toString('base64')
  expect(await wrong(img('cut.png'), { 'cut.png': cut })).toMatchObject([{ why: 'unreadable' }])
  expect(await wrong(img('icon:no-such'))).toEqual([{ why: 'icon', what: 'no-such' }])
  expect(await wrong(box('<b>한글</b>'))).toMatchObject([{ why: 'letters' }])
  expect(await wrong('')).toEqual([{ why: 'blank' }])
  expect(await wrong(box(''))).toEqual([{ why: 'blank' }])
})

test('it gets nothing from outside: not from the network, and not from a file of this machine', async () => {
  let asked = 0
  using site = Bun.serve({
    port: 0,
    fetch() {
      asked++
      return new Response(new Uint8Array(red))
    },
  })
  const file = join(tempDir('aina-drawing'), 'secret.png')
  writeFileSync(file, red)
  const ways = (src: string) => [
    box(`<img src="${src}" style="width:9px;height:9px">a`),
    `<style>.a{background-image:url("${src}")}</style>${box('<i class="a" style="width:9px;height:9px"></i>a')}`,
  ]
  for (const src of [`${site.url}a.png`, `//${site.url.host}/a.png`, `file://${file}`]) {
    for (const html of ways(src)) expect(await wrong(html)).toEqual([{ why: 'outside', what: src }])
  }
  for (const src of [file, `../../../../../../..${file}`]) {
    for (const html of ways(src)) expect(await wrong(html)).toMatchObject([{ why: 'missing' }])
  }
  // What an SVG or a style asks for by itself never leaves either, whether or not it is said.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><image href="${site.url}b.png" width="9" height="9"/></svg>`
  await draw(box('<img src="a.svg" style="width:9px;height:9px">a'), { 'a.svg': Buffer.from(svg).toString('base64') })
  await draw(
    `<style>@import url("${site.url}c.css");@font-face{font-family:x;src:url("${site.url}d")}</style>${box('<i style="font-family:x">a</i>')}`,
  )
  expect(asked).toBe(0)
})

test('nothing in it runs', async () => {
  const still = await draw(box('<b>a</b>'))
  const loud = await draw(
    `<script>document.body.innerHTML = 'b'; while (true) {}</script>${box('<b onclick="x()">a</b>')}`,
  )
  expect(still.ok && loud.ok && still.bytes.equals(loud.bytes)).toBe(true)
})

test('a page that breaks the drawing leaves the next one as it was', async () => {
  const good = box('<b>a</b>')
  const before = await draw(good)
  const vast = box('<div style="width:9000000px;height:9000000px;filter:blur(900px);background:red">a</div>')
  // This one breaks takumi itself, and its process with it.
  const deep = '<div style="opacity:.5;filter:blur(200px)">'.repeat(300)
  expect(await wrong(box(`${deep}a`))).not.toBe('drawn')
  for (const html of ['<div>'.repeat(3000), vast, '<', '\0'.repeat(2000), box('<b>a</b>'.repeat(4000))])
    await draw(html)
  const after = await draw(good)
  expect(before.ok && after.ok && before.bytes.equals(after.bytes)).toBe(true)
})

test('it comes as the first kind in which it is small enough, or not at all', async () => {
  const photo = { 'p.png': speckled(400, 200).toString('base64') }
  const page = box('<img src="p.png" style="width:400px;height:200px">')
  const types = ['png', 'jpeg', 'webp'] as const
  for (const type of types) expect(await draw(page, photo, [{ type, most }])).toMatchObject({ ok: true, type })
  const tight = [{ type: 'png', most: 1000 } as const]
  expect(await draw(page, photo, [...tight, { type: 'jpeg', most }])).toMatchObject({ ok: true, type: 'jpeg' })
  expect(await draw(page, photo, tight)).toEqual({ ok: false, problems: [{ why: 'large' }] })
})

test('what a child gives is only taken when it is what it says it is', () => {
  const asked = { width: 8, height: 8, as: [{ type: 'png', most }] } as const
  const fine = { ok: true, type: 'png', ground: '#ff0000', base64: text } as const
  expect(checked(fine, asked)).toMatchObject({ ok: true })
  expect(checked(fine, { ...asked, width: 9 })).toEqual({ ok: false, why: 'failed' })
  for (const bad of [
    { ground: 'red;background:url(//x)' },
    { type: 'jpeg' },
    { type: 'webp' },
    { base64: '' },
  ] as const) {
    expect(checked({ ...fine, ...bad }, asked)).toEqual({ ok: false, why: 'failed' })
  }
  for (const problems of [[], [{ why: 'missing', what: 'x'.repeat(501) }], Array(11).fill({ why: 'blank' })] as const) {
    expect(checked({ ok: false, problems }, asked)).toEqual({ ok: false, why: 'failed' })
  }
})
