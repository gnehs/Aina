/** Made-up pictures for tests: nothing here was ever a photo of anything. */
import { crc32 } from 'node:zlib'
import { unpackedPng } from '../kinds/files/smaller/png'

/** The same on a Mac as on Linux. */
Bun.Image.backend = 'bun'

/** Speckled, so that it does not pack: well past the size that is given as it is. */
export function speckled(width: number, height: number): Buffer {
  const rgba = new Uint8Array(width * height * 4)
  let seed = 1
  for (let i = 0; i < rgba.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    rgba[i] = (seed >> 16) & 0xff
  }
  return unpackedPng(width, height, rgba, false, null)
}

export const jpegOf = async (png: Uint8Array) => Buffer.from(await new Bun.Image(png).jpeg({ quality: 92 }).bytes())

/** EXIF: the orientation, and where it was taken (the latitude of Kyoto station). */
export function exif(orientation: number): Buffer {
  const b = Buffer.alloc(8 + 30 + 18 + 24)
  b.write('MM\0*')
  b.writeUInt32BE(8, 4)
  b.writeUInt16BE(2, 8)
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    b.writeUInt16BE(tag, at)
    b.writeUInt16BE(type, at + 2)
    b.writeUInt32BE(count, at + 4)
    if (type === 3) b.writeUInt16BE(value, at + 8)
    else b.writeUInt32BE(value, at + 8)
  }
  entry(10, 0x0112, 3, 1, orientation)
  entry(22, 0x8825, 4, 1, 38)
  b.writeUInt16BE(1, 38)
  entry(40, 0x0002, 5, 3, 56)
  for (const [i, n] of [34, 1, 59, 1, 9, 1].entries()) b.writeUInt32BE(n, 56 + i * 4)
  return b
}

const segment = (marker: number, data: Uint8Array) => {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([head, data])
}

/** What a phone's JPEG says about itself: EXIF with the place, XMP and a comment. */
export const told = 'told-by-the-camera'
export const fromCamera = (jpeg: Buffer, orientation: number) =>
  Buffer.concat([
    jpeg.subarray(0, 2),
    segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), exif(orientation)])),
    segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${told}</x:xmpmeta>`)),
    segment(0xfe, Buffer.from(told)),
    jpeg.subarray(2),
  ])

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
/** With a chunk right after the header. */
export const pngWith = (png: Buffer, type: string, data: Uint8Array) =>
  Buffer.concat([png.subarray(0, 33), chunk(type, data), png.subarray(33)])

const riff = (type: string, data: Uint8Array) => {
  const head = Buffer.alloc(8)
  head.write(type, 0, 'latin1')
  head.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, data, Buffer.alloc(data.length & 1)])
}
/** A WebP with its list of contents: `flags` 0x02 says it moves, 0x08 that there is EXIF. */
export async function webpWith(png: Uint8Array, flags: number, after: Uint8Array = Buffer.alloc(0)) {
  const plain = Buffer.from(await new Bun.Image(png).webp({ lossless: true }).bytes())
  const { width, height } = await new Bun.Image(png).metadata()
  const list = Buffer.alloc(10)
  list[0] = flags
  list.writeUIntLE(width - 1, 4, 3)
  list.writeUIntLE(height - 1, 7, 3)
  const body = [riff('VP8X', list), plain.subarray(12), ...(after.length ? [riff('EXIF', after)] : [])]
  return riff('RIFF', Buffer.concat([Buffer.from('WEBP'), ...body]))
}

/** The names of the chunks of a WebP. */
export function chunksOf(webp: Buffer): string[] {
  const names: string[] = []
  for (let at = 12; at + 8 <= webp.length; ) {
    names.push(webp.toString('latin1', at, at + 4))
    const length = webp.readUInt32LE(at + 4)
    at += 8 + length + (length & 1)
  }
  return names
}
export const chunkOf = (webp: Buffer, name: string): Buffer | null => {
  for (let at = 12; at + 8 <= webp.length; ) {
    const length = webp.readUInt32LE(at + 4)
    if (webp.toString('latin1', at, at + 4) === name) return webp.subarray(at + 8, at + 8 + length)
    at += 8 + length + (length & 1)
  }
  return null
}
