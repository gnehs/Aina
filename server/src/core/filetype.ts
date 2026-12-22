/**
 * What a file is, from its bytes alone. The name's extension and the type a client sends are never
 * consulted: they are whatever the uploader wrote. Used to label, filter and preview files, and to
 * decide which few types a browser may show in place (adapters/files.ts).
 */
export const fileFamilies = ['image', 'video', 'audio', 'pdf', 'office', 'text', 'archive', 'other'] as const
export type FileFamily = (typeof fileFamilies)[number]
export type FileType = { readonly mime: string; readonly family: FileFamily }

/** How much of each end of a file the detector looks at. */
export const SNIFF_BYTES = 64 * 1024

const at = (b: Uint8Array, offset: number, magic: string | readonly number[]) => {
  const bytes = typeof magic === 'string' ? [...magic].map((c) => c.charCodeAt(0)) : magic
  return bytes.every((x, i) => b[offset + i] === x)
}
const latin1 = new TextDecoder('latin1')

type Magic = readonly [offset: number, magic: string | readonly number[], mime: string, family: FileFamily]
const magics: readonly Magic[] = [
  [0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png', 'image'],
  [0, [0xff, 0xd8, 0xff], 'image/jpeg', 'image'],
  [0, 'GIF87a', 'image/gif', 'image'],
  [0, 'GIF89a', 'image/gif', 'image'],
  [0, [0x49, 0x49, 0x2a, 0x00], 'image/tiff', 'image'],
  [0, [0x4d, 0x4d, 0x00, 0x2a], 'image/tiff', 'image'],
  [0, [0x00, 0x00, 0x01, 0x00], 'image/x-icon', 'image'],
  [0, '%PDF-', 'application/pdf', 'pdf'],
  [0, 'ID3\u0002', 'audio/mpeg', 'audio'],
  [0, 'ID3\u0003', 'audio/mpeg', 'audio'],
  [0, 'ID3\u0004', 'audio/mpeg', 'audio'],
  [0, 'fLaC', 'audio/flac', 'audio'],
  [0, 'MThd', 'audio/midi', 'audio'],
  [0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 'application/x-ole-storage', 'office'],
  [0, '{\\rtf', 'application/rtf', 'office'],
  [0, [0x1f, 0x8b], 'application/gzip', 'archive'],
  [4, [0x31, 0x41, 0x59, 0x26, 0x53, 0x59], 'application/x-bzip2', 'archive'],
  [0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], 'application/x-xz', 'archive'],
  [0, [0x28, 0xb5, 0x2f, 0xfd], 'application/zstd', 'archive'],
  [0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], 'application/x-7z-compressed', 'archive'],
  [0, 'Rar!\u001a\u0007', 'application/vnd.rar', 'archive'],
  [257, 'ustar', 'application/x-tar', 'archive'],
  [0, 'SQLite format 3\0', 'application/vnd.sqlite3', 'other'],
]

const riff: Record<string, FileType> = {
  WEBP: { mime: 'image/webp', family: 'image' },
  WAVE: { mime: 'audio/wav', family: 'audio' },
  'AVI ': { mime: 'video/x-msvideo', family: 'video' },
}

/** ISO base media (MP4 and its relatives): the brand after `ftyp` says which. */
function isoMedia(b: Uint8Array): FileType | null {
  if (!at(b, 4, 'ftyp')) return null
  const brand = latin1.decode(b.subarray(8, 12))
  if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', family: 'image' }
  if (/^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand)) return { mime: 'image/heic', family: 'image' }
  if (/^M4[AB] $/.test(brand)) return { mime: 'audio/mp4', family: 'audio' }
  if (brand === 'qt  ') return { mime: 'video/quicktime', family: 'video' }
  return { mime: 'video/mp4', family: 'video' }
}

/**
 * Office files are ZIPs told apart by the entries inside. An entry's name is written plainly beside
 * its data and again in the directory at the end, so looking at both ends finds it.
 */
function zipped(head: Uint8Array, tail: Uint8Array): FileType | null {
  if (!at(head, 0, [0x50, 0x4b, 0x03, 0x04]) && !at(head, 0, [0x50, 0x4b, 0x05, 0x06])) return null
  const names = latin1.decode(head) + latin1.decode(tail)
  const ooxml = 'application/vnd.openxmlformats-officedocument.'
  if (names.includes('word/document.xml')) return { mime: `${ooxml}wordprocessingml.document`, family: 'office' }
  if (names.includes('xl/workbook.')) return { mime: `${ooxml}spreadsheetml.sheet`, family: 'office' }
  if (names.includes('ppt/presentation.xml')) {
    return { mime: `${ooxml}presentationml.presentation`, family: 'office' }
  }
  const declared = names.match(/mimetype(application\/(?:vnd\.oasis\.opendocument\.[a-z-]+|epub\+zip))/)?.[1]
  if (declared) return { mime: declared, family: 'office' }
  return { mime: 'application/zip', family: 'archive' }
}

function matroska(b: Uint8Array): FileType | null {
  if (!at(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return null
  const webm = latin1.decode(b.subarray(0, 64)).includes('webm')
  return { mime: webm ? 'video/webm' : 'video/x-matroska', family: 'video' }
}

function ogg(b: Uint8Array): FileType | null {
  if (!at(b, 0, 'OggS')) return null
  const video = latin1.decode(b.subarray(0, 256)).includes('theora')
  return video ? { mime: 'video/ogg', family: 'video' } : { mime: 'audio/ogg', family: 'audio' }
}

/** MPEG audio and AAC have no signature, only an 11 or 12 bit sync word, so they are tried after text. */
function rawAudio(b: Uint8Array): FileType | null {
  const second = b[1] ?? 0
  if (b[0] !== 0xff || (second & 0xe0) !== 0xe0) return null
  if ((second & 0xf6) === 0xf0) return { mime: 'audio/aac', family: 'audio' }
  return (second & 0x06) === 0x02 ? { mime: 'audio/mpeg', family: 'audio' } : null
}

/**
 * Text in any encoding: no control bytes other than white space, form feed and escape. Big5, GBK and
 * UTF-8 all pass; UTF-16 has zero bytes and is recognized by its byte order mark.
 */
function textual(head: Uint8Array): FileType | null {
  const utf16 = at(head, 0, [0xff, 0xfe]) || at(head, 0, [0xfe, 0xff])
  if (!utf16) {
    for (const c of head) if (c < 0x20 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 27) return null
  }
  const start = latin1.decode(head.subarray(0, 4096)).replaceAll('\0', '')
  const markup = start.replace(/^(?:\xef\xbb\xbf|\xff\xfe|\xfe\xff)?\s*(?:<!--[\s\S]*?-->\s*)*/, '')
  if (/^(?:<\?xml|<!doctype svg|<svg[\s>])/i.test(markup) && /<svg[\s>]/i.test(markup)) {
    return { mime: 'image/svg+xml', family: 'text' }
  }
  if (/^<\?xml/i.test(markup)) return { mime: 'application/xml', family: 'text' }
  if (
    /^<(?:!doctype html|html|head|body|script|iframe|style|title|meta|table|div|h1|p|a|br|b|img)[\s>/]/i.test(markup)
  ) {
    return { mime: 'text/html', family: 'text' }
  }
  return { mime: 'text/plain', family: 'text' }
}

/** `head` and `tail` are up to SNIFF_BYTES from each end; for a small file they are the same bytes. */
export function detectFileType(head: Uint8Array, tail: Uint8Array): FileType {
  if (head.length === 0) return { mime: 'text/plain', family: 'text' }
  for (const [offset, magic, mime, family] of magics) if (at(head, offset, magic)) return { mime, family }
  if (at(head, 0, 'RIFF')) {
    const known = riff[latin1.decode(head.subarray(8, 12))]
    if (known) return known
  }
  // BMP is only two letters long, so the size field has to agree with the header it starts.
  if (at(head, 0, 'BM') && at(head, 6, [0, 0, 0, 0])) return { mime: 'image/bmp', family: 'image' }
  return (
    isoMedia(head) ??
    zipped(head, tail) ??
    matroska(head) ??
    ogg(head) ??
    textual(head) ??
    rawAudio(head) ?? { mime: 'application/octet-stream', family: 'other' }
  )
}

const families = new Map<string, FileFamily>(magics.map(([, , mime, family]) => [mime, family]))

/** The family of a type detectFileType returned. Stored rows keep the mime only. */
export function familyOf(mime: string): FileFamily {
  const known = families.get(mime)
  if (known) return known
  if (mime === 'image/svg+xml' || mime === 'application/xml' || mime.startsWith('text/')) return 'text'
  const top = mime.split('/')[0]
  if (top === 'image' || top === 'video' || top === 'audio') return top
  if (mime.startsWith('application/vnd.openxmlformats') || mime.startsWith('application/vnd.oasis')) return 'office'
  if (mime === 'application/epub+zip') return 'office'
  return mime === 'application/zip' ? 'archive' : 'other'
}
