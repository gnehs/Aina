import { afterEach, expect, test } from 'bun:test'
import { chunk, fetchChunk } from './OnDemand'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** The server as the browser finds it: whether it answers, and whether it still has the screen's file. */
function site(now: { answers: boolean; has: boolean }) {
  const reply = async () => {
    if (!now.answers) throw new TypeError('Failed to fetch')
    return new Response('ok')
  }
  globalThis.fetch = Object.assign(reply, { preconnect: realFetch.preconnect })
  return chunk(async () => {
    if (!now.answers || !now.has) throw new TypeError('Failed to fetch dynamically imported module')
    return { default: () => null }
  })
}

test('a screen that cannot be fetched says whether to wait or to load the page again, and comes once it can', async () => {
  const now = { answers: false, has: true }
  const screen = site(now)
  expect(await fetchChunk(screen)).toBe('unreachable')
  now.answers = true
  now.has = false
  expect(await fetchChunk(screen)).toBe('gone')
  expect(screen.ready).toBeNull()
  now.has = true
  expect(await fetchChunk(screen)).toBeNull()
  expect(screen.ready).not.toBeNull()
})
