import { expect, test } from 'bun:test'
import { latest } from './latest'

test('asking many times while a read runs means one more read, started after the last question', async () => {
  const running: (() => void)[] = []
  let started = 0
  const read = latest(() => {
    started++
    return new Promise<void>((done) => running.push(done))
  })
  let answered = 0
  const first = read()
  const later = [read(), read(), read()].map((p) => p.then(() => answered++))
  expect(started).toBe(1)
  running[0]?.()
  await first
  await new Promise((r) => setTimeout(r, 1))
  expect(started).toBe(2)
  expect(answered).toBe(0)
  running[1]?.()
  await Promise.all(later)
  expect(started).toBe(2)
})

test('a read that fails does not stop the ones after it', async () => {
  let started = 0
  const read = latest(async () => {
    if (++started === 1) throw new Error('no answer')
  })
  const first = read()
  const second = read()
  await expect(first).rejects.toThrow('no answer')
  await second
  expect(started).toBe(2)
})
