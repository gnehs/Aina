/**
 * Pixels on their way into Bun.Image, which takes only files: a PNG that packs nothing, written into one
 * buffer, since a phone's picture is some 150 MB here. It carries the colour profile along.
 */
import { crc32, deflateSync } from 'node:zlib'

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
/** The longest block of bytes a zlib stream takes unpacked. */
const block = 0xffff

/** A chunk whose `length` bytes of data the caller has put at `at + 8`. */
function sealed(out: Buffer, at: number, type: string, length: number): number {
  out.writeUInt32BE(length, at)
  out.write(type, at + 4, 'latin1')
  out.writeUInt32BE(crc32(out.subarray(at + 4, at + 8 + length)), at + 8 + length)
  return at + 12 + length
}

export function unpackedPng(
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
  alpha: boolean,
  profile: Buffer | null,
): Buffer {
  const channels = alpha ? 4 : 3
  const row = 1 + width * channels
  const raw = row * height
  const stream = 2 + raw + 5 * Math.ceil(raw / block) + 4
  const icc = profile && Buffer.concat([Buffer.from('icc\0\0', 'latin1'), deflateSync(profile)])
  const out = Buffer.allocUnsafe(signature.length + 25 + (icc ? 12 + icc.length : 0) + 12 + stream + 12)
  signature.copy(out, 0)
  let at = signature.length
  out.writeUInt32BE(width, at + 8)
  out.writeUInt32BE(height, at + 12)
  out.set([8, alpha ? 6 : 2, 0, 0, 0], at + 16)
  at = sealed(out, at, 'IHDR', 13)
  if (icc) {
    icc.copy(out, at + 8)
    at = sealed(out, at, 'iCCP', icc.length)
  }

  let to = at + 8
  out[to++] = 0x78
  out[to++] = 0x01
  // What is left of the block being written.
  let room = 0
  let left = raw
  let low = 1
  let high = 0
  const put = (byte: number) => {
    if (room === 0) {
      room = Math.min(block, left)
      out[to++] = room === left ? 1 : 0
      out.writeUInt16LE(room, to)
      out.writeUInt16LE(room ^ block, to + 2)
      to += 4
    }
    out[to++] = byte
    room--
    left--
    low += byte
    if (low >= 65521) low -= 65521
    high += low
    if (high >= 65521) high -= 65521
  }
  for (let y = 0; y < height; y++) {
    put(0)
    let from = y * width * 4
    for (let x = 0; x < width; x++, from += 4) {
      put(rgba[from] as number)
      put(rgba[from + 1] as number)
      put(rgba[from + 2] as number)
      if (alpha) put(rgba[from + 3] as number)
    }
  }
  out.writeUInt32BE(((high << 16) | low) >>> 0, to)
  at = sealed(out, at, 'IDAT', stream)
  sealed(out, at, 'IEND', 0)
  return out
}
