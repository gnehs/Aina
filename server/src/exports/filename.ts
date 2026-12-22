/** A download's name from a node's title: no path or Windows reserved characters, and room for the extension. */
import { cleanName } from '../core/filename'

/** Bytes of the title kept, so the extension and a number still fit any file system. */
const stemBytes = 200

export function exportName(title: string, extension: string): string {
  const safe = title
    .toWellFormed()
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  const encoder = new TextEncoder()
  let stem = ''
  let size = 0
  for (const char of safe) {
    size += encoder.encode(char).length
    if (size > stemBytes) break
    stem += char
  }
  return cleanName(`${stem.trim() || '_'}.${extension}`)
}
