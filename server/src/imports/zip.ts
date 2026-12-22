/** An Office file is a ZIP. What it says about itself is checked before anything is unpacked. */
import JSZip from 'jszip'
import { text } from '../core/text'
import { Unreadable } from './shape'

const maxEntries = 20_000
/** Of what is unpacked: a small file can claim to hold terabytes. */
const maxUnpacked = 400 * 1024 * 1024

/**
 * Sizes as the directory at the end of the file states them. One that lies unpacks to more than it says
 * and is stopped by the child's memory limit instead (isolate/pool.ts).
 */
function checkDirectory(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = (() => {
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i
    }
    throw new Unreadable(text.imports.unreadable.damaged)
  })()
  const entries = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  let unpacked = 0
  if (entries > maxEntries) throw new Unreadable(text.imports.unreadable.tooLarge)
  for (let i = 0; i < entries; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) {
      throw new Unreadable(text.imports.unreadable.damaged)
    }
    unpacked += view.getUint32(at + 24, true)
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  if (unpacked > maxUnpacked) throw new Unreadable(text.imports.unreadable.tooLarge)
}

export async function openZip(bytes: Uint8Array): Promise<JSZip> {
  checkDirectory(bytes)
  return JSZip.loadAsync(bytes).catch(() => {
    throw new Unreadable(text.imports.unreadable.damaged)
  })
}

export const partText = async (zip: JSZip, name: string): Promise<string> =>
  (await zip.file(name)?.async('string')) ?? ''

export const partsLike = (zip: JSZip, pattern: RegExp): string[] =>
  Object.keys(zip.files).filter((name) => pattern.test(name))

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export const unescapeXml = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    const code = hex ? Number.parseInt(hex, 16) : dec ? Number(dec) : null
    if (code !== null) return code <= 0x10ffff ? String.fromCodePoint(code) : all
    return named[name] ?? all
  })

export const attributes = (tag: string): Map<string, string> =>
  new Map([...tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1] ?? '', unescapeXml(m[2] ?? '')]))
