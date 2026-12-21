import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "results");
const MB = (b: number) => (b / 1048576).toFixed(0);
const t = (s: { median: number; min: number; max: number }) => `${s.median.toFixed(0)} (${s.min.toFixed(0)}–${s.max.toFixed(0)})`;
const rows: string[] = ["| run | store | 76 點總占用 MB | 建立 ms | 取出 ms | 倒回 ms | 刪 20 點後 MB | 回收耗時 ms | 內容與 integrity |", "|---|---|---|---|---|---|---|---|---|"];
const wal: string[] = ["| run | 起始 MB | 結束 MB | WAL 頁框總數 | 新塊總數 | WAL 頁框 / 新塊 |", "|---|---|---|---|---|---|"];
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const r = JSON.parse(readFileSync(join(dir, f), "utf8"));
  const run = f.replace(".json", "");
  for (const name of ["full-copy", "chunk-raw", "chunk-zstd", "reflink"]) {
    const s = r[name];
    if (!s) continue;
    const bytes = name === "reflink" ? r.timeline.at(-1)["fs.usedSinceStart"] + r.timeline[0].liveBytes : s.bytes;
    const ok = Object.values(s.verified).every(Boolean) && s.rollbackOk && s.rollbackUndoOk;
    const expired = name === "reflink" ? "n/a" : MB(s.expire.bytesAfter);
    rows.push(`| ${run} | ${name} | ${MB(bytes)} | ${t(s.createMs)} | ${t(s.materializeMs)} | ${t(s.rollbackMs)} | ${expired} | ${name === "reflink" ? "n/a" : s.expire.collectMs.toFixed(0)} | ${ok ? `ok ×${Object.keys(s.verified).length}` : "FAIL"} |`);
  }
  const key = r["chunk-raw"] ? "chunk-raw" : r["chunk-zstd"] ? "chunk-zstd" : null;
  if (key) {
    const frames = r.timeline.slice(1).reduce((a: number, x: any) => a + x.walFrames, 0);
    const chunks = r.timeline.slice(1).reduce((a: number, x: any) => a + x[`${key}.newChunks`], 0);
    wal.push(`| ${run} | ${MB(r.timeline[0].liveBytes)} | ${MB(r.timeline.at(-1).liveBytes)} | ${frames} | ${chunks} | ${(frames / chunks).toFixed(2)} |`);
  }
}
console.log(rows.join("\n") + "\n\n" + wal.join("\n"));
