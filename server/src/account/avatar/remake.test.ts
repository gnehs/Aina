import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { avatarPolicy } from '../../core/avatar'
import { Abort } from '../../core/errors'
import { readPng, writePng } from '../../core/png'
import { text } from '../../core/text'
import { tempDir } from '../../testing/tmp'
import { remakeAvatar } from './remake'

type Color = readonly [number, number, number, number]
/** A PNG painted by the place of each pixel. */
function painted(side: number, at: (x: number, y: number) => Color): Buffer {
  const rgba = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) rgba.set(at(x, y), (y * side + x) * 4)
  return writePng(side, rgba)
}
const disc = (inside: Color, outside: Color) => (x: number, y: number) =>
  (x - 200) ** 2 + (y - 200) ** 2 < 120 ** 2 ? inside : outside

const remake = async (bytes: Uint8Array) => {
  const webp = await remakeAvatar('usr_test', { base64: Buffer.from(bytes).toString('base64') })
  const p = readPng(await new Bun.Image(webp).png().bytes())
  const pixel = (x: number, y: number) => [...p.data.subarray((y * p.width + x) * p.channels).subarray(0, 3)]
  return { webp, width: p.width, height: p.height, pixel }
}
const refusal = (bytes: Uint8Array) =>
  remakeAvatar('usr_test', { base64: Buffer.from(bytes).toString('base64') }).then(
    () => 'kept',
    (e: unknown) => (e instanceof Abort ? e.error.message : String(e)),
  )
/** WebP does not keep a colour exactly. */
const like = (found: number[], wanted: readonly number[]) =>
  expect(found.map((c, i) => Math.abs(c - (wanted[i] ?? 0)) <= 6)).toEqual([true, true, true])

test('a photo becomes the square in its middle, 256 by 256, without the notes the camera left', async () => {
  const width = 600
  const rgba = new Uint8Array(width * width * 4)
  for (let i = 0; i < rgba.length; i += 4) rgba.set((i / 4) % width < 100 ? [255, 0, 0, 255] : [20, 90, 200, 255], i)
  const jpeg = await new Bun.Image(writePng(width, rgba)).resize(600, 400).jpeg({ quality: 95 }).bytes()
  const note = Buffer.from('Exif\0\0GPS 25.0330 N 121.5654 E')
  const app1 = Buffer.alloc(4)
  app1.writeUInt16BE(0xffe1, 0)
  app1.writeUInt16BE(note.length + 2, 2)
  const noted = Buffer.concat([jpeg.subarray(0, 2), app1, note, jpeg.subarray(2)])

  const { webp, width: w, height: h, pixel } = await remake(noted)
  expect([w, h]).toEqual([256, 256])
  // The red strip is 100 wide, and 100 on each side of the middle square are cut off.
  like(pixel(3, 128), [20, 90, 200])
  expect(Buffer.from(webp).includes('GPS')).toBe(false)
  expect(Buffer.from(webp).includes('EXIF')).toBe(false)
})

test('a see-through picture lies on the ground that sets it off, with room around it and no hidden colour', async () => {
  // What lies under the see-through pixels is bright green, and must not show at the edge.
  const dark = await remake(painted(400, disc([30, 30, 60, 255], [0, 255, 0, 0])))
  like(dark.pixel(2, 2), [0xee, 0xf2, 0xea])
  like(dark.pixel(128, 128), [30, 30, 60])
  // The disc is 60% of the picture, and the picture 72% of the avatar.
  like(dark.pixel(128, 60), [0xee, 0xf2, 0xea])
  for (let x = 0; x < 256; x++) {
    const [r = 0, g = 0, b = 0] = dark.pixel(x, 128)
    expect(g - Math.max(r, b)).toBeLessThan(16)
  }
  const light = await remake(painted(400, disc([250, 250, 240, 255], [0, 0, 0, 0])))
  like(light.pixel(2, 2), [0x27, 0x33, 0x2c])
})

test('an icon that is see-through only at its corners fills the circle', async () => {
  const corner = (x: number, y: number) => x + y < 60
  const r = await remake(painted(400, (x, y) => (corner(x, y) ? [0, 0, 0, 0] : [200, 80, 40, 255])))
  like(r.pixel(128, 4), [200, 80, 40])
})

test('a part cut out of a see-through picture fills the circle, so the cut does not show', async () => {
  const r = await remake(painted(400, (_, y) => (y < 120 ? [0, 0, 0, 0] : [30, 30, 60, 255])))
  like(r.pixel(2, 200), [30, 30, 60])
  like(r.pixel(128, 20), [0xee, 0xf2, 0xea])
})

test('what is not a PNG, JPEG or WebP is refused, whatever it calls itself', async () => {
  const { format } = text.avatars.unreadable
  expect(await refusal(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'))).toBe(format)
  expect(await refusal(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))).toBe(format)
  expect(await refusal(Buffer.from('<!doctype html><p>頭貼</p>'))).toBe(format)
})

test('a few bytes that claim to be huge are refused before anything is unpacked', async () => {
  const says = (width: number, height: number) => {
    const png = painted(8, () => [1, 2, 3, 255])
    png.writeUInt32BE(width, 16)
    png.writeUInt32BE(height, 20)
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29)
    return png
  }
  expect(await refusal(says(60_000, 60_000))).toBe(text.avatars.unreadable.size)
  expect(await refusal(says(4097, 1))).toBe(text.avatars.unreadable.size)
  // A size that is allowed, with other pixels behind it than it says.
  expect(await refusal(says(4096, 4096))).toBe(text.avatars.unreadable.broken)
})

test('a damaged or empty picture is refused, and is not kept as it came', async () => {
  const good = painted(300, (x, y) => [x % 256, y % 256, 0, 255])
  expect(await refusal(good.subarray(0, 60))).toBe(text.avatars.unreadable.broken)
  expect(await refusal(painted(64, () => [9, 9, 9, 0]))).toBe(text.avatars.unreadable.blank)
})

test('the largest picture that is allowed fits in the memory a child may take', async () => {
  const { maxSourceSide: side } = avatarPolicy
  const row = Buffer.alloc(1 + side * 4)
  for (let i = 1; i < row.length; i++) row[i] = (i * 7919) % 251
  const rows = deflateSync(Buffer.concat(Array.from({ length: side }, () => row)), { level: 1 })
  const small = painted(1, () => [0, 0, 0, 0])
  small.writeUInt32BE(side, 16)
  small.writeUInt32BE(side, 20)
  small.writeUInt32BE(crc32(small.subarray(12, 29)), 29)
  const idat = Buffer.alloc(rows.length + 12)
  idat.writeUInt32BE(rows.length, 0)
  idat.write('IDAT', 4, 'latin1')
  idat.set(rows, 8)
  idat.writeUInt32BE(crc32(idat.subarray(4, 8 + rows.length)), 8 + rows.length)
  const path = join(tempDir('avatar'), 'large.png')
  await Bun.write(path, Buffer.concat([small.subarray(0, 33), idat, small.subarray(-12)]))
  const webp = await remakeAvatar('usr_test', { path })
  expect(webp.length).toBeLessThan(avatarPolicy.maxStoredBytes)
})
