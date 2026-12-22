// 同時 N 個請求，比三種執行單位：每個請求一個程序、每個人一個程序、全部共用一個。
// 每個請求都等平台 200 ms 再用 5 ms CPU。記憶體是期間量到的最高值。
import { readFileSync } from 'node:fs'
import { type Backend, cleanup, linux, quantile, start } from './host'

const bundle = process.argv[2] ?? ''
const runs = Number(process.env.RUNS ?? 5)

/** Linux 用 PSS：共用的頁平均分攤，加起來才是真的多用的。macOS 用 RSS，會重複計算共用的頁。 */
function memoryMb(pids: number[]): { shared: number; own: number } {
  if (!linux) {
    const r = Bun.spawnSync(['ps', '-o', 'rss=', '-p', pids.join(',')]).stdout.toString()
    return {
      shared:
        r
          .trim()
          .split('\n')
          .reduce((s, x) => s + Number(x), 0) / 1024,
      own: Number.NaN,
    }
  }
  let [pss, own] = [0, 0]
  for (const pid of pids) {
    try {
      const text = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      pss += Number(text.match(/^Pss:\s+(\d+)/m)?.[1] ?? 0)
      for (const m of text.matchAll(/^Private_\w+:\s+(\d+)/gm)) own += Number(m[1])
    } catch {}
  }
  return { shared: pss / 1024, own: own / 1024 }
}

async function round(kind: 'request' | 'person' | 'one', n: number, people: number) {
  const live = new Map<string, Promise<Backend>>()
  const pids = () => Promise.all([...live.values()]).then((bs) => bs.map((b) => b.pid))
  let peak = 0
  let bad = 0
  const began = performance.now()
  const times = await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const key = kind === 'request' ? `r${i}` : kind === 'person' ? `p${i % people}` : 'one'
      const b = live.get(key) ?? start(bundle)
      live.set(key, b)
      const res = await (await b).fetch('/api/work')
      if (!res.ok || (await res.json()).pid !== (await b).pid) bad++
      return performance.now() - began
    }).concat(
      // 全部都啟動、都還沒結束時量一次。
      (async () => {
        const all = await pids()
        peak = memoryMb(all).shared
        return -1
      })(),
    ),
  )
  const done = times.filter((t) => t >= 0)
  const bs = await Promise.all(live.values())
  await Promise.all(bs.map((b) => b.stop()))
  return { p50: quantile(done, 0.5), last: Math.max(...done), peak, processes: bs.length, bad }
}

const cases = [
  ...([10, 50] as const).flatMap((n) => [
    ['request', n, 5],
    ['person', n, 5],
    ['one', n, 5],
  ]),
] as ['request' | 'person' | 'one', number, number][]
const seen = new Map<string, Awaited<ReturnType<typeof round>>[]>()
for (let r = 0; r < runs; r++)
  for (const c of cases) {
    const k = c.join()
    seen.set(k, [...(seen.get(k) ?? []), await round(...c)])
    await Bun.sleep(200)
  }
const mid = (xs: number[]) =>
  `${quantile(xs, 0.5).toFixed(0)} (${Math.min(...xs).toFixed(0)}–${Math.max(...xs).toFixed(0)})`
console.log('執行單位,同時,人數 | 程序 | p50 ms | 最後一個 ms | 最高記憶體 MB | 錯誤')
for (const [k, rs] of seen)
  console.log(
    `${k} | ${rs[0]?.processes} | ${mid(rs.map((r) => r.p50))} | ${mid(rs.map((r) => r.last))} | ${mid(rs.map((r) => r.peak))} | ${rs.reduce((s, r) => s + r.bad, 0)}`,
  )
cleanup()
