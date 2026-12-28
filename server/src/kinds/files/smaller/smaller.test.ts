/**
 * What the child makes of each kind of picture. The two HEIC files were made from a 96×64 drawing, blue with
 * a red square at the top left: turned.heic from a JPEG that says it lies on its side (`sips -s format heic`),
 * wide.heic with a Display P3 profile written for these tests (`sips -s format heic -m`). largest.heic is one
 * flat colour, 8000×8000: the most pixels a picture may have.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPng } from '../../../core/png'
import { createIsolates } from '../../../isolate/pool'
import {
  chunkOf,
  chunksOf,
  exif,
  fromCamera,
  jpegOf,
  pngWith,
  speckled,
  told,
  webpWith,
} from '../../../testing/pictures'
import { cleanupTempDirs, tempDir } from '../../../testing/tmp'
import { heicProfile } from './heic'
import { smallerMaker } from './make'

setDefaultTimeout(60_000)

const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name))
const pool = createIsolates({ startMs: 120_000 })
const make = smallerMaker(pool)
let dir = ''
beforeAll(() => {
  dir = tempDir('aina-smaller')
})
afterAll(() => {
  pool.stop()
  cleanupTempDirs()
})

let n = 0
async function smaller(bytes: Uint8Array, side = 640) {
  const from = join(dir, `${++n}`)
  const to = `${from}.webp`
  writeFileSync(from, bytes)
  const attempt = await make('project', { from, to, side })
  const webp = attempt.kind === 'made' ? readFileSync(to) : null
  return { attempt: attempt.kind, webp, wrote: existsSync(to) }
}

/** Where the red square is in a picture: which of its four corners. */
async function look(webp: Buffer) {
  const { width, height, channels, data } = readPng(await new Bun.Image(webp).png().bytes())
  const red = (x: number, y: number) => {
    const at = (y * width + x) * channels
    return (data[at] ?? 0) > 150 && (data[at + 2] ?? 255) < 100
  }
  const corners = { 'top left': [4, 4], 'top right': [width - 5, 4], 'bottom left': [4, height - 5] } as const
  return {
    size: `${width}×${height}`,
    red: Object.entries(corners).flatMap(([name, [x, y]]) => (red(x, y) ? [name] : [])),
  }
}

describe('HEIC', () => {
  test('comes out as a WebP standing as the camera meant', async () => {
    const { webp } = await smaller(fixture('turned.heic'))
    expect(webp && (await look(webp))).toEqual({ size: '64×96', red: ['top right'] })
  })

  test('keeps the colour profile its pixels are in', async () => {
    const source = fixture('wide.heic')
    const profile = heicProfile(source)
    expect(profile?.toString('latin1')).toContain('Aina test P3')
    const { webp } = await smaller(source, 48)
    expect(webp && chunkOf(webp, 'ICCP')).toEqual(profile)
    expect(webp && (await look(webp))).toEqual({ size: '48×32', red: ['top left'] })
  })

  // Both, because the second meets a process the first has been in.
  test('the largest that is allowed fits in the memory a child may take, time after time', async () => {
    for (const side of [2560, 640]) expect((await smaller(fixture('largest.heic'), side)).attempt).toBe('made')
  })

  test('one that is cut short or claims to be enormous is left as it is', async () => {
    const whole = fixture('wide.heic')
    expect((await smaller(whole.subarray(0, 400))).attempt).toBe('original')
    const huge = Buffer.from(whole)
    const size = huge.indexOf('ispe') + 8
    huge.writeUInt32BE(30_000, size)
    huge.writeUInt32BE(30_000, size + 4)
    expect((await smaller(huge)).attempt).toBe('original')
  })

  test('no length in the file leads the reading of its profile outside it', () => {
    const whole = fixture('wide.heic')
    // Every byte of its description of itself in turn made as large as a byte can be, and every cut.
    for (let at = 0; at < whole.length; at++) {
      const bent = Buffer.from(whole)
      bent[at] = 0xff
      expect((heicProfile(bent)?.length ?? 0) <= whole.length).toBe(true)
      expect((heicProfile(whole.subarray(0, at))?.length ?? 0) <= at).toBe(true)
    }
  })
})

test('a JPEG comes out upright, with nothing of what the camera noted', async () => {
  const photo = fromCamera(await jpegOf(speckled(900, 600)), 6)
  expect(photo.includes(told) && photo.includes('Exif')).toBe(true)
  const { webp } = await smaller(photo)
  expect(webp && (await new Bun.Image(webp).metadata())).toMatchObject({ width: 427, height: 640, format: 'webp' })
  expect(webp && chunksOf(webp)).toEqual(['VP8 '])
  expect(webp?.includes(told) || webp?.includes('Exif')).toBe(false)
})

test('a PNG and a WebP that say which way up they are stand that way', async () => {
  const drawing = speckled(90, 60)
  const png = await smaller(pngWith(drawing, 'eXIf', exif(6)))
  const webp = await smaller(await webpWith(drawing, 0x08, exif(8)))
  for (const made of [png, webp]) {
    expect(made.webp && (await new Bun.Image(made.webp).metadata())).toMatchObject({ width: 60, height: 90 })
    expect(made.webp && chunksOf(made.webp).includes('EXIF')).toBe(false)
  }
})

test('a picture smaller than asked for is not made larger', async () => {
  const { webp } = await smaller(speckled(90, 60), 2560)
  expect(webp && (await new Bun.Image(webp).metadata())).toMatchObject({ width: 90, height: 60 })
})

test('a moving, broken or oversized picture has no smaller one', async () => {
  const drawing = speckled(64, 64)
  const huge = Buffer.from(drawing)
  huge.writeUInt32BE(100_000, 16)
  huge.writeUInt32BE(100_000, 20)
  for (const bytes of [
    await webpWith(drawing, 0x02),
    pngWith(drawing, 'acTL', Buffer.alloc(8)),
    drawing.subarray(0, 200),
    huge,
    Buffer.from('not a picture'),
  ]) {
    expect(await smaller(bytes)).toMatchObject({ attempt: 'original', wrote: false })
  }
})
