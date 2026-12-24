/** The child's side of an isolate (pool.ts): `serve({ name: handler })` in the entry file. */
import { setPriority } from 'node:os'
import { inLanguage } from '../core/speaking'
import { attempts } from './attempts'
import { next, say } from './channel'
import { confine, NotConfined } from './confine'
import { heldMb, statm } from './memory'
import type { Job, Jobs } from './pool'
import type { Watched } from './watchdog'

/** Below the server, so on a machine with few cores requests are still answered while a job runs. */
const niceness = 10

const json = (value: unknown) => Buffer.from(JSON.stringify(value) ?? 'null')

/** Everything that has to be there before the files are out of reach. */
async function settle(): Promise<void> {
  setPriority(niceness)
  const watchdog = new Worker(new URL('./watchdog.ts', import.meta.url).href)
  const watching = new Promise((resolve) => watchdog.addEventListener('message', resolve, { once: true }))
  watchdog.postMessage({ maxMemoryMb: Number(process.argv[2]), parent: process.ppid, statm } satisfies Watched)
  await watching
  // The time zone is a file, read when first asked for and then kept.
  new Date(0).getTimezoneOffset()
}

/** Called once the entry's own modules are loaded: from here on this process can open nothing. */
export async function serve(jobs: Jobs): Promise<never> {
  await settle()
  try {
    confine()
  } catch (e) {
    const { why, detail } = e instanceof NotConfined ? e : new NotConfined('unsupported', String(e))
    say({ type: 'open', why, detail })
    process.exit(1)
  }
  // Nothing the job does later could still be trusted, and its result may never come.
  for (const event of ['unhandledRejection', 'uncaughtException'] as const) {
    process.on(event, (e: unknown) => {
      console.error(e)
      process.exit(1)
    })
  }
  say({ type: 'ready' })

  const all: Jobs = { ...jobs, attempts }
  for (;;) {
    const { header, body } = await next()
    if (header.type !== 'job') throw new Error('isolate: an answer to nothing')
    try {
      const job = all[header.job] as Job<unknown, unknown, unknown> | undefined
      if (!job) throw new Error(`no job named ${header.job}`)
      const input: unknown = JSON.parse(body.toString('utf8'))
      const value = await inLanguage(header.language, () => job(input, (p) => say({ type: 'partial' }, json(p))))
      say({ type: 'done', rssMb: heldMb(statm) }, json(value))
    } catch (e) {
      const message = e instanceof Error ? (e.stack ?? e.message) : String(e)
      say({ type: 'failed', message: message.slice(0, 4000) })
    }
  }
}
