import { createHash } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Atomic rename plus an fsync of the directory, so the rename survives a power cut. */
export function replaceFile(from: string, to: string): void {
  renameSync(from, to)
  const fd = openSync(dirname(to), 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Removes a SQLite file together with its -wal and -shm companions. */
export function removeDbFiles(path: string): void {
  for (const p of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(p)) rmSync(p)
}

export function removeWalFiles(path: string): void {
  for (const p of [`${path}-wal`, `${path}-shm`]) if (existsSync(p)) rmSync(p)
}
