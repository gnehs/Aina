/** What a site gave as its icon, looked at from the outside before anything opens it, and the one it becomes. */
import { crc32, deflateSync } from 'node:zlib'

export const iconSize = 32
/** Pixels of one icon: red, green, blue and alpha. */
export const iconBytes = iconSize * iconSize * 4
export const iconLimits = { bytes: 200_000, side: 1024, svgChars: 20_000 } as const

type Type = 'png' | 'gif' | 'jpeg' | 'webp' | 'ico' | 'svg'
const mime: { readonly [T in Type]: string } = {
  png: 'image/png',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

const pngMark = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ascii = (b: Buffer, from: number, to: number) => b.toString('latin1', from, to)
type Size = readonly [width: number, height: number]

const pngSize = (b: Buffer): Size | null =>
  b.length >= 24 && b.subarray(0, 8).equals(pngMark) && ascii(b, 12, 16) === 'IHDR'
    ? [b.readUInt32BE(16), b.readUInt32BE(20)]
    : null

export function jpegSize(b: Buffer): Size | null {
  let at = 2
  while (at + 9 < b.length && b[at] === 0xff) {
    const marker = b[at + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)]
    }
    at += marker === 0xff ? 1 : 2 + b.readUInt16BE(at + 2)
  }
  return null
}

function webpSize(b: Buffer): Size | null {
  if (b.length < 30) return null
  switch (ascii(b, 12, 16)) {
    case 'VP8X':
      return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)]
    case 'VP8L': {
      const bits = b.readUInt32LE(21)
      return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)]
    }
    case 'VP8 ':
      return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
    default:
      return null
  }
}

/** The largest picture inside: each is a PNG or a bitmap, and both say their own size again. */
function icoSize(b: Buffer): Size | null {
  const count = b.readUInt16LE(4)
  let most: Size = [0, 0]
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16
    if (at + 16 > b.length) return null
    const start = b.readUInt32LE(at + 12)
    if (start + 24 > b.length) return null
    const inner = b.subarray(start)
    const size = pngSize(inner) ?? ([inner.readInt32LE(4), Math.abs(inner.readInt32LE(8) / 2)] as const)
    if (size[0] < 1 || size[1] < 1) return null
    if (Math.max(...size) > Math.max(...most)) most = size
  }
  return count ? most : null
}

/**
 * Drawings whose cost grows with their length and nothing else. What repeats another part, filters, moves,
 * runs or is styled can keep Chromium drawing without end, and closing the page does not stop it.
 */
const drawn = new Set([
  ...['svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'],
  ...['linearGradient', 'radialGradient', 'stop'],
])
function plainSvg(b: Buffer): string | null {
  const text = b.toString('utf8')
  if (text.length > iconLimits.svgChars || text.includes('\0') || text.includes('\ufffd')) return null
  const bare = text
    .replace(/^\ufeff/, '')
    .replace(/^\s*<\?xml[^>]*\?>/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*<!DOCTYPE svg[^[>]*>/i, '')
    .trim()
  if (!/^<svg[\s>]/.test(bare) || /<[!?]/.test(bare)) return null
  for (const [, name = ''] of bare.matchAll(/<\/?([^\s/>]*)/g)) if (!drawn.has(name)) return null
  if (/[\s"'](on\w+|style|filter|mask|clip-path|stroke-dasharray|marker[\w-]*)\s*=/i.test(bare)) return null
  return bare
}

/** An address the painter can open: the same bytes under the type they really have. null: not taken. */
export function readyToPaint(b: Buffer): { readonly type: Type; readonly url: string } | null {
  if (b.length < 16 || b.length > iconLimits.bytes) return null
  const [type, size] = ((): readonly [Type | null, Size | null] => {
    if (b.subarray(0, 8).equals(pngMark)) return ['png', pngSize(b)]
    if (/^GIF8[79]a$/.test(ascii(b, 0, 6))) return ['gif', [b.readUInt16LE(6), b.readUInt16LE(8)]]
    if (b[0] === 0xff && b[1] === 0xd8) return ['jpeg', jpegSize(b)]
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return ['webp', webpSize(b)]
    if (b.readUInt32LE(0) === 0x10000) return ['ico', icoSize(b)]
    return [null, null]
  })()
  if (type) {
    const fits = size?.every((side) => side >= 1 && side <= iconLimits.side)
    return fits ? { type, url: `data:${mime[type]};base64,${b.toString('base64')}` } : null
  }
  const svg = plainSvg(b)
  return svg ? { type: 'svg', url: `data:${mime.svg};charset=utf-8,${encodeURIComponent(svg)}` } : null
}

/** A PNG written here from pixels: nothing of the file a site sent is in it. */
export function pngOf(pixels: Buffer): Buffer {
  if (pixels.length !== iconBytes) throw new Error('not an icon')
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(iconSize, 0)
  head.writeUInt32BE(iconSize, 4)
  head.set([8, 6, 0, 0, 0], 8)
  const row = iconSize * 4
  const lines = Buffer.alloc((row + 1) * iconSize)
  for (let y = 0; y < iconSize; y++) pixels.copy(lines, y * (row + 1) + 1, y * row, (y + 1) * row)
  const none = Buffer.alloc(0)
  return Buffer.concat([pngMark, chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', none)])
}
