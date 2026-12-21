import { closeSync, fsyncSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { applyBatch, openLive } from "./project";
import { ChunkStore, openPoint, rollback } from "./stores";

const runDir = Bun.argv[2];
const ROUNDS = 8;
let warm = false;
const livePath = join(runDir, "data.db");
const live = { db: openLive(livePath), path: livePath };
const stores = [new ChunkStore(join(runDir, "raw"), false), new ChunkStore(join(runDir, "zstd"), true)];
const ms = (t: number) => performance.now() - t;
const samples: Record<string, number[]> = {};
const add = (k: string, v: number) => warm && (samples[k] ??= []).push(v);

for (let round = 0; round < ROUNDS; round++) {
  warm = round > 0;
  applyBatch(live.db, "heavy", 5000 + round);
  live.db.run("PRAGMA wal_checkpoint(TRUNCATE)");

  let t = performance.now();
  const image = live.db.serialize();
  add("phase.serialize", ms(t));
  const pageSize = 4096;
  t = performance.now();
  const hashes: Uint8Array[] = [];
  for (let p = 0; p < image.length / pageSize; p++) hashes.push(Bun.SHA256.hash(image.subarray(p * pageSize, (p + 1) * pageSize)) as Uint8Array);
  add("phase.sha256", ms(t));
  t = performance.now();
  const find = stores[0].store.prepare("SELECT id FROM chunk WHERE hash = ?");
  stores[0].store.transaction(() => {
    for (const h of hashes) find.get(h);
  })();
  add("phase.lookup", ms(t));

  const order = round % 2 ? [...stores].reverse() : stores;
  for (const s of order) {
    t = performance.now();
    const id = s.create(live.db, `timing ${round}`);
    add(`${s.name}.create`, ms(t));
    console.error(`round ${round} ${s.name} create`, JSON.stringify(s.lastStats));
    t = performance.now();
    const { db, path } = openPoint(s, id, runDir);
    db.query("SELECT count(*) FROM _aina_cells WHERE sheet_id = 3").get();
    add(`${s.name}.materialize`, ms(t));
    db.close();
    rmSync(path);
    const target = s.list()[s.list().length - 4].id;
    t = performance.now();
    const undo = rollback(s, live, target);
    add(`${s.name}.rollback`, ms(t));
    t = performance.now();
    rollback(s, live, undo);
    add(`${s.name}.rollbackUndo`, ms(t));
  }

  t = performance.now();
  const bytes = readFileSync(livePath);
  const fd = openSync(join(runDir, "plain-copy.db"), "w");
  for (let off = 0; off < bytes.length; ) off += writeSync(fd, bytes, off, Math.min(bytes.length - off, 64 << 20));
  fsyncSync(fd);
  closeSync(fd);
  add("plainCopyLiveDb", ms(t));
  t = performance.now();
  live.db.run("VACUUM INTO ?", [join(runDir, "vacuum-into.db")]);
  add("vacuumInto", ms(t));
  rmSync(join(runDir, "plain-copy.db"));
  rmSync(join(runDir, "vacuum-into.db"));
}

const out: Record<string, unknown> = { rounds: ROUNDS - 1, liveBytes: Bun.file(livePath).size };
for (const [k, v] of Object.entries(samples)) {
  const s = [...v].sort((a, b) => a - b);
  out[k] = { median: +s[s.length >> 1].toFixed(1), min: +s[0].toFixed(1), max: +s[s.length - 1].toFixed(1) };
}
console.log(JSON.stringify(out, null, 2));
