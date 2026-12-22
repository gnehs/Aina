/** Jobs that misbehave in every way an isolate must survive (isolate/pool.test.ts). */
import { writeSync } from 'node:fs'
import { finished } from 'node:stream/promises'
import { say } from '../isolate/channel'
import { outputFile, readGiven, resolveGiven } from '../isolate/files'
import { serve } from '../isolate/serve'

const spin = (ms: number) => {
  const end = performance.now() + ms
  while (performance.now() < end);
}

const orNull = (ask: () => string) => {
  try {
    return ask()
  } catch {
    return null
  }
}

const held: Uint8Array[] = []

export const jobs = {
  double: (n: number) => n * 2,
  spin: (ms: number) => {
    spin(ms)
    return process.pid
  },
  async partial(n: number, emit: (p: { got: number }) => void) {
    emit({ got: n })
    await Bun.sleep(20)
    for (;;);
  },
  throws: (_: null) => {
    throw new Error('the job threw')
  },
  /** Univer's IMAGE did this: a rejection nobody waits for, and a result that never comes. */
  rejects: (_: null) => {
    void Promise.reject(new Error('nobody waits for this'))
    return new Promise<never>(() => {})
  },
  hoard: (_: null) => {
    const kept: Uint8Array[] = []
    for (;;) kept.push(new Uint8Array(4 * 1024 * 1024).fill(1))
  },
  /** Takes `mb` and keeps it. */
  hold: (mb: number) => {
    held.push(new Uint8Array(mb * 1024 * 1024).fill(1))
  },
  /** Is done, and then computes for as long as it is let. */
  lingers: (_: null) => {
    setTimeout(() => spin(60_000), 50)
  },
  environment: (_: null) => Object.keys(process.env),
  long: (n: number) => 'x'.repeat(n),
  read: (paths: string[]) => paths.map((p) => orNull(() => readGiven(p).toString('utf8'))),
  resolve: (asked: [specifier: string, from: string][]) =>
    asked.map(([s, from]) => orNull(() => resolveGiven(s, from))),
  async write(text: string) {
    const out = outputFile()
    out.end(text)
    await finished(out)
  },
  /** What code someone else brought in could say to the server. */
  misbehave({ how, path }: { how: 'garbage' | 'huge' | 'unasked' | 'flood' | 'open'; path: string }) {
    if (how === 'garbage') writeSync(3, Buffer.from('\0\0\0\u0004\0\0\0\0{"a}'))
    if (how === 'huge') writeSync(3, Buffer.from([0, 0, 0, 2, 0xff, 0xff, 0xff, 0xff, 0x7b, 0x7d]))
    if (how === 'open') say({ type: 'open', why: 'no_seccomp', detail: '' })
    if (how === 'flood') for (let i = 0; i < 3; i++) say({ type: 'read', path })
    if (how === 'unasked') {
      say({ type: 'done', rssMb: 1 }, Buffer.from('1'))
      say({ type: 'done', rssMb: 1 }, Buffer.from('2'))
    }
    return Bun.sleep(3_000)
  },
}

await serve(jobs)
