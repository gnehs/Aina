import { gunzipSync } from 'node:zlib'

/**
 * An npm package's files, out of the .tgz npm sends and into memory. Nothing here writes to a disk, so a
 * path out of the folder or a link has nowhere to lead; both are turned away all the same. Runs in the
 * child process that builds.
 */
export type Budget = { bytes: number; files: number }
export class BadTarball extends Error {
  constructor(readonly why: 'damaged' | 'too_large' | 'too_many_files' | 'path') {
    super(why)
  }
}

const block = 512
/** Types, maps and papers: no build ever asks for them, and they are most of many packages. */
const unread = /\.(?:map|d\.[cm]?ts|flow|md|markdown)$|\.tsbuildinfo$/i

const stringIn = (b: Uint8Array, from: number, length: number) => {
  const end = b.indexOf(0, from)
  return Buffer.from(b.subarray(from, end === -1 || end > from + length ? from + length : end)).toString('utf8')
}
function numberIn(b: Uint8Array, from: number, length: number): number {
  const digits = stringIn(b, from, length).trim()
  if (!/^[0-7]*$/.test(digits)) throw new BadTarball('damaged')
  return Number.parseInt(digits || '0', 8)
}
function checked(header: Uint8Array): void {
  let sum = 8 * 32
  for (let i = 0; i < block; i++) if (i < 148 || i >= 156) sum += header[i] ?? 0
  if (sum !== numberIn(header, 148, 8)) throw new BadTarball('damaged')
}
/** `<length> <key>=<value>\n`, over and over. */
function extended(data: Uint8Array): Map<string, string> {
  const found = new Map<string, string>()
  for (let at = 0; at < data.length; ) {
    const length = Number.parseInt(stringIn(data, at, 20), 10)
    if (!(length > 0)) break
    const [key = '', ...value] = Buffer.from(data.subarray(at, at + length))
      .toString('utf8')
      .trimEnd()
      .split('=')
    found.set(key.slice(key.indexOf(' ') + 1), value.join('='))
    at += length
  }
  return found
}

/** The path inside the package, without the one folder everything is in. null: that folder itself. */
function insidePath(path: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (/^\/|\\|[\u0000-\u001f\u007f]/.test(path)) throw new BadTarball('path')
  const parts = path.split('/').filter((p) => p !== '' && p !== '.')
  if (parts.includes('..')) throw new BadTarball('path')
  return parts.slice(1).join('/') || null
}

/** Takes what it used from `budget`, which every package of one build shares. */
export function unpack(tgz: Uint8Array, budget: Budget): Map<string, Uint8Array> {
  let tar: Uint8Array
  try {
    tar = gunzipSync(tgz, { maxOutputLength: Math.max(1, budget.bytes) })
  } catch (e) {
    throw new BadTarball((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'damaged')
  }
  budget.bytes -= tar.length
  const files = new Map<string, Uint8Array>()
  let longer: { path?: string | undefined; size?: number | undefined } = {}
  for (let at = 0; at + block <= tar.length; ) {
    const header = tar.subarray(at, at + block)
    if (header.every((b) => b === 0)) break
    checked(header)
    const type = String.fromCharCode(header[156] || 48)
    const size = longer.size ?? numberIn(header, 124, 12)
    const from = at + block
    if (!Number.isSafeInteger(size) || size < 0 || from + size > tar.length) throw new BadTarball('damaged')
    const data = tar.subarray(from, from + size)
    at = from + Math.ceil(size / block) * block
    if (type === 'x') {
      const said = extended(data)
      longer = { path: said.get('path'), size: said.has('size') ? Number(said.get('size')) : undefined }
      continue
    }
    if (type === 'L') {
      longer = { path: stringIn(data, 0, data.length) }
      continue
    }
    const prefix = stringIn(header, 257, 5) === 'ustar' ? stringIn(header, 345, 155) : ''
    const name = stringIn(header, 0, 100)
    const path = insidePath(longer.path ?? (prefix ? `${prefix}/${name}` : name))
    longer = {}
    if (--budget.files < 0) throw new BadTarball('too_many_files')
    // Only plain files. A link is left out, never followed.
    if (type === '0' && path && !unread.test(path)) files.set(path, data.slice())
  }
  if (!files.has('package.json')) throw new BadTarball('damaged')
  return files
}
