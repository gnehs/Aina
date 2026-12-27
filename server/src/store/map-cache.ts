import type { Db } from './sqlite'

/** One cached map (docs/decisions/79). */
export type MapRow = {
  readonly key: string
  readonly size: number
  readonly sha256: string
  readonly madeAt: string
  readonly usedAt: string
  /** After a remake that failed: not tried again before this. */
  readonly retryAt: string | null
}

type Row = { key: string; size: number; sha256: string; made_at: string; used_at: string; retry_at: string | null }

const read = (r: Row): MapRow => ({
  key: r.key,
  size: r.size,
  sha256: r.sha256,
  madeAt: r.made_at,
  usedAt: r.used_at,
  retryAt: r.retry_at,
})

export function createMapCacheTable(db: Db) {
  return {
    /** Longest unused first. */
    all: (): MapRow[] => db.all<Row>('SELECT * FROM map_cache ORDER BY used_at, key').map(read),
    get(key: string): MapRow | null {
      const row = db.get<Row>('SELECT * FROM map_cache WHERE key = ?', [key])
      return row ? read(row) : null
    },
    put(r: MapRow): void {
      db.run(
        `INSERT INTO map_cache (key, size, sha256, made_at, used_at, retry_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET size = excluded.size, sha256 = excluded.sha256, made_at = excluded.made_at,
           used_at = excluded.used_at, retry_at = excluded.retry_at`,
        [r.key, r.size, r.sha256, r.madeAt, r.usedAt, r.retryAt],
      )
    },
    used(key: string, at: string): void {
      db.run('UPDATE map_cache SET used_at = ? WHERE key = ?', [at, key])
    },
    retryAfter(key: string, at: string): void {
      db.run('UPDATE map_cache SET retry_at = ? WHERE key = ?', [at, key])
    },
    remove(key: string): void {
      db.run('DELETE FROM map_cache WHERE key = ?', [key])
    },
    total(): { bytes: number; maps: number } {
      const row = db.get<{ bytes: number | null; maps: number }>(
        'SELECT sum(size) AS bytes, count(*) AS maps FROM map_cache',
      )
      return { bytes: row?.bytes ?? 0, maps: row?.maps ?? 0 }
    },
  }
}
