/**
 * The one form pixels take between Bun's decoder and here: Bun has no other way to hand them over. Read are
 * only the PNGs it writes itself, never one from outside.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib'

/** Rows without what each was packed with. `channels`: 3 without alpha, 4 with. */
export type Pixels = {
  readonly width: number
  readonly height: number
  readonly channels: 3 | 4
  readonly data: Uint8Array
}

const signature = Buffer.from('89504e470d0a1a0a', 'hex')

export function readPng(png: Uint8Array): Pixels {
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  if (!bytes.subarray(0, 8).equals(signature)) throw new Error('avatar: not a PNG')
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const [depth, color, , , interlaced] = bytes.subarray(24, 29)
  if (depth !== 8 || (color !== 2 && color !== 6) || interlaced !== 0) {
    throw new Error(`avatar: unexpected PNG of depth ${depth}, colour ${color}, interlace ${interlaced}`)
  }
  const channels = color === 6 ? 4 : 3
  const packed: Buffer[] = []
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at)
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') packed.push(bytes.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const stride = width * channels
  const rows = inflateSync(Buffer.concat(packed), { maxOutputLength: height * (stride + 1) })
  if (rows.length !== height * (stride + 1)) throw new Error('avatar: a PNG of another size than it says')
  // Unpacked in place: a row only ever moves towards the front.
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (stride + 1)] ?? 0
    const from = y * (stride + 1) + 1
    const to = y * stride
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? (rows[to + i - channels] ?? 0) : 0
      const up = y ? (rows[to + i - stride] ?? 0) : 0
      const corner = y && i >= channels ? (rows[to + i - stride - channels] ?? 0) : 0
      rows[to + i] = (rows[from + i] ?? 0) + predicted(filter, left, up, corner)
    }
  }
  return { width, height, channels, data: rows.subarray(0, height * stride) }
}

function predicted(filter: number, left: number, up: number, corner: number): number {
  if (filter === 0) return 0
  if (filter === 1) return left
  if (filter === 2) return up
  if (filter === 3) return (left + up) >> 1
  const near = left + up - corner
  const [a, b, c] = [Math.abs(near - left), Math.abs(near - up), Math.abs(near - corner)]
  return a <= b && a <= c ? left : b <= c ? up : corner
}

export function writePng(side: number, rgba: Uint8Array | Uint8ClampedArray): Buffer {
  const stride = side * 4
  const rows = Buffer.alloc(side * (stride + 1))
  for (let y = 0; y < side; y++) rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 6], 8)
  return Buffer.concat([signature, chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND')])
}

function chunk(type: string, data: Uint8Array = new Uint8Array()): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
