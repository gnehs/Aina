/** Run where locks seem to be taken and do not hold (no-locks.ts): prints what a job comes to when the trial saw nothing. */
import { join } from 'node:path'
import { createIsolates } from '../isolate/pool'
import type { jobs } from './isolate-child'

const pool = createIsolates({}, join(import.meta.dir, 'calm-child.ts'))
const trial = await pool.check()
const box = pool.isolate<typeof jobs>({ entry: join(import.meta.dir, 'isolate-child.ts'), timeoutMs: 20_000 })
console.log(JSON.stringify({ trial, job: await box.run('double', 'ann', 1) }))
process.exit(0)
