import { describe, expect, test } from 'bun:test'
import { createGuestBudget } from './guest-budget'

/** A budget with a clock that work moves on. */
function withClock(address: { size: number; perSecond: number }, everyone: { size: number; perSecond: number }) {
  let now = 0
  const pass = (ms: number) => {
    now += ms
  }
  return { ...createGuestBudget({ address, everyone }, () => now), pass }
}

describe('how much of the server guests may take', () => {
  test('work is counted by the time it takes, for one address and for all together', async () => {
    const { spend, pass } = withClock({ size: 1_000, perSecond: 100 }, { size: 3_000, perSecond: 200 })
    expect(await spend('1.1.1.1', () => pass(1_500))).toMatchObject({ ok: true })
    // 500 owed, and one more to start with, at 100 a second.
    expect(await spend('1.1.1.1', () => pass(1))).toEqual({ ok: false, retryAfterMs: 5_010 })
    expect(await spend('2.2.2.2', () => pass(2_500))).toMatchObject({ ok: true })
    expect(await spend('3.3.3.3', () => pass(1))).toMatchObject({ ok: false })
    pass(60_000)
    expect(await spend('1.1.1.1', () => pass(1))).toMatchObject({ ok: true })
  })

  test('work that fails is counted too', async () => {
    const rule = { size: 1_000, perSecond: 100 }
    const { spend, pass } = withClock(rule, rule)
    const fails = spend('1.1.1.1', () => {
      pass(2_000)
      throw new Error('no')
    })
    await expect(fails).rejects.toThrow('no')
    expect(await spend('1.1.1.1', () => 1)).toMatchObject({ ok: false })
  })

  test('those who wait at the same time are charged for that time once', async () => {
    const rule = { size: 1_000, perSecond: 100 }
    const { spend, pass } = withClock(rule, rule)
    const waiting = Promise.withResolvers<void>()
    const begun = Promise.withResolvers<void>()
    const all = Array.from({ length: 20 }, (_, i) =>
      spend(`10.0.0.${i}`, () => {
        if (i === 19) begun.resolve()
        return waiting.promise
      }),
    )
    await begun.promise
    pass(900)
    waiting.resolve()
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true)
    expect(await spend('10.0.0.1', () => 1)).toMatchObject({ ok: true })
    await spend('10.0.0.1', () => pass(200))
    expect(await spend('10.0.0.2', () => 1)).toMatchObject({ ok: false })
  })

  test('many sent at once do not all get in before the first is counted, and others get a turn between them', async () => {
    const rule = { size: 1_000, perSecond: 1 }
    const { spend, pass } = withClock(rule, rule)
    let done = 0
    const all = Array.from({ length: 60 }, () =>
      spend('1.1.1.1', () => {
        pass(100)
        done++
      }),
    )
    const between = new Promise<number>((resolve) => setImmediate(() => resolve(done)))
    expect(await between).toBeLessThan(10)
    expect((await Promise.all(all)).filter((r) => r.ok).length).toBe(10)
  })

  test('people whose address is not known do not use up one address together', async () => {
    const { spend, pass } = withClock({ size: 100, perSecond: 1 }, { size: 1_000, perSecond: 1 })
    for (let i = 0; i < 5; i++) expect(await spend(null, () => pass(150))).toMatchObject({ ok: true })
  })
})
