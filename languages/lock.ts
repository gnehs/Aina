/**
 * What each translation was made from. A key that is missing fails the type check; a sentence that was
 * changed after it was translated fails here, because its section is no longer the one written down.
 *
 * A section is the leaves that stand directly in one object: `sidebar`, `app.install`. For each, lock.json has
 * a digest of the original's words and one of the translation's.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repo } from './modules'
import type { Leaves } from './words'

const path = join(repo, 'languages/lock.json')
/** `<file of the translation>` → section → `<original>.<translation>`. A document is one section, `''`. */
export type Lock = Record<string, Record<string, string>>
export const readLock = (): Lock => JSON.parse(readFileSync(path, 'utf8'))
export function writeLock(lock: Lock): void {
  const sorted = Object.fromEntries(
    Object.entries(lock)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([file, sections]) => [
        file,
        Object.fromEntries(Object.entries(sections).toSorted(([a], [b]) => (a < b ? -1 : 1))),
      ]),
  )
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`)
}

export const digest = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 8)

/** Digests by section. A function counts by its code, which says every word and every place one goes in. */
export function sectionsOf(leaves: Leaves): Map<string, string> {
  const by = new Map<string, string[]>()
  for (const [at, leaf] of leaves) {
    const cut = at.lastIndexOf('.')
    const section = cut < 0 ? '' : at.slice(0, cut)
    by.set(section, [...(by.get(section) ?? []), `${at.slice(cut + 1)}=${String(leaf).replace(/\s+/g, ' ')}`])
  }
  return new Map([...by].map(([section, words]) => [section, digest(words.join('\n'))]))
}

export type Pair = { readonly original: string; readonly translation: string }

/** The sections whose original was changed since, and whose translation was not. */
export function behind(locked: Readonly<Record<string, string>>, now: ReadonlyMap<string, Pair>): string[] {
  return [...now].flatMap(([section, { original }]) => (locked[section]?.split('.')[0] === original ? [] : [section]))
}

/**
 * The lock after someone went over the translation. A section whose translation is still the one written down
 * was not gone over, so it stays behind, unless `same` says that its words hold as they are.
 */
export function caughtUp(
  locked: Readonly<Record<string, string>>,
  now: ReadonlyMap<string, Pair>,
  same: (section: string) => boolean,
): Record<string, string> {
  return Object.fromEntries(
    [...now].flatMap(([section, { original, translation }]) => {
      const was = locked[section]
      const [from, to] = was?.split('.') ?? []
      const untouched = was !== undefined && from !== original && to === translation && !same(section)
      return [[section, untouched ? was : `${original}.${translation}`]]
    }),
  )
}
