import { Database } from "bun:sqlite";
import { closeSync, constants, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, writeFileSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";

export type PointId = number;
export type PointInfo = { id: PointId; createdAt: number; label: string };

export interface RestorePointStore {
  readonly name: string;
  create(live: Database, label: string): PointId;
  list(): PointInfo[];
  materialize(id: PointId, dest: string): void;
  remove(id: PointId): void;
  collect(): { reclaimedBytes: number };
  bytesOnDisk(): number;
}

export function openPoint(store: RestorePointStore, id: PointId, scratch: string) {
  const path = join(scratch, `point-${store.name}-${id}.db`);
  store.materialize(id, path);
  return { db: new Database(path, { readonly: true }), path };
}

export function rollback(store: RestorePointStore, live: { db: Database; path: string }, id: PointId) {
  const undo = store.create(live.db, `倒回到 ${id} 之前`);
  const staged = `${live.path}.restore`;
  store.materialize(id, staged);
  const r = Bun.spawnSync(["sqlite3", "-bail", live.path, ".timeout 10000", `.restore "${staged}"`]);
  rmSync(staged, { force: true });
  if (r.exitCode !== 0 || r.stderr.length) throw new Error(`restore failed: ${r.stderr.toString()}`);
  live.db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  return undo;
}

function writeFileDurably(dest: string, bytes: Uint8Array) {
  const tmp = `${dest}.tmp`;
  const fd = openSync(tmp, "w");
  for (let off = 0; off < bytes.length; ) off += writeSync(fd, bytes, off, Math.min(bytes.length - off, 64 << 20));
  fsyncSync(fd);
  closeSync(fd);
  renameSync(tmp, dest);
}

function asRollbackJournalImage(bytes: Uint8Array) {
  bytes[18] = 1;
  bytes[19] = 1;
  return bytes;
}

function dirBytes(dir: string) {
  let n = 0;
  for (const f of readdirSync(dir)) n += statSync(join(dir, f)).blocks * 512;
  return n;
}

export class FullCopyStore implements RestorePointStore {
  readonly name = "full-copy";
  private next = 1;
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
    for (const p of this.list()) this.next = Math.max(this.next, p.id + 1);
  }
  create(live: Database, label: string) {
    const id = this.next++;
    const tmp = join(this.dir, `${id}.db.tmp`);
    rmSync(tmp, { force: true });
    live.run("VACUUM INTO ?", [tmp]);
    const fd = openSync(tmp, "r+");
    fsyncSync(fd);
    closeSync(fd);
    writeFileSync(join(this.dir, `${id}.label`), label);
    renameSync(tmp, join(this.dir, `${id}.db`));
    return id;
  }
  list() {
    return readdirSync(this.dir)
      .filter((f) => /^\d+\.db$/.test(f))
      .map((f) => ({ id: Number(f.split(".")[0]), createdAt: statSync(join(this.dir, f)).mtimeMs, label: "" }))
      .sort((a, b) => a.id - b.id);
  }
  materialize(id: PointId, dest: string) {
    copyFileSync(join(this.dir, `${id}.db`), dest);
  }
  remove(id: PointId) {
    rmSync(join(this.dir, `${id}.db`), { force: true });
    rmSync(join(this.dir, `${id}.label`), { force: true });
  }
  collect() {
    for (const f of readdirSync(this.dir)) if (f.endsWith(".tmp")) rmSync(join(this.dir, f));
    return { reclaimedBytes: 0 };
  }
  bytesOnDisk() {
    return dirBytes(this.dir);
  }
}

const CODEC_RAW = 0;
const CODEC_ZSTD = 1;

export type ChunkStats = { pages: number; newChunks: number; newChunkBytes: number };

export class ChunkStore implements RestorePointStore {
  readonly name: string;
  readonly store: Database;
  lastStats: ChunkStats = { pages: 0, newChunks: 0, newChunkBytes: 0 };
  constructor(private dir: string, private compress: boolean, storePageSize = 65536) {
    this.name = compress ? "chunk-zstd" : "chunk-raw";
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "points.db");
    const fresh = !existsSync(path);
    this.store = new Database(path, { create: true });
    if (fresh) {
      this.store.run(`PRAGMA page_size=${storePageSize}`);
      this.store.run("PRAGMA auto_vacuum=INCREMENTAL");
    }
    this.store.run("PRAGMA journal_mode=WAL");
    this.store.run("PRAGMA synchronous=FULL");
    this.store.exec(`
      CREATE TABLE IF NOT EXISTS chunk(id INTEGER PRIMARY KEY, hash BLOB NOT NULL UNIQUE, codec INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS point(id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, label TEXT NOT NULL, page_size INTEGER NOT NULL, page_count INTEGER NOT NULL, manifest BLOB NOT NULL);
    `);
  }

  create(live: Database, label: string) {
    const image = live.serialize();
    const pageSize = (image[16] << 8) | image[17] || 65536;
    const pageCount = image.length / pageSize;
    const manifest = new Uint32Array(pageCount);
    const find = this.store.prepare("SELECT id FROM chunk WHERE hash = ?");
    const put = this.store.prepare("INSERT INTO chunk(hash, codec, data) VALUES (?, ?, ?) RETURNING id");
    const stats: ChunkStats = { pages: pageCount, newChunks: 0, newChunkBytes: 0 };
    const id = this.store.transaction(() => {
      for (let p = 0; p < pageCount; p++) {
        const page = image.subarray(p * pageSize, (p + 1) * pageSize);
        const hash = Bun.SHA256.hash(page) as Uint8Array;
        const hit = find.get(hash) as { id: number } | null;
        if (hit) {
          manifest[p] = hit.id;
          continue;
        }
        let codec = CODEC_RAW;
        let data: Uint8Array = page;
        if (this.compress) {
          const z = Bun.zstdCompressSync(page, { level: 3 });
          if (z.length < page.length) {
            codec = CODEC_ZSTD;
            data = z;
          }
        }
        manifest[p] = (put.get(hash, codec, data) as { id: number }).id;
        stats.newChunks++;
        stats.newChunkBytes += data.length;
      }
      const row = this.store
        .query("INSERT INTO point(created_at, label, page_size, page_count, manifest) VALUES (?, ?, ?, ?, ?) RETURNING id")
        .get(Date.now(), label, pageSize, pageCount, Bun.zstdCompressSync(new Uint8Array(manifest.buffer))) as { id: number };
      return row.id;
    })();
    this.lastStats = stats;
    return id;
  }

  list() {
    return (this.store.query("SELECT id, created_at, label FROM point ORDER BY id").all() as { id: number; created_at: number; label: string }[]).map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      label: r.label,
    }));
  }

  private manifestOf(id: PointId) {
    const row = this.store.query("SELECT page_size, page_count, manifest FROM point WHERE id = ?").get(id) as { page_size: number; page_count: number; manifest: Uint8Array } | null;
    if (!row) throw new Error(`restore point ${id} not found`);
    const ids = new Uint32Array(Bun.zstdDecompressSync(row.manifest).buffer.slice(0));
    return { pageSize: row.page_size, ids };
  }

  materialize(id: PointId, dest: string) {
    const { pageSize, ids } = this.manifestOf(id);
    const out = new Uint8Array(ids.length * pageSize);
    const get = this.store.prepare("SELECT codec, data FROM chunk WHERE id = ?");
    this.store.transaction(() => {
      for (let p = 0; p < ids.length; p++) {
        const c = get.get(ids[p]) as { codec: number; data: Uint8Array };
        out.set(c.codec === CODEC_ZSTD ? Bun.zstdDecompressSync(c.data) : c.data, p * pageSize);
      }
    })();
    writeFileDurably(dest, asRollbackJournalImage(out));
  }

  remove(id: PointId) {
    this.store.run("DELETE FROM point WHERE id = ?", [id]);
  }

  collect() {
    const before = this.bytesOnDisk();
    this.store.transaction(() => {
      const max = (this.store.query("SELECT coalesce(max(id), 0) m FROM chunk").get() as { m: number }).m;
      const live = new Uint8Array(max + 1);
      for (const { id } of this.list()) for (const c of this.manifestOf(id).ids) live[c] = 1;
      const del = this.store.prepare("DELETE FROM chunk WHERE id = ?");
      for (const { id } of this.store.query("SELECT id FROM chunk").all() as { id: number }[]) if (!live[id]) del.run(id);
    })();
    this.store.run("PRAGMA incremental_vacuum");
    this.store.run("PRAGMA wal_checkpoint(TRUNCATE)");
    return { reclaimedBytes: before - this.bytesOnDisk() };
  }

  bytesOnDisk() {
    this.store.run("PRAGMA wal_checkpoint(TRUNCATE)");
    return dirBytes(this.dir);
  }
}

export class ReflinkStore implements RestorePointStore {
  readonly name = "reflink";
  private next = 1;
  constructor(private dir: string, private livePath: string) {
    mkdirSync(dir, { recursive: true });
    for (const p of this.list()) this.next = Math.max(this.next, p.id + 1);
  }
  create(live: Database, _label: string) {
    const [busy] = Object.values(live.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as object);
    if (busy) throw new Error("checkpoint busy: writers must be paused while cloning");
    const id = this.next++;
    const tmp = join(this.dir, `${id}.db.tmp`);
    copyFileSync(this.livePath, tmp, constants.COPYFILE_FICLONE_FORCE);
    renameSync(tmp, join(this.dir, `${id}.db`));
    return id;
  }
  list() {
    return readdirSync(this.dir)
      .filter((f) => /^\d+\.db$/.test(f))
      .map((f) => ({ id: Number(f.split(".")[0]), createdAt: 0, label: "" }))
      .sort((a, b) => a.id - b.id);
  }
  materialize(id: PointId, dest: string) {
    copyFileSync(join(this.dir, `${id}.db`), dest, constants.COPYFILE_FICLONE_FORCE);
    const fd = openSync(dest, "r+");
    writeSync(fd, new Uint8Array([1, 1]), 0, 2, 18);
    closeSync(fd);
  }
  remove(id: PointId) {
    rmSync(join(this.dir, `${id}.db`), { force: true });
  }
  collect() {
    return { reclaimedBytes: 0 };
  }
  bytesOnDisk() {
    return dirBytes(this.dir);
  }
}
