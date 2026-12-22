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

/** Whether `folder` is `base` or somewhere under it. The top holds everything. */
export const inFolder = (folder: string, base: string): boolean =>
  base === '' || folder === base || folder.startsWith(`${base}/`)

export function tagProblem(tag: string): string | null {
  if (tag.trim() === '' || tag !== tag.trim() || tag !== tag.normalize('NFC')) return text.files.issues.tagShape
  if (!tag.isWellFormed() || /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(tag))
    return text.files.issues.tagShape
  return [...tag].length > nameRules.tagChars ? text.files.issues.tagLong : null
}

/** 'a.txt' → 'a' and '.txt'. What follows the last dot is only an extension when it is short. */
function splitName(name: string): [stem: string, ext: string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 && bytes(name.slice(dot)) <= 32 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

/** Shortens to `max` bytes without cutting a character, keeping the extension. */
function fit(name: string, max: number): string {
  if (bytes(name) <= max) return name
  const [stem, ext] = splitName(name)
  const chars = [...stem]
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

/** Kept free at the end of a long name for its number, so names cut to the same length share one series. */
const numberBytes = ' (999999)'.length

/**
 * Names for many files going to one place, where `taken` are the names already there: each keeps its own,
 * or 'a.txt' becomes 'a (2).txt'. It remembers what it gave and how far each series got, so a thousand
 * equal names take a thousand steps, not a million.
 */
export function createNamer(taken: Iterable<string>): (name: string) => string {
  const used = new Set(taken)
  const reached = new Map<string, number>()
  return (name) => {
    let free = name
    if (used.has(name)) {
      const [stem, ext] = splitName(name)
      const start = fit(stem, nameRules.nameBytes - bytes(ext) - numberBytes)
      const series = `${start}/${ext}`
      let n = reached.get(series) ?? 1
      do free = `${start} (${++n})${ext}`
      while (used.has(free))
      reached.set(series, n)
    }
    used.add(free)
    return free
  }
}
