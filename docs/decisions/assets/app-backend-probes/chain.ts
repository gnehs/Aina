// 整條路：前端 → Aina → 後端程序 → 平台代發（加金鑰）→ 假的 Immich，圖片用串流回來。
// 比「每個請求一個程序」和「同一個人共用、閒置 5 秒才關」。Aina 和平台代發在這支程式裡。
import * as host from './host'

const { cleanup, quantile, start } = host
const bundle = process.argv[2] ?? ''
const key = 'immich-key-7f3a9c'
const size = 30_000
const photo = crypto.getRandomValues(new Uint8Array(size))
const big = 200 * 1024 * 1024
let refused = 0
const immich = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request) {
    if (request.headers.get('x-api-key') !== key) {
      refused++
      return new Response('no key', { status: 401 })
    }
    if (request.url.endsWith('/big')) {
      let left = big
      const piece = new Uint8Array(64 * 1024)
      return new Response(
        new ReadableStream({
          pull(c) {
            if (left <= 0) return c.close()
            left -= piece.length
            c.enqueue(piece)
          },
        }),
      )
    }
    return new Response(photo, { headers: { 'content-type': 'image/webp' } })
  },
})
const asked: string[] = []
/** 平台代發：連線的名稱換成網址，金鑰在這裡才加上。 */
const platform = (request: Request) => {
  const path = new URL(request.url).pathname.replace(/^\/immich/, '')
  asked.push(JSON.stringify([...request.headers]))
  return fetch(`${immich.url.origin}${path}`, { headers: { 'x-api-key': key } })
}

let mode: 'request' | 'person' = 'request'
let shared: Promise<host.Backend> | null = null
let started = 0
const aina = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 60,
  async fetch(request) {
    const path = new URL(request.url).pathname
    if (mode === 'person') {
      if (!shared) started++
      shared ??= start(bundle, platform)
      return (await shared).fetch(path)
    }
    started++
    const b = await start(bundle, platform)
    const r = await b.fetch(path)
    // 內容送完才結束程序。
    const done = new TransformStream({ flush: () => void b.stop() })
    return new Response(r.body?.pipeThrough(done), { status: r.status, headers: r.headers })
  },
})

async function gallery(at: string, width: number) {
  const times: number[] = []
  let bad = 0
  const queue = Array.from({ length: 100 }, () => crypto.randomUUID())
  const began = performance.now()
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (let id = queue.pop(); id; id = queue.pop()) {
        const t = performance.now()
        const r = await fetch(`${at}/api/photos/${id}`, {
          headers: { 'x-api-key': at === aina.url.origin ? 'forged' : key },
        })
        const got = await r.arrayBuffer()
        if (!r.ok || got.byteLength !== size) bad++
        times.push(performance.now() - t)
      }
    }),
  )
  return { all: performance.now() - began, each: quantile(times, 0.5), bad }
}
const runs = Number(process.env.RUNS ?? 5)
const seen = new Map<string, { all: number; each: number; bad: number; cpu: number; started: number }[]>()
await gallery(immich.url.origin, 6)
for (let i = 0; i < runs; i++)
  for (const width of [6, 20])
    for (const kind of ['direct', 'request', 'person'] as const) {
      const [cpu, n] = [host.cpuMs, started]
      if (kind !== 'direct') mode = kind
      const r = await gallery(kind === 'direct' ? immich.url.origin : aina.url.origin, width)
      if (shared) await (await shared).stop()
      shared = null
      await Bun.sleep(300)
      seen.set(`${kind},${width}`, [
        ...(seen.get(`${kind},${width}`) ?? []),
        { ...r, cpu: host.cpuMs - cpu, started: started - n },
      ])
    }
const mid = (xs: number[]) =>
  `${quantile(xs, 0.5).toFixed(0)} (${Math.min(...xs).toFixed(0)}–${Math.max(...xs).toFixed(0)})`
console.log('100 張 30 KB，同時幾張 | 程序 | 全部 ms | 每張中位 ms | 後端用的 CPU ms | 錯誤')
for (const [k, rs] of seen)
  console.log(
    `${k} | ${rs[0]?.started} | ${mid(rs.map((r) => r.all))} | ${mid(rs.map((r) => r.each))} | ${mid(rs.map((r) => r.cpu))} | ${rs.reduce((s, r) => s + r.bad, 0)}`,
  )

mode = 'request'
const t = performance.now()
let bytes = 0
const b = await start(bundle, platform)
let peak = 0
const watch = setInterval(() => {
  const kb = host.linux
    ? Number(
        require('node:fs')
          .readFileSync(`/proc/${b.pid}/status`, 'utf8')
          .match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0,
      )
    : Number(Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(b.pid)]).stdout.toString())
  peak = Math.max(peak, kb / 1024)
}, 20)
for await (const c of (await b.fetch('/api/big')).body ?? []) bytes += c.length
clearInterval(watch)
console.log(
  `串流 200 MB：${((performance.now() - t) / 1000).toFixed(2)} 秒，收到 ${(bytes / 1024 / 1024).toFixed(0)} MB，後端程序最高 RSS ${peak.toFixed(0)} MB`,
)
const leak = await (await b.fetch('/api/leak')).text()
await b.stop()
console.log(
  `金鑰出現在後端程序的環境或參數：${leak.includes(key)}，出現在後端送出的標頭：${asked.some((a) => a.includes(key))}，Immich 拒絕：${refused}`,
)
immich.stop(true)
aina.stop(true)
cleanup()
process.exit(0)
