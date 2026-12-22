import { text } from './text'

/**
 * File names and folders as data. Nothing on disk is ever named after them (store/blobs.ts), so these
 * rules are for people and for whoever saves the download: no path separators or `..`, no control or
 * direction-changing characters that make a name read as something else, one spelling per name (NFC),
 * and short enough for any file system.
 */
export const nameRules = { nameBytes: 255, folderBytes: 1024, folderDepth: 32, tagChars: 50, tags: 20 } as const

/** C0, C1, line and paragraph separators, and the characters that reorder the text around them. */
const forbidden = /[\p{Cc}\u2028\u2029\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069/\\]/u
const bytes = (s: string) => new TextEncoder().encode(s).length

/** Why this is not a usable name, or null. */
export function nameProblem(name: string): string | null {
  if (name.trim() === '') return text.files.issues.nameBlank
  if (name !== name.trim() || name === '.' || name === '..') return text.files.issues.nameShape
  if (!name.isWellFormed() || forbidden.test(name)) return text.files.issues.nameChars
  if (name !== name.normalize('NFC')) return text.files.issues.nameShape
  return bytes(name) > nameRules.nameBytes ? text.files.issues.nameLong : null
}

/** A folder is '' (the top) or names joined by '/'. */
export function folderProblem(folder: string): string | null {
  if (folder === '') return null
  const parts = folder.split('/')
  if (parts.length > nameRules.folderDepth || bytes(folder) > nameRules.folderBytes) return text.files.issues.folderLong
  for (const part of parts) {
    const problem = nameProblem(part)
    if (problem) return part === '' ? text.files.issues.folderShape : problem
  }
  return null
}

export function tagProblem(tag: string): string | null {
  if (tag.trim() === '' || tag !== tag.trim() || tag !== tag.normalize('NFC')) return text.files.issues.tagShape
  if (!tag.isWellFormed() || /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(tag))
    return text.files.issues.tagShape
  return [...tag].length > nameRules.tagChars ? text.files.issues.tagLong : null
}

/** Shortens to `max` bytes without cutting a character, keeping the extension. */
function fit(name: string, max: number): string {
  if (bytes(name) <= max) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 && bytes(name.slice(dot)) <= 32 ? name.slice(dot) : ''
  const chars = [...name.slice(0, ext ? dot : name.length)]
  while (chars.length && bytes(chars.join('')) + bytes(ext) > max) chars.pop()
  return `${chars.join('').trimEnd()}${ext}`
}

/**
 * The name an uploaded file gets. A file that exists on someone's disk is always accepted: whatever a
 * name may not contain becomes '_' instead of an error for something the person cannot see.
 */
export function cleanName(raw: string): string {
  const swapped = raw.toWellFormed().normalize('NFC').replace(new RegExp(forbidden.source, 'gu'), '_').trim()
  const named = swapped === '' || swapped === '.' || swapped === '..' ? '_' : swapped
  return fit(named, nameRules.nameBytes)
}

export function cleanFolder(raw: string): string {
  return raw
    .split('/')
    .filter((part) => part.trim() !== '' && part !== '.')
    .map(cleanName)
    .join('/')
}

/** 'a.txt' → 'a (2).txt', the first number `taken` does not know. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 2; ; n++) {
    const suffix = ` (${n})${ext}`
    const next = `${fit(stem, nameRules.nameBytes - bytes(suffix))}${suffix}`
    if (!taken(next)) return next
  }
}
