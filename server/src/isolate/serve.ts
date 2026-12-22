/** The child's side of an isolate (pool.ts): `serve({ name: handler })` in the entry file. */
import { setPriority } from 'node:os'
import type { FromChild, Jobs, ToChild } from './pool'

/** Below the server, so on a machine with few cores requests are still answered while a job runs. */
const niceness = 10

export function serve(jobs: Jobs): void {
  setPriority(niceness)
  const watchdog = new Worker(new URL('./watchdog.ts', import.meta.url).href)
  watchdog.postMessage({ maxMemoryMb: Number(process.argv[2]), parent: process.ppid })
  const reply = (m: FromChild) => process.send?.(m)

  process.on('disconnect', () => process.exit(0))
  process.on('message', async (m: ToChild) => {
    const { id } = m
    try {
      const job = jobs[m.job]
      if (!job) throw new Error(`no job named ${m.job}`)
      const value = await job(JSON.parse(m.input) as never, (partial: unknown) =>
        reply({ type: 'partial', id, value: JSON.stringify(partial) }),
      )
      reply({ type: 'done', id, value: JSON.stringify(value) ?? 'null', rssMb: process.memoryUsage.rss() / 1048576 })
    } catch (e) {
      reply({ type: 'failed', id, message: e instanceof Error ? (e.stack ?? e.message) : String(e) })
    }
  })
  reply({ type: 'ready' })
}
