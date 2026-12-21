import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { applyBatch, buildProject, integrityOk, openLive, tableDigest, type DbConfig, type Intensity } from "./project";
import { ChunkStore, FullCopyStore, openPoint, ReflinkStore, rollback, type RestorePointStore } from "./stores";

const { values: a } = parseArgs({
  options: {
    intensity: { type: "string", default: "light" },
    "page-size": { type: "string", default: "4096" },
    "auto-vacuum": { type: "string", default: "none" },
    points: { type: "string", default: "76" },
    stores: { type: "string", default: "full,raw,zstd" },
    scale: { type: "string", default: "1" },
    root: { type: "string", default: join(tmpdir(), "aina-restore-bench") },
    out: { type: "string" },
  },
});

const cfg: DbConfig = { pageSize: Number(a["page-size"]), autoVacuum: a["auto-vacuum"] as DbConfig["autoVacuum"] };
const intensity = a.intensity as Intensity;
const POINTS = Number(a.points);
const scale = Number(a.scale);
const CHECK = [...new Set([1, Math.round(POINTS * 0.15), Math.round(POINTS * 0.5), Math.round(POINTS * 0.63), Math.round(POINTS * 0.8), POINTS])];

const basePath = join(a.root, `base-${cfg.pageSize}-${cfg.autoVacuum}-${scale}.db`);
mkdirSync(a.root, { recursive: true });
if (!existsSync(basePath)) {
  const t = performance.now();
  buildProject(basePath, cfg, scale);
  console.error(`built ${basePath} in ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
const runDir = join(a.root, `run-${intensity}-${cfg.pageSize}-${cfg.autoVacuum}-${a.stores!.replaceAll(",", "+")}`);
rmSync(runDir, { recursive: true, force: true });
mkdirSync(runDir, { recursive: true });
const livePath = join(runDir, "data.db");
copyFileSync(basePath, livePath);
const live = { db: openLive(livePath), path: livePath };
live.db.run("PRAGMA wal_autocheckpoint=0");

const stores: RestorePointStore[] = a.stores!.split(",").map((s) => {
  if (s === "full") return new FullCopyStore(join(runDir, "full"));
  if (s === "raw") return new ChunkStore(join(runDir, "raw"), false);
  if (s === "zstd") return new ChunkStore(join(runDir, "zstd"), true);
  if (s === "reflink") return new ReflinkStore(join(runDir, "reflink"), livePath);
  throw new Error(s);
});

const ms = (t: number) => performance.now() - t;
const timeline: Record<string, unknown>[] = [];
const createMs: Record<string, number[]> = Object.fromEntries(stores.map((s) => [s.name, []]));
const truth = new Map<number, Record<string, string>>();
const ids: Record<string, number[]> = Object.fromEntries(stores.map((s) => [s.name, []]));
const fsFree = () => statfsFree(runDir);
const freeAtStart = fsFree();

for (let i = 1; i <= POINTS; i++) {
  let t = performance.now();
  applyBatch(live.db, intensity, i);
  const batchMs = ms(t);
  const walFrames = Object.values(live.db.query("PRAGMA wal_checkpoint(PASSIVE)").get() as Record<string, number>)[1];
  live.db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  const row: Record<string, unknown> = { i, batchMs, walFrames, liveBytes: statSync(livePath).size };
  const order = stores.map((_, k) => stores[(k + i) % stores.length]);
  for (const s of order) {
    t = performance.now();
    ids[s.name].push(s.create(live.db, `auto ${i}`));
    createMs[s.name].push(ms(t));
    row[`${s.name}.bytes`] = s.bytesOnDisk();
    if (s instanceof ChunkStore) {
      row[`${s.name}.newChunks`] = s.lastStats.newChunks;
      row[`${s.name}.newChunkBytes`] = s.lastStats.newChunkBytes;
    }
  }
  if (stores.some((s) => s.name === "reflink")) row["fs.usedSinceStart"] = freeAtStart - fsFree();
  if (CHECK.includes(i)) truth.set(i, tableDigest(live.db));
  timeline.push(row);
  console.error(JSON.stringify(row));
}

const stat = (xs: number[]) => {
  const s = [...xs].sort((x, y) => x - y);
  return { n: s.length, median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1] };
};

const result: Record<string, unknown> = { cfg, intensity, points: POINTS, scale, liveBytes: statSync(livePath).size, check: CHECK };
for (const s of stores) {
  const r: Record<string, unknown> = { bytes: s.bytesOnDisk(), createMs: stat(createMs[s.name]) };
  const matMs: number[] = [];
  const verified: Record<number, boolean> = {};
  for (const i of CHECK) {
    const id = ids[s.name][i - 1];
    const t = performance.now();
    const { db, path } = openPoint(s, id, runDir);
    db.query("SELECT count(*) FROM _aina_cells WHERE sheet_id = 3").get();
    matMs.push(ms(t));
    const same = JSON.stringify(tableDigest(db)) === JSON.stringify(truth.get(i));
    db.close();
    const rw = new Database(path);
    verified[i] = same && integrityOk(rw);
    rw.close();
    rmSync(path);
  }
  r.materializeMs = stat(matMs);
  r.verified = verified;

  const before = s.bytesOnDisk();
  const expire = s.list().slice(0, Math.round(POINTS * 0.26));
  let t = performance.now();
  for (const p of expire) s.remove(p.id);
  const removeMs = ms(t);
  t = performance.now();
  const { reclaimedBytes } = s.collect();
  r.expire = { points: expire.length, removeMs, collectMs: ms(t), bytesBefore: before, bytesAfter: s.bytesOnDisk(), reclaimedByCollect: reclaimedBytes };
  result[s.name] = r;
}
for (const s of [...stores].sort((x, y) => Number(x.name === "full-copy") - Number(y.name === "full-copy"))) {
  const r = result[s.name] as Record<string, unknown>;
  const rbMs: number[] = [];
  const current = tableDigest(live.db);
  const mid = CHECK[2];
  let t = performance.now();
  const undo = rollback(s, live, ids[s.name][mid - 1]);
  rbMs.push(ms(t));
  const rolledOk = JSON.stringify(tableDigest(live.db)) === JSON.stringify(truth.get(mid)) && integrityOk(live.db);
  t = performance.now();
  rollback(s, live, undo);
  rbMs.push(ms(t));
  live.db.run("PRAGMA wal_autocheckpoint=0");
  const undoneOk = JSON.stringify(tableDigest(live.db)) === JSON.stringify(current) && integrityOk(live.db);
  r.rollbackMs = stat(rbMs);
  r.rollbackOk = rolledOk;
  r.rollbackUndoOk = undoneOk;

  console.error(s.name, JSON.stringify(r));
}
if (stores.some((s) => s.name === "reflink")) result["fs.usedSinceStart"] = freeAtStart - fsFree();
result.timeline = timeline;
if (a.out) await Bun.write(a.out, JSON.stringify(result, null, 2));

function statfsFree(p: string) {
  const s = require("node:fs").statfsSync(p);
  return s.bavail * s.bsize;
}
