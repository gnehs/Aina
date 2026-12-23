import { afterEach, expect, jest, spyOn, test } from 'bun:test'
import { onBusy, patiently } from './busy'

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const busy = (seconds: string) =>
  Response.json(
    { ok: false, error: { code: 'busy', message: `等 ${seconds} 秒` } },
    {
      status: 429,
      headers: { 'retry-after': seconds },
    },
  )
const turn = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test('asks again when the server said to, tells what it said meanwhile, and then that it is over', async () => {
  jest.useFakeTimers()
  const answers = [busy('5'), busy('2'), Response.json({ ok: true })]
  const fetched = spyOn(globalThis, 'fetch').mockImplementation((async () => answers.shift()) as never)
  const said: (string | null)[] = []
  onBusy((why) => said.push(why))
  const done = patiently('/x', {})
  await turn()
  expect(fetched).toHaveBeenCalledTimes(1)
  jest.advanceTimersByTime(4_999)
  await turn()
  expect(fetched).toHaveBeenCalledTimes(1)
  jest.advanceTimersByTime(1)
  await turn()
  expect(fetched).toHaveBeenCalledTimes(2)
  expect(said).toEqual(['等 5 秒', '等 2 秒'])
  jest.advanceTimersByTime(2_000)
  expect((await done).status).toBe(200)
  expect(said).toEqual(['等 5 秒', '等 2 秒', null])
})

test('stops waiting when nobody wants the answer any more, and hands on other refusals', async () => {
  const said: (string | null)[] = []
  onBusy((why) => said.push(why))
  const other = Response.json({ ok: false, error: { code: 'throttled' } }, { status: 429 })
  const fetched = spyOn(globalThis, 'fetch').mockImplementation((async () => busy('60')) as never)
  const stop = new AbortController()
  const done = patiently('/x', { signal: stop.signal })
  await new Promise((r) => setTimeout(r, 5))
  stop.abort()
  await expect(done).rejects.toThrow()
  expect(said).toEqual(['等 60 秒', null])
  fetched.mockImplementation((async () => other) as never)
  expect(await patiently('/x', {})).toBe(other)
})
