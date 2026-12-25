import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { jobs } from '../testing/isolate-child'
import { createIsolates } from './pool'

const entry = join(import.meta.dir, '../testing/isolate-child.ts')
const pools: ReturnType<typeof createIsolates>[] = []
afterAll(() => {
  for (const p of pools) p.stop()
})

function isolated(limits: Parameters<typeof createIsolates>[0] = {}, options: { timeoutMs?: number } = {}) {
  const pool = createIsolates({ slots: 2, ...limits })
  pools.push(pool)
  return {
    pool,
    box: pool.isolate<typeof jobs>({ entry, timeoutMs: 400, maxMemoryMb: 300, maxBytes: 1000, ...options }),
  }
}

/** The longest this process went without a turn while `work` ran. */
async function longestBlock(work: Promise<unknown>) {
  let last = performance.now()
  let worst = 0
  const tick = setInterval(() => {
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
  }, 2)
  await work
  clearInterval(tick)
  return worst
}

describe('an isolate', () => {
  test('returns a result, and keeps the child warm for the next job', async () => {
    const { box, pool } = isolated()
    expect(await box.run('double', 'ann', 21)).toEqual({ ok: true, value: 42 })
    const [first] = pool.processes()
    expect(await box.run('spin', 'ann', 1)).toEqual({ ok: true, value: first ?? -1 })
  })

  test('kills a job that never yields, without blocking this process, and works again after', async () => {
    const { box } = isolated()
    await box.run('double', 'ann', 1)
    const job = box.run('spin', 'ann', 60_000)
    expect(await longestBlock(job)).toBeLessThan(200)
    expect(await job).toEqual({ ok: false, why: 'timeout' })
    expect(await box.run('double', 'ann', 2)).toEqual({ ok: true, value: 4 })
  })

  test('hands over what the job emitted before it ran out of time', async () => {
    const { box } = isolated()
    expect(await box.run('partial', 'ann', 7)).toEqual({ ok: false, why: 'timeout', partial: { got: 7 } })
  })

  test('a crash, an unhandled rejection and running out of memory each end only their own job', async () => {
    const { box } = isolated({}, { timeoutMs: 20_000 })
    expect(await box.run('throws', 'ann', null)).toEqual({ ok: false, why: 'failed' })
    expect(await box.run('rejects', 'ann', null)).toEqual({ ok: false, why: 'crashed' })
    expect(await box.run('hoard', 'ann', null)).toEqual({ ok: false, why: 'crashed' })
    expect(await box.run('double', 'ann', 3)).toEqual({ ok: true, value: 6 })
  })

  test('a child left holding much is not kept, even when its jobs may use far more', async () => {
    const pool = createIsolates({ slots: 2 })
    pools.push(pool)
    const box = pool.isolate<typeof jobs>({ entry, timeoutMs: 20_000, maxMemoryMb: 2048, maxBytes: 1000 })
    await box.run('hold', 'ann', 16)
    expect(pool.processes()).toHaveLength(1)
    await box.run('hold', 'ann', 600)
    expect(pool.processes()).toHaveLength(0)
  })

  test('refuses input and output over the size limit', async () => {
    const { box } = isolated()
    expect(await box.run('double', 'ann', 'x'.repeat(2000) as never)).toEqual({ ok: false, why: 'too_large' })
    expect(await box.run('long', 'ann', 2000)).toEqual({ ok: false, why: 'too_large' })
  })

  test('the child sees no secrets in its environment', async () => {
    const { box } = isolated()
    process.env.AINA_TEST_SECRET = 'x'
    const r = await box.run('environment', 'ann', null)
    delete process.env.AINA_TEST_SECRET
    expect(r.ok && r.value).toEqual(['NODE_ENV'])
  })
})

describe('sharing the slots', () => {
  test('no more than `slots` run at once', async () => {
    const { box, pool } = isolated({ slots: 2, idle: 0 }, { timeoutMs: 5000 })
    await pool.check()
    let most = 0
    const watch = setInterval(() => {
      most = Math.max(most, pool.processes().length)
    }, 5)
    const all = await Promise.all(['a', 'b', 'c', 'd'].map((who) => box.run('spin', who, 100)))
    clearInterval(watch)
    expect(all.every((r) => r.ok)).toBe(true)
    expect(most).toBe(2)
  })

  test("one owner's slow jobs leave a slot for everyone else", async () => {
    const { box } = isolated({ slots: 2 }, { timeoutMs: 1500 })
    const order: string[] = []
    const slow = Array.from({ length: 5 }, () => box.run('spin', 'greedy', 60_000).then(() => order.push('greedy')))
    const others = ['ben', 'cat'].map((who) => box.run('double', who, 1).then(() => order.push(who)))
    await Promise.all(others)
    expect(order).toEqual(['ben', 'cat'])
    void slow
  })

  test('waiting owners take turns, however many jobs one of them queued', async () => {
    const { box } = isolated({ slots: 1 }, { timeoutMs: 5000 })
    const order: string[] = []
    const run = (who: string) => box.run('spin', who, 5).then(() => order.push(who))
    await Promise.all([run('a'), run('a'), run('a'), run('b'), run('c')])
    expect(order).toEqual(['a', 'a', 'b', 'c', 'a'])
  })

  test('refuses as busy when an owner has too many waiting, or a job waited too long', async () => {
    const { box } = isolated({ slots: 1, queuePerOwner: 1, queueMs: 100 }, { timeoutMs: 1000 })
    const first = box.run('spin', 'ann', 600)
    const waits = box.run('double', 'ann', 1)
    expect(await box.run('double', 'ann', 1)).toEqual({ ok: false, why: 'busy' })
    expect(await waits).toEqual({ ok: false, why: 'busy' })
    expect((await first).ok).toBe(true)
  })
})
