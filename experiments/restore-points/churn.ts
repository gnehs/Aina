import { copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyBatch, openLive } from "./project";

const base = join(tmpdir(), "aina-restore-bench", "base-4096-none-1.18.db");
const path = join(tmpdir(), "aina-churn.db");
for (const intensity of ["light", "heavy"] as const) {
  for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
  copyFileSync(base, path);
  const db = openLive(path);
  for (let i = 1; i <= 3; i++) applyBatch(db, intensity, i);
  const owner = () => new Map((db.query("SELECT pageno, name FROM dbstat").all() as { pageno: number; name: string }[]).map((r) => [r.pageno, r.name]));
  const hashes = (img: Uint8Array) => Array.from({ length: img.length / 4096 }, (_, p) => Bun.hash(img.subarray(p * 4096, (p + 1) * 4096)));
  const before = hashes(db.serialize());
  applyBatch(db, intensity, 4);
  const after = hashes(db.serialize());
  const names = owner();
  const changed: Record<string, number> = {};
  after.forEach((h, p) => {
    if (before[p] !== h) changed[names.get(p + 1) ?? "free/other"] = (changed[names.get(p + 1) ?? "free/other"] ?? 0) + 1;
  });
  console.log(intensity, JSON.stringify(Object.entries(changed).sort((a, b) => b[1] - a[1])));
  db.close();
}
rmSync(path, { force: true });
