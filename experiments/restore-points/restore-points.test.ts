import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyBatch, buildProject, integrityOk, openLive, tableDigest } from "./project";
import { ChunkStore, FullCopyStore, openPoint, rollback, type RestorePointStore } from "./stores";

const POINTS = 12;
const CHECKED = [1, 3, 6, 9, 12];

for (const make of [
  (d: string) => new FullCopyStore(join(d, "full")),
  (d: string) => new ChunkStore(join(d, "raw"), false),
  (d: string) => new ChunkStore(join(d, "zstd"), true),
]) {
  const dir = mkdtempSync(join(tmpdir(), "aina-rp-test-"));
  const store: RestorePointStore = make(dir);
  test(`${store.name}: points reproduce the project, rollback is reversible`, () => {
    const livePath = join(dir, "data.db");
    buildProject(livePath, { pageSize: 4096, autoVacuum: "none" }, 0.03);
    const live = { db: openLive(livePath), path: livePath };
    const truth = new Map<number, Record<string, string>>();
    for (let i = 1; i <= POINTS; i++) {
      applyBatch(live.db, i % 3 === 0 ? "heavy" : "light", i);
      const id = store.create(live.db, `auto ${i}`);
      if (CHECKED.includes(i)) truth.set(id, tableDigest(live.db));
    }
    expect(store.list().length).toBe(POINTS);
    expect(new Set([...truth.values()].map((d) => JSON.stringify(d))).size).toBe(CHECKED.length);

    for (const [id, digest] of truth) {
      const { db, path } = openPoint(store, id, dir);
      expect(tableDigest(db)).toEqual(digest);
      db.close();
      const rw = new Database(path);
      expect(integrityOk(rw)).toBe(true);
      rw.close();
    }

    const current = tableDigest(live.db);
    const target = [...truth.keys()][1];
    const undo = rollback(store, live, target);
    expect(tableDigest(live.db)).toEqual(truth.get(target)!);
    expect(integrityOk(live.db)).toBe(true);
    if (store instanceof ChunkStore) {
      store.create(live.db, "right after rollback");
      expect(store.lastStats.newChunks).toBeLessThanOrEqual(2);
    }
    applyBatch(live.db, "light", 99);
    rollback(store, live, undo);
    expect(tableDigest(live.db)).toEqual(current);
    expect(integrityOk(live.db)).toBe(true);

    for (const p of store.list().slice(0, 6)) store.remove(p.id);
    store.collect();
    for (const id of [...truth.keys()].filter((id) => store.list().some((p) => p.id === id))) {
      const { db } = openPoint(store, id, dir);
      expect(tableDigest(db)).toEqual(truth.get(id)!);
      db.close();
    }
    live.db.close();
    if (store instanceof ChunkStore) store.store.close();
    rmSync(dir, { recursive: true, force: true });
  }, 120_000);
}
