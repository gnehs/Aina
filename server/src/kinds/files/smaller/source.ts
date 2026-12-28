/**
 * What a PNG or a WebP says about itself that Bun.Image does not act on: whether it moves, and which way up
 * a browser shows it. A JPEG's turn is Bun's own doing.
 */
import { exifOrientation } from '../../../core/image-size'

export type Told = { readonly moving: boolean; readonly orientation: number }

/** `at` is the TIFF header, which some writers precede with `Exif\0\0`. */
function turn(b: Buffer, at: number): number {
  const tiff = b.toString('latin1', at, at + 4) === 'Exif' ? at + 6 : at
  if (tiff + 8 > b.length) return 1
  try {
    return exifOrientation(b, new DataView(b.buffer, b.byteOffset, b.byteLength), tiff)
  } catch {
    return 1
  }
}

function png(b: Buffer): Told {
  let orientation = 1
  let moving = false
  for (let at = 8; at + 12 <= b.length; ) {
    const length = b.readUInt32BE(at)
    const type = b.toString('latin1', at + 4, at + 8)
    if (type === 'acTL') moving = true
    if (type === 'eXIf') orientation = turn(b, at + 8)
    at += 12 + length
  }
  return { moving, orientation }
}

function webp(b: Buffer): Told {
  let orientation = 1
  // The animation flag of the header that lists what a WebP holds.
  const moving = b.toString('latin1', 12, 16) === 'VP8X' && ((b[20] ?? 0) & 0x02) !== 0
  for (let at = 12; at + 8 <= b.length; ) {
    const length = b.readUInt32LE(at + 4)
    if (b.toString('latin1', at, at + 4) === 'EXIF') orientation = turn(b, at + 8)
    at += 8 + length + (length & 1)
  }
  return { moving, orientation }
}

export function told(type: string, bytes: Buffer): Told {
  if (type === 'png') return png(bytes)
  if (type === 'webp') return webp(bytes)
  return { moving: false, orientation: 1 }
}

/** What stands a picture of each EXIF orientation up. Bun turns first and mirrors after. */
export function stoodUp(image: Bun.Image, orientation: number): Bun.Image {
  switch (orientation) {
    case 2:
      return image.flop()
    case 3:
      return image.rotate(180)
    case 4:
      return image.flip()
    case 5:
      return image.rotate(90).flop()
    case 6:
      return image.rotate(90)
    case 7:
      return image.rotate(270).flop()
    case 8:
      return image.rotate(270)
    default:
      return image
  }
}
