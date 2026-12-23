import { afterAll, expect, jest, test } from 'bun:test'
import { settleMs, watchSettled } from './settled'

const page = { visibilityState: 'visible', focused: true }
const windows = new EventTarget()
const documents = new EventTarget()
Object.defineProperty(documents, 'visibilityState', { get: () => page.visibilityState })
const before = { window: globalThis.window, document: globalThis.document }
Object.assign(globalThis, { window: windows, document: Object.assign(documents, { hasFocus: () => page.focused }) })
jest.useFakeTimers()
afterAll(() => {
  jest.useRealTimers()
  Object.assign(globalThis, before)
})

test('a page counts as in front only after half a second of being seen and focused, anew each time', () => {
  let settled = false
  const stop = watchSettled((now) => {
    settled = now
  })
  const after = (ms: number) => {
    jest.advanceTimersByTime(ms)
    return settled
  }
  expect([after(settleMs - 1), after(1)]).toEqual([false, true])

  page.focused = false
  windows.dispatchEvent(new Event('blur'))
  expect([settled, after(settleMs)]).toEqual([false, false])

  page.focused = true
  windows.dispatchEvent(new Event('focus'))
  expect([settled, after(settleMs - 1), after(1)]).toEqual([false, false, true])

  page.visibilityState = 'hidden'
  documents.dispatchEvent(new Event('visibilitychange'))
  expect([settled, after(settleMs)]).toEqual([false, false])
  stop()
})
