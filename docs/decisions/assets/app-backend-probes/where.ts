// 兩個程序互相看得到什麼。
import { readlinkSync } from 'node:fs'
import { cleanup, start } from './host'

const [a, b] = [await start(process.argv[2] ?? ''), await start(process.argv[2] ?? '')]
console.log('執行程式的網路', readlinkSync('/proc/self/ns/net'))
console.log(await (await a.fetch(`/api/where?dir=${b.dir}&pid=${b.pid}`)).json())
console.log(await (await b.fetch(`/api/where?dir=${a.dir}&pid=${a.pid}`)).json())
await a.stop()
await b.stop()
cleanup()
