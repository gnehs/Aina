import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyBatch, buildProject, integrityOk, openLive } from "./project";
import { ChunkStore, FullCopyStore, openPoint, rollback, type RestorePointStore } from "./stores";

const [role, kind, dir, arg] = Bun.argv.slice(2);
const open = (k: string, d: string): RestorePointStore => (k === "full" ? new FullCopyStore(join(d, "full")) : new ChunkStore(join(d, k), k === "zstd"));
const labelOf = (s: RestorePointStore, d: string, id: number) =>
  s instanceof ChunkStore ? s.list().find((p) => p.id === id)!.label : existsSync(join(d, "full", `${id}.label`)) ? readFileSync(join(d, "full", `${id}.label`), "utf8") : "";

function quickDigest(db: Database) {
  return JSON.stringify([
    db.query("SELECT count(*), total(version), total(length(value)), total(length(style)) FROM _aina_cells").values(),
    db.query("SELECT count(*), total(version), total(length(text)) FROM _aina_paragraphs").values(),
    db.query("SELECT count(*), total(id), total(amount), total(length(note)) FROM bookings").values(),
    db.query("SELECT count(*), total(amount) FROM expenses").values(),
    db.query("SELECT total(version) FROM _aina_nodes").values(),
  ]);
}

if (role === "child") {
  const livePath = join(dir, "data.db");
  const live = { db: openLive(livePath), path: livePath };
  const store = open(kind, dir);
  const phase = (p: string) => writeFileSync(join(dir, "phase"), p);
  for (let i = Number(arg); ; i++) {
    phase("batch");
    applyBatch(live.db, "light", i);
    const label = `p${i}`;
    writeFileSync(join(dir, `digest-${label}.json`), quickDigest(live.db));
    phase("create");
    store.create(live.db, label);
    if (i % 4 === 0) {
      phase("rollback");
      rollback(store, live, store.list()[0].id);
    }
    if (i % 5 === 0) {
      phase("collect");
      for (const p of store.list().slice(0, -4)) store.remove(p.id);
      store.collect();
    }
  }
} else {
  const trials = Number(arg ?? 40);
  const root = join(tmpdir(), "aina-restore-crash");
  mkdirSync(root, { recursive: true });
  const base = join(root, "base.db");
  if (!existsSync(base)) buildProject(base, { pageSize: 4096, autoVacuum: "none" }, 0.3);
  const report = { kind, trials, killedIn: {} as Record<string, number>, pointsChecked: 0, pointsWithDigest: 0, bad: [] as string[] };
  const d = join(root, `run-${kind}`);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  copyFileSync(base, join(d, "data.db"));
  for (let t = 0; t < trials; t++) {
    const child = Bun.spawn(["bun", import.meta.path, "child", kind, d, String(t * 1000)], { stdout: "ignore", stderr: "pipe" });
    await Bun.sleep(400 + Math.random() * 1200);
    child.kill("SIGKILL");
    await child.exited;
    const err = await new Response(child.stderr).text();
    if (child.signalCode !== "SIGKILL") report.bad.push(`trial ${t}: child exited on its own: ${err.slice(0, 300)}`);
    const ph = existsSync(join(d, "phase")) ? readFileSync(join(d, "phase"), "utf8") : "start";
    report.killedIn[ph] = (report.killedIn[ph] ?? 0) + 1;

    const liveDb = new Database(join(d, "data.db"));
    if (!integrityOk(liveDb)) report.bad.push(`trial ${t}: live data.db failed integrity_check (killed in ${ph})`);
    liveDb.close();
    const store = open(kind, d);
    store.collect();
    for (const p of store.list()) {
      const { db, path } = openPoint(store, p.id, d);
      const label = labelOf(store, d, p.id);
      const digestFile = join(d, `digest-${label}.json`);
      const actual = quickDigest(db);
      db.close();
      const rw = new Database(path);
      const ok = integrityOk(rw);
      rw.close();
      rmSync(path);
      report.pointsChecked++;
      if (!ok) report.bad.push(`trial ${t}: point ${p.id} (${label}) failed integrity_check (killed in ${ph})`);
      if (label.startsWith("p") && existsSync(digestFile)) {
        report.pointsWithDigest++;
        if (readFileSync(digestFile, "utf8") !== actual) report.bad.push(`trial ${t}: point ${p.id} (${label}) differs from the project at creation (killed in ${ph})`);
      }
    }
    for (const p of store.list().slice(0, -4)) store.remove(p.id);
    store.collect();
    if (store instanceof ChunkStore) store.store.close();
    for (const f of readdirSync(d)) if (f.endsWith(".restore")) rmSync(join(d, f));
  }
  console.log(JSON.stringify(report));
}
