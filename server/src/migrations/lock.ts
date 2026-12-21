import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Text } from '../store/files'
import { type DbKind, loadMigrations } from './migrate'

/**
 * Released migrations are pinned by hash in server/migrations.lock.json. A released file that is
 * edited or deleted fails `verifyLock`; a file that is not in the lock yet is unreleased.
 */
export type Lock = Record<string, string>

export const lockPath = (root: string) => join(root, '..', 'migrations.lock.json')
const kinds: readonly DbKind[] = ['aina', 'project', 'log']

export function readLock(path: string): Lock {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Lock) : {}
}

export type LockProblem =
  | { readonly kind: 'changed'; readonly file: string }
  | { readonly kind: 'missing'; readonly file: string }
  | { readonly kind: 'unreleased'; readonly file: string }

export function verifyLock(root: string, lock: Lock): LockProblem[] {
  const current = new Map<string, string>()
  for (const k of kinds) for (const m of loadMigrations(root, k)) current.set(m.file, m.sha256)
  const problems: LockProblem[] = []
  for (const [file, hash] of Object.entries(lock)) {
    const now =
      current.get(file) ?? (existsSync(join(root, file)) ? sha256Text(readFileSync(join(root, file), 'utf8')) : null)
    if (now === null) problems.push({ kind: 'missing', file })
    else if (now !== hash) problems.push({ kind: 'changed', file })
  }
  for (const file of current.keys()) if (!(file in lock)) problems.push({ kind: 'unreleased', file })
  return problems
}

/** Appends every unreleased migration. Never rewrites an existing entry. */
export function releaseAll(root: string): string[] {
  const path = lockPath(root)
  const lock = readLock(path)
  const added: string[] = []
  for (const k of kinds) {
    for (const m of loadMigrations(root, k)) {
      if (!(m.file in lock)) {
        lock[m.file] = m.sha256
        added.push(m.file)
      }
    }
  }
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`)
  return added
}
