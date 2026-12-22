// 一個程序的記憶體和執行緒，以及暫停、放掉、關掉要多久。
import { readdirSync, readFileSync } from 'node:fs'
import { cleanup, linux, start, stat } from './host'

const bundle = process.argv[2] ?? ''
const flags = process.argv.slice(3)
const bs = await Promise.all(Array.from({ length: 10 }, () => start(bundle, null, flags)))
for (const b of bs) for (let i = 0; i < 20; i++) await (await b.fetch('/api/hello')).json()
await Bun.sleep(1000)
if (linux) {
  const read = (pid: number, name: string) =>
    Number(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? 0) /
    1024
  for (const name of ['Rss', 'Pss', 'Private_Dirty'])
    console.log(`${name} MB ${stat(bs.map((b) => read(b.pid, name)))}`)
  console.log(`執行緒 ${stat(bs.map((b) => readdirSync(`/proc/${b.pid}/task`).length))}`)
} else {
  const rss = Bun.spawnSync(['ps', '-o', 'rss=', '-p', bs.map((b) => b.pid).join(',')])
    .stdout.toString()
    .trim()
    .split('\n')
    .map((x) => Number(x) / 1024)
  console.log(`Rss MB ${stat(rss)}`)
  const foot = bs.map(
    (b) =>
      Number(
        Bun.spawnSync(['footprint', '-p', String(b.pid)])
          .stdout.toString()
          .match(/Footprint: (\d+) KB/)?.[1] ?? Number.NaN,
      ) / 1024,
  )
  console.log(`自己的 MB（footprint） ${stat(foot)}`)
}
const wake: number[] = []
for (const b of bs)
  for (let i = 0; i < 5; i++) {
    process.kill(b.pid, 'SIGSTOP')
    await Bun.sleep(20)
    const t = performance.now()
    process.kill(b.pid, 'SIGCONT')
    if ((await (await b.fetch('/api/hello')).json()).pid !== b.pid) throw new Error('wrong')
    wake.push(performance.now() - t)
  }
console.log(`停住後叫醒並回應 ms ${stat(wake)}`)
await Promise.all(bs.map((b) => b.stop()))
cleanup()
