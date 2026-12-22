import { expect, test } from 'bun:test'
import { headerBytes, imageSizeOf } from './image-size'

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)))
const le = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >> (8 * i)) & 0xff)
const be = (n: number, size: number) => le(n, size).reverse()
const pad = (n: number) => Array<number>(n).fill(0)

/** A JPEG stored 400 wide and 300 high, with a camera's note of which way up it goes. */
const jpeg = (orientation: number) =>
  bytes(
    [0xff, 0xd8, 0xff, 0xe1],
    be(34, 2),
    'Exif',
    [0, 0],
    'II',
    le(42, 2),
    le(8, 4),
    le(1, 2),
    le(0x0112, 2),
    le(3, 2),
    le(1, 4),
    le(orientation, 4),
    le(0, 4),
    [0xff, 0xc0],
    be(17, 2),
    [8],
    be(300, 2),
    be(400, 2),
    pad(12),
  )

test('a JPEG turned on its side by its camera is measured as it is shown', () => {
  expect(imageSizeOf(jpeg(1))).toEqual({ type: 'jpg', width: 400, height: 300 })
  expect(imageSizeOf(jpeg(6))).toEqual({ type: 'jpg', width: 300, height: 400 })
})

test('each kind of WebP and an AVIF say their size', () => {
  const riff = (chunk: string, data: number[]) => bytes('RIFF', pad(4), 'WEBP', chunk, pad(4), data, pad(8))
  const extended = riff('VP8X', [...pad(4), ...le(639, 3), ...le(479, 3)])
  const lossy = riff('VP8 ', [...pad(6), ...le(640, 2), ...le(480, 2)])
  const lossless = riff('VP8L', [0x2f, ...le(639 | (479 << 14), 4)])
  for (const b of [extended, lossy, lossless]) {
    expect(imageSizeOf(b)).toEqual({ type: 'webp', width: 640, height: 480 })
  }
  const avif = bytes(pad(4), 'ftypavif', pad(8), 'ispe', pad(4), be(640, 4), be(480, 4))
  expect(imageSizeOf(avif)).toEqual({ type: 'avif', width: 640, height: 480 })
})

test('a side no block can hold is no size at all', () => {
  const png = (w: number, h: number) => bytes([0x89], 'PNG', pad(12), be(w, 4), be(h, 4), pad(4))
  expect(imageSizeOf(png(999_999, 1))).toMatchObject({ width: 999_999 })
  for (const b of [png(1_000_000, 1), png(1, 0), png(0xffffffff, 2)]) expect(imageSizeOf(b)).toBeNull()
})

test('no more than the first 512 KB is read, however long the file', () => {
  const ispe = (at: number) => {
    const file = new Uint8Array(at + 100)
    file.set(bytes(pad(4), 'ftypavif'))
    file.set(bytes('ispe', pad(4), be(640, 4), be(480, 4)), at)
    return imageSizeOf(file)
  }
  expect(ispe(headerBytes - 16)).toMatchObject({ width: 640, height: 480 })
  expect(ispe(headerBytes)).toBeNull()
})
