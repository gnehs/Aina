import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const dir = join(tmpdir(), "aina-file-per-chunk");
rmSync(dir, { recursive: true, force: true });
const N = 50_600;
const page = new Uint8Array(4096);
let t = performance.now();
for (let i = 0; i < N; i++) {
  crypto.getRandomValues(page.subarray(0, 64));
  const h = Bun.SHA256.hash(page, "hex") as string;
  const d = join(dir, h.slice(0, 2));
  if (i < 256 || !(globalThis as any)[d]) { mkdirSync(d, { recursive: true }); (globalThis as any)[d] = 1; }
  writeFileSync(join(d, h), page);
}
const writeMs = performance.now() - t;
const du = Number(Bun.spawnSync(["du", "-sk", dir]).stdout.toString().split("\t")[0]) * 1024;
t = performance.now();
let n = 0;
for (const sub of readdirSync(dir)) for (const f of readdirSync(join(dir, sub))) { readFileSync(join(dir, sub, f)); n++; }
const readMs = performance.now() - t;
console.log(JSON.stringify({ files: N, payloadBytes: N * 4096, duBytes: du, writeMs: Math.round(writeMs), readAllMs: Math.round(readMs), read: n }));
rmSync(dir, { recursive: true, force: true });
