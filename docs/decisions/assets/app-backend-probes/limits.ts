// 停不下來和吃記憶體的程式怎麼結束，下一個請求多久後恢復。上限用 LIMITS 給，例如 '--cpu=3:3 --data=268435456'。
import { readFileSync } from 'node:fs'
import { cleanup, linux, start } from './host'

const bundle = process.argv[2] ?? ''
for (const path of ['/api/hello', '/api/spin', '/api/hog']) {
  const b = await start(bundle)
  let peak = 0
  const watch = setInterval(() => {
    try {
      if (linux)
        peak = Math.max(
          peak,
          Number(readFileSync(`/proc/${b.pid}/status`, 'utf8').match(/^RssAnon:\s+(\d+)/m)?.[1] ?? 0) / 1024,
        )
      if (peak > 2000) process.kill(b.pid, 'SIGKILL')
    } catch {}
  }, 5)
  const t = performance.now()
  const got = await b.fetch(path).then(
    (r) => `HTTP ${r.status}`,
    (e) => String(e.code ?? e.message),
  )
  const ms = performance.now() - t
  const end = got.startsWith('HTTP') ? '還活著' : await b.exited
  clearInterval(watch)
  const t2 = performance.now()
  const next = await start(bundle)
  const ok = (await next.fetch('/api/hello')).ok
  console.log(
    `${path}：前端這邊 ${got}，${ms.toFixed(0)} ms，程序結束 ${end}，最高 RssAnon ${peak.toFixed(0)} MB；重新啟動 ${(performance.now() - t2).toFixed(0)} ms ${ok}`,
  )
  await b.stop()
  await next.stop()
}
cleanup()
process.exit(0)
