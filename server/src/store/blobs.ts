import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { detectFileType, type FileType, SNIFF_BYTES } from '../core/filetype'
import { failpoint } from './failpoint'
import { replaceFile } from './files'

/**
 * File contents, one read-only file per distinct content, named by its SHA-256. A blob is complete
 * from the moment its name exists and never changes after. Nothing here deletes one: rows, history,
 * the trash and every restore point may still name it (rationale.md, item 163).
 */
export function createBlobs() {
  /** Bytes per folder, counted from disk once and then kept: only `adopt` adds to it. */
  const used = new Map<string, number>()

  const pathOf = (dir: string, sha256: string) => {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`blobs: "${sha256}" is not a SHA-256`)
    return join(dir, sha256)
  }

  const sizeOf = (path: string): number | null => statSync(path, { throwIfNoEntry: false })?.size ?? null

  const blobs = {
    used(dir: string): number {
      let bytes = used.get(dir)
      if (bytes === undefined) {
        bytes = existsSync(dir) ? readdirSync(dir).reduce((sum, f) => sum + (sizeOf(join(dir, f)) ?? 0), 0) : 0
        used.set(dir, bytes)
      }
      return bytes
    },

    /** The path of a blob whose length is what was recorded, or null. */
    find(dir: string, sha256: string, size: number): string | null {
      const path = pathOf(dir, sha256)
      return sizeOf(path) === size ? path : null
    },

    /**
     * Moves a finished, synced file into place under its hash. Safe to repeat after a crash at any
     * point: when the blob is already there, the file is dropped.
     */
    adopt(dir: string, file: string, sha256: string, size: number): void {
      mkdirSync(dir, { recursive: true })
      if (blobs.find(dir, sha256, size)) {
        rmSync(file, { force: true })
        return
      }
      blobs.used(dir)
      chmodSync(file, 0o444 & ~process.umask())
      failpoint('blob.before_rename')
      replaceFile(file, pathOf(dir, sha256))
      failpoint('blob.after_rename')
      used.set(dir, blobs.used(dir) + size)
    },

    /** The folder is about to go. */
    forget: (dir: string): boolean => used.delete(dir),
  }
  return blobs
}

/** What bytes already in memory are, as `inspectFile` says of a file. */
export const inspectBytes = (bytes: Uint8Array): Inspected => ({
  ...detectFileType(bytes.subarray(0, SNIFF_BYTES), bytes.subarray(-SNIFF_BYTES)),
  sha256: createHash('sha256').update(bytes).digest('hex'),
  size: bytes.length,
})

export type Blobs = ReturnType<typeof createBlobs>

export type Inspected = FileType & { readonly sha256: string; readonly size: number }

/** Reads a file back from disk: its hash, length and type. Yields between pieces, so requests go on. */
export async function inspectFile(path: string): Promise<Inspected> {
  const hash = createHash('sha256')
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const piece = new Uint8Array(1 << 20)
    let head = new Uint8Array(0)
    for (let offset = 0; offset < size; ) {
      const { bytesRead } = await file.read(piece, 0, piece.length, offset)
      if (bytesRead === 0) throw new Error(`${path}: shorter than its size says`)
      if (offset === 0) head = piece.slice(0, Math.min(bytesRead, SNIFF_BYTES))
      hash.update(piece.subarray(0, bytesRead))
      offset += bytesRead
    }
    const tail = new Uint8Array(Math.min(size, SNIFF_BYTES))
    if (tail.length) await file.read(tail, 0, tail.length, size - tail.length)
    return { ...detectFileType(head, tail), sha256: hash.digest('hex'), size }
  } finally {
    await file.close()
  }
}
