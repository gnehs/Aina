/**
 * A picture's size from its first bytes, as a browser shows it: a camera's JPEG that says it lies on its
 * side has its width and height swapped. null: not a picture this reads.
 */
export type ImageSize = {
  readonly type: 'png' | 'jpg' | 'gif' | 'bmp' | 'webp' | 'avif'
  readonly width: number
  readonly height: number
}

/** Enough for the header of any picture, a camera's notes and thumbnail ahead of it included. */
export const headerBytes = 512 * 1024
/** The most a block may say a side is (kinds/doc/blocks.ts). */
const longestSide = 999_999

/** The image types a doc may show: what the file library shows in place. SVG is text here, not a picture. */
export const imageTypes: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
])

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))

/**
 * Reads no further than `reach`, and answers only with sides a block can hold. Only a child process, which
 * has the whole file and a time limit, has reason to reach further than `headerBytes`.
 */
export function imageSizeOf(bytes: Uint8Array, reach = headerBytes): ImageSize | null {
  const found = headerSize(bytes.subarray(0, reach))
  const fits = (n: number) => n >= 1 && n <= longestSide
  return found && fits(found.width) && fits(found.height) ? found : null
}

function headerSize(b: Uint8Array): ImageSize | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (b.length > 10 && ascii(b, 0, 3) === 'GIF') {
    return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }
  if (b.length > 26 && ascii(b, 0, 2) === 'BM') {
    return { type: 'bmp', width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) }
  }
  if (b.length > 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webp(b, view)
  if (b.length > 12 && ascii(b, 4, 4) === 'ftyp') return avif(b, view)
  return b[0] === 0xff && b[1] === 0xd8 ? jpeg(b, view) : null
}

function webp(b: Uint8Array, view: DataView): ImageSize | null {
  const chunk = ascii(b, 12, 4)
  const u24 = (at: number) => view.getUint16(at, true) | ((b[at + 2] ?? 0) << 16)
  if (chunk === 'VP8X') return { type: 'webp', width: u24(24) + 1, height: u24(27) + 1 }
  if (chunk === 'VP8 ') {
    return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  if (chunk !== 'VP8L') return null
  const bits = view.getUint32(21, true)
  return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
}

/** The `ispe` box says the size. A file holds one for each of its images; the largest is the picture. */
function avif(b: Uint8Array, view: DataView): ImageSize | null {
  let best: ImageSize | null = null
  const all = Buffer.from(b.buffer, b.byteOffset, b.byteLength)
  for (let at = all.indexOf('ispe', 4); at >= 0 && at + 16 <= all.length; at = all.indexOf('ispe', at + 4)) {
    const width = view.getUint32(at + 8)
    const height = view.getUint32(at + 12)
    if (!best || width * height > best.width * best.height) best = { type: 'avif', width, height }
  }
  return best
}

/** Walks the segments to the frame header; a camera's thumbnail sits in a segment of its own, skipped whole. */
function jpeg(b: Uint8Array, view: DataView): ImageSize | null {
  let at = 2
  let sideways = false
  while (at + 9 < b.length && b[at] === 0xff) {
    const marker = b[at + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)]
      return { type: 'jpg', width: sideways ? height : width, height: sideways ? width : height }
    }
    if (marker === 0xe1 && ascii(b, at + 4, 4) === 'Exif') sideways = exifOrientation(b, view, at + 10) >= 5
    at += 2 + view.getUint16(at + 2)
  }
  return null
}

/** EXIF's orientation tag, from the TIFF header at `tiff`. 5 to 8 are the quarter turns. */
export function exifOrientation(b: Uint8Array, view: DataView, tiff: number): number {
  if (tiff + 8 > b.length) return 1
  const little = b[tiff] === 0x49
  const directory = tiff + view.getUint32(tiff + 4, little)
  if (directory + 2 > b.length) return 1
  const count = view.getUint16(directory, little)
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12
    if (entry + 12 > b.length) break
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little)
  }
  return 1
}
