import { createHash } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

/** Reads in 1 MiB pieces, so hashing a large data.db does not hold it in memory. */
export function sha256File(path: string): string {
  const hash = createHash('sha256')
  const buf = new Uint8Array(1 << 20)
  const fd = openSync(path, 'r')
  try {
    for (let n = readSync(fd, buf); n > 0; n = readSync(fd, buf)) hash.update(buf.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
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
