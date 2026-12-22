/** Jobs that misbehave in every way an isolate must survive (isolate/pool.test.ts). */
import { serve } from '../isolate/serve'

const spin = (ms: number) => {
  const end = performance.now() + ms
  while (performance.now() < end);
}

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
  environment: (_: null) => Object.keys(process.env),
  long: (n: number) => 'x'.repeat(n),
}

serve(jobs)
