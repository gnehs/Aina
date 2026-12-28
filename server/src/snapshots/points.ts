import { createHash } from 'node:crypto'
import { closeSync, fstatSync, fsyncSync, openSync, readSync, rmSync, writeSync } from 'node:fs'
import { failpoint } from '../store/failpoint'
import type { Db } from '../store/sqlite'

/**
 * The page store behind restore points (decision 15-8): a database image cut into its pages, each
 * page stored once under its SHA-256 and zstd-compressed, and per point only the list of chunk ids.
 * Pages are read from and written to files in batches, so memory stays flat however large the
 * database is. This file knows nothing of log.db; the engine decides which points are alive.
 */

const RAW = 0
const ZSTD = 1
const batchPages = 256

export type Extracted = 'ok' | 'missing' | 'damaged'

export function ensurePointSchema(points: Db): void {
  points.exec(`
    CREATE TABLE IF NOT EXISTS chunk (
      id    INTEGER PRIMARY KEY AUTOINCREMENT,
      hash  BLOB NOT NULL UNIQUE,
      codec INTEGER NOT NULL,
      data  BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS point (
      id         TEXT PRIMARY KEY,
      page_size  INTEGER NOT NULL,
      page_count INTEGER NOT NULL,
      manifest   BLOB NOT NULL
    );
  `)
}

function* pagesOf(file: string, pageSize: number, pageCount: number): Generator<Uint8Array> {
  const fd = openSync(file, 'r')
  try {
    if (fstatSync(fd).size < pageSize * pageCount) throw new Error(`${file}: shorter than ${pageCount} pages`)
    const buf = new Uint8Array(pageSize * batchPages)
    for (let first = 0; first < pageCount; first += batchPages) {
      const n = Math.min(batchPages, pageCount - first)
      const want = n * pageSize
      let got = 0
      while (got < want) got += readSync(fd, buf, got, want - got, first * pageSize + got)
      for (let i = 0; i < n; i++) yield buf.subarray(i * pageSize, (i + 1) * pageSize)
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * Stores the first `pageCount` pages of `file` as point `id`, new chunks and manifest in one
 * points.db transaction: a crash leaves either the whole point or nothing. The file must not change
 * while this runs. Returns the SHA-256 of the image, which the caller keeps outside points.db.
 */
export function ingest(points: Db, id: string, file: string, pageSize: number, pageCount: number): string {
  const image = createHash('sha256')
  const manifest = new Uint32Array(pageCount)
  points.tx(() => {
    let p = 0
    for (const page of pagesOf(file, pageSize, pageCount)) {
      image.update(page)
      const hash = createHash('sha256').update(page).digest()
      const hit = points.get<{ id: number }>('SELECT id FROM chunk WHERE hash = ?', [hash])
      if (hit) {
        manifest[p++] = hit.id
        continue
      }
      const z = Bun.zstdCompressSync(page, { level: 3 })
      const [codec, data] = z.length < page.length ? [ZSTD, z] : [RAW, page]
      points.run('INSERT INTO chunk (hash, codec, data) VALUES (?, ?, ?)', [hash, codec, data])
      // Not RETURNING: SQLite then keeps a copy of every 64 KiB page the insert touches, to be able to take it back.
      const row = points.get<{ id: number }>('SELECT last_insert_rowid() AS id')
      if (!row) throw new Error('chunk insert returned nothing')
      manifest[p++] = row.id
    }
    points.run('INSERT OR REPLACE INTO point (id, page_size, page_count, manifest) VALUES (?, ?, ?, ?)', [
      id,
      pageSize,
      pageCount,
      Bun.zstdCompressSync(new Uint8Array(manifest.buffer)),
    ])
    failpoint('snapshot.before_points_commit')
  })
  return image.digest('hex')
}

/** The pages of a point are not what was put in, and never will be again: chunks do not change. */
class Damaged extends Error {}
/** Anything else that goes wrong, a full disk or one that cannot be read just now, says nothing about the point. */
const isDamage = (e: unknown) =>
  e instanceof Damaged || /^SQLITE_(CORRUPT|NOTADB)/.test((e as { code?: unknown }).code?.toString() ?? '')

function unpacked(data: Uint8Array): Uint8Array {
  try {
    return Bun.zstdDecompressSync(data)
  } catch (cause) {
    throw new Damaged('does not decompress', { cause })
  }
}

function manifestOf(points: Db, id: string): { pageSize: number; ids: Uint32Array } | null {
  const row = points.get<{ page_size: number; page_count: number; manifest: Uint8Array }>(
    'SELECT page_size, page_count, manifest FROM point WHERE id = ?',
    [id],
  )
  if (!row) return null
  const bytes = unpacked(row.manifest)
  if (bytes.byteLength % 4 !== 0) throw new Damaged(`point ${id}: manifest has ${bytes.byteLength} bytes`)
  const ids = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  if (ids.length !== row.page_count) throw new Damaged(`point ${id}: manifest has ${ids.length} pages`)
  return { pageSize: row.page_size, ids }
}

/**
 * Writes point `id` to `dest` as a database file in rollback-journal mode, so opening it creates no
 * -wal or -shm. The image must hash to `expected`; otherwise `dest` is removed and 'damaged' returned, which
 * is for good. What only went wrong this time is thrown.
 * Pauses after every batch. Whoever drives it may let other work in there: a chunk never changes, and
 * one goes only once no point is left that uses it.
 */
function* extraction(points: Db, id: string, dest: string, expected: string): Generator<undefined, Extracted> {
  let m: ReturnType<typeof manifestOf>
  try {
    m = manifestOf(points, id)
  } catch (e) {
    if (isDamage(e)) return 'damaged'
    throw e
  }
  if (!m) return 'missing'
  const { pageSize, ids } = m
  const image = createHash('sha256')
  const buf = new Uint8Array(pageSize * batchPages)
  const fd = openSync(dest, 'w', 0o600)
  const write = (first: number): boolean => {
    const n = Math.min(batchPages, ids.length - first)
    for (let i = 0; i < n; i++) {
      const c = points.get<{ codec: number; data: Uint8Array }>('SELECT codec, data FROM chunk WHERE id = ?', [
        ids[first + i] ?? 0,
      ])
      if (!c) return false
      const page = c.codec === ZSTD ? unpacked(c.data) : c.data
      if (page.length !== pageSize) return false
      image.update(page)
      buf.set(page, i * pageSize)
    }
    // Bytes 18–19 are the write and read format versions: 1 is rollback journal, 2 is WAL.
    if (first === 0) buf.set([1, 1], 18)
    // A disk that is almost full takes a part and says so only here.
    if (writeSync(fd, buf, 0, n * pageSize) !== n * pageSize) throw new Error(`${dest}: not all of it was written`)
    return true
  }
  let complete = false
  try {
    let first = 0
    while (first < ids.length && points.tx(() => write(first))) {
      first += batchPages
      yield
    }
    complete = first >= ids.length
    if (complete) fsyncSync(fd)
  } catch (e) {
    complete = false
    if (!isDamage(e)) throw e
  } finally {
    closeSync(fd)
    if (!complete) rmSync(dest, { force: true })
  }
  if (complete && image.digest('hex') === expected) return 'ok'
  rmSync(dest, { force: true })
  return 'damaged'
}

/** Holds the server until it is done, for a rewind, which may let nothing in between. */
export function extract(...args: Parameters<typeof extraction>): Extracted {
  const steps = extraction(...args)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** The same, letting other requests in after every megabyte. */
export async function extractSlowly(...args: Parameters<typeof extraction>): Promise<Extracted> {
  const steps = extraction(...args)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

export function hasPoint(points: Db, id: string): boolean {
  return !!points.get('SELECT 1 AS x FROM point WHERE id = ?', [id])
}

export function storedPointIds(points: Db): string[] {
  return points.all<{ id: string }>('SELECT id FROM point').map((r) => r.id)
}

/**
 * Mark and sweep: drops every point not in `live`, then every chunk no remaining point uses. One
 * transaction, so a crash keeps everything as it was. Rerunning it gives the same result.
 */
export function sweep(points: Db, live: ReadonlySet<string>): { points: number; chunks: number } {
  const removed = points.tx(() => {
    let dropped = 0
    for (const id of storedPointIds(points)) {
      if (live.has(id)) continue
      points.run('DELETE FROM point WHERE id = ?', [id])
      dropped++
    }
    const max = points.get<{ m: number | null }>('SELECT max(id) AS m FROM chunk')?.m ?? 0
    const used = new Uint8Array(max + 1)
    for (const id of storedPointIds(points)) {
      const m = manifestOf(points, id)
      if (m) for (const c of m.ids) used[c] = 1
    }
    let chunks = 0
    for (const { id } of points.all<{ id: number }>('SELECT id FROM chunk')) {
      if (used[id]) continue
      points.run('DELETE FROM chunk WHERE id = ?', [id])
      chunks++
    }
    failpoint('collect.before_commit')
    return { points: dropped, chunks }
  })
  points.run('PRAGMA incremental_vacuum')
  points.checkpoint()
  return removed
}
