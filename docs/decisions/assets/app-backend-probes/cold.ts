// 冷啟動、熱的請求、關閉要多久。每一輪輪流量，讓雜訊平均分給每一種。
import { cleanup, start, stat } from './host'

const bundle = process.argv[2] ?? ''
const kinds: Record<string, string[]> = { bun: [], 'bun --smol': ['--smol'] }
const got = Object.fromEntries(
  Object.keys(kinds).map((k) => [k, { cold: [] as number[], warm: [] as number[], stop: [] as number[] }]),
)
let bad = 0
for (let i = 0; i < Number(process.env.N ?? 30); i++)
  for (const [k, flags] of Object.entries(kinds)) {
    const g = got[k]
    if (!g) continue
    let t = performance.now()
    const b = await start(bundle, null, flags)
    const r = await b.fetch('/api/hello')
    if ((await r.json()).pid !== b.pid) bad++
    g.cold.push(performance.now() - t)
    for (let j = 0; j < 5; j++) {
      t = performance.now()
      await (await b.fetch('/api/hello')).json()
      g.warm.push(performance.now() - t)
    }
    t = performance.now()
    await b.stop()
    g.stop.push(performance.now() - t)
  }
for (const [k, g] of Object.entries(got))
  console.log(`${k}\n  冷 ms ${stat(g.cold)}\n  熱 ms ${stat(g.warm)}\n  關 ms ${stat(g.stop)}`)
console.log(`回應的程序不對：${bad}`)
cleanup()
