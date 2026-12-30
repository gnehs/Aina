/**
 * Tests that mostly wait, for a page to settle or a time to run out, run a few beside each other. Each has
 * something `setUp` made to itself while it runs, a browser say, and the next one takes it over. A file with a
 * real Chromium takes a fraction of the time that way.
 */
import { afterAll, test } from 'bun:test'
import { availableParallelism } from 'node:os'
import { allTests } from './before-release'

/** With all tests on, other files run beside this one. */
const all = !!process.env[allTests]
/**
 * On macOS every Chromium goes through WindowServer, which keeps to about one core however many there are. With
 * three to a file and nine such files at once, pages waited longer for it than the tests wait for them.
 */
const most = all && process.platform === 'darwin' ? 1 : 6
const atOnce = Math.min(most, Math.max(1, Math.floor(availableParallelism() / (all ? 6 : 3))))

/** Bun counts the wait for a turn as well, so the time a test may take is counted here, from its turn on. */
const waitingToo = 30 * 60_000

type Made = {
  /** After a test that passed: as the next one is to find it. */
  readonly tidy: () => Promise<unknown>
  /** After one that failed, which may still be at it, and after the last. */
  readonly end: () => Promise<unknown>
}

/** Any test may come first: what one leaves behind must not be what another needs. */
export function sideBySide<T extends Made>(setUp: () => T, usualMs = 30_000) {
  const waiting: (() => void)[] = []
  const unused: T[] = []
  let free = atOnce
  const turn = async () => {
    if (free > 0) free--
    else await new Promise<void>((go) => waiting.push(go))
  }
  const over = () => {
    const next = waiting.shift()
    if (next) next()
    else free++
  }

  async function run(work: (made: T) => unknown, ms: number) {
    const made = unused.pop() ?? setUp()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error(`not done after ${ms} ms`)), ms)
    })
    try {
      await Promise.race([Promise.resolve(made).then(work), late])
      await made.tidy()
      unused.push(made)
    } catch (e) {
      await made.end()
      throw e
    } finally {
      clearTimeout(timer)
    }
  }
  const inTurn = async (work: (made: T) => unknown, ms: number) => {
    await turn()
    await run(work, ms).finally(over)
  }
  afterAll(async () => {
    await Promise.all(unused.splice(0).map((made) => made.end()))
  })

  const adds =
    (to: typeof test.concurrent) =>
    (name: string, work: (made: T) => unknown, ms: number = usualMs) =>
      to(name, () => inTurn(work, ms), waitingToo)
  return { test: adds(test.concurrent), beforeRelease: adds(test.concurrent.skipIf(!all)) }
}
