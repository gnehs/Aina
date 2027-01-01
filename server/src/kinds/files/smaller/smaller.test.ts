/**
 * What the child makes of each kind of picture. The two HEIC files were made from a 96×64 drawing, blue with
 * a red square at the top left: turned.heic from a JPEG that says it lies on its side (`sips -s format heic`),
 * wide.heic with a Display P3 profile written for these tests (`sips -s format heic -m`). largest.heic is one
 * flat colour, 8000×8000: the most pixels a picture may have.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageSizeOf } from '../../../core/image-size'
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
import { printablePicture, smallerMaker } from './make'
import { unpackedPng } from './png'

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
  const corners = {
    'top left': [4, 4],
    'top right': [width - 5, 4],
    'bottom right': [width - 5, height - 5],
    'bottom left': [4, height - 5],
  } as const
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

  // Each in a child of its own: one that has held this much is replaced.
  test('the largest that is allowed fits in the memory a child may take, at both sizes', async () => {
    for (const side of [2560, 640]) expect((await smaller(fixture('largest.heic'), side)).attempt).toBe('made')
  })

  test('one child makes one ordinary picture after another', async () => {
    // Whatever ran before, the child this one leaves behind is a small one.
    const used: number[][] = []
    for (const name of ['turned.heic', 'wide.heic', 'turned.heic']) {
      expect((await smaller(fixture(name))).attempt).toBe('made')
      used.push(pool.processes())
    }
    expect(used[0]).toHaveLength(1)
    expect(used).toEqual(Array(3).fill(used[0]))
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

test('a JPEG with more notes before its frame than the head of a file is read for has a smaller one', async () => {
  // Ten application segments of 64 KB each.
  const notes = Buffer.alloc(65_004)
  notes.writeUInt32BE(0xffe5_fdea)
  const jpeg = await jpegOf(speckled(900, 600))
  const padded = (of: Buffer) => Buffer.concat([of.subarray(0, 2), ...Array(10).fill(notes), of.subarray(2)])
  const { webp } = await smaller(padded(jpeg))
  expect(webp && (await new Bun.Image(webp).metadata())).toMatchObject({ width: 640, height: 427 })
  // Its size is still asked before it is decoded.
  const huge = Buffer.from(jpeg)
  huge.writeUInt32BE(0x7530_7530, huge.indexOf(Buffer.from([0xff, 0xc0])) + 5)
  expect((await smaller(padded(huge))).attempt).toBe('original')
})

/**
 * Where the red corner of the stored picture is shown, for each EXIF orientation from 1 to 8, and whether
 * that lays the picture on its side.
 */
const shownAt = [
  ['top left', false],
  ['top right', false],
  ['bottom right', false],
  ['bottom left', false],
  ['top left', true],
  ['top right', true],
  ['bottom right', true],
  ['bottom left', true],
] as const

test.each([1, 2, 3, 4, 5, 6, 7, 8])('a picture of orientation %d stands that way in every format', async (turn) => {
  const rgba = new Uint8Array(90 * 60 * 4)
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 90; x++) rgba.set(x < 30 && y < 20 ? [220, 0, 0, 255] : [0, 0, 220, 255], (y * 90 + x) * 4)
  }
  const drawing = unpackedPng(90, 60, rgba, false, null)
  const [corner, sideways] = shownAt[turn - 1] ?? shownAt[0]
  for (const bytes of [
    pngWith(drawing, 'eXIf', exif(turn)),
    await webpWith(drawing, 0x08, exif(turn)),
    fromCamera(await jpegOf(drawing), turn),
  ]) {
    const { webp } = await smaller(bytes)
    expect(webp && (await look(webp))).toEqual({ size: sideways ? '60×90' : '90×60', red: [corner] })
    expect(webp && chunksOf(webp).includes('EXIF')).toBe(false)
  }
})

test('for a PDF a photo comes out as a JPEG and a drawing as a PNG, which a PDF takes as they are', async () => {
  const dir = tempDir('aina-smaller')
  const drawing = speckled(120, 80)
  const sources = {
    'photo.jpg': await jpegOf(drawing),
    'photo.webp': await new Bun.Image(drawing).webp({ quality: 80 }).bytes(),
    'exact.webp': await new Bun.Image(drawing).webp({ lossless: true }).bytes(),
    'drawing.png': drawing,
    'broken.png': drawing.subarray(0, 40),
  }
  const made: Record<string, string | null> = {}
  for (const [name, bytes] of Object.entries(sources)) {
    writeFileSync(join(dir, name), bytes)
    const to = join(dir, `${name}.out`)
    const type = await printablePicture('u_print', { from: join(dir, name), to, side: 60 })
    if (type) expect(imageSizeOf(readFileSync(to))).toMatchObject({ width: 60, height: 40 })
    made[name] = type
  }
  expect(made).toEqual({
    'photo.jpg': 'image/jpeg',
    'photo.webp': 'image/jpeg',
    'exact.webp': 'image/png',
    'drawing.png': 'image/png',
    'broken.png': null,
  })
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
