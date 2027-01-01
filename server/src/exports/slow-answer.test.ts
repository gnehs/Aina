/**
 * A PDF can take longer than the server lets a connection be quiet (`idleTimeout` in main.ts): the pictures, the
 * wait for its turn and the print add up to some 75 seconds at worst. It is still answered, because Bun cuts no
 * request that brought a body while it is being worked on, and every export is a POST. This fails if an upgrade
 * of Bun changes that, and then the requests that export need `bun.timeout`.
 */
import { expect, test } from 'bun:test'

test('a POST that stays quiet past idleTimeout is still answered, where a GET is cut', async () => {
  const server = Bun.serve({
    port: 0,
    idleTimeout: 4,
    async fetch(request) {
      await request.text()
      await Bun.sleep(12_000)
      return new Response('answered')
    },
  })
  const ask = (init?: RequestInit) =>
    fetch(server.url, init).then(
      (r) => r.text(),
      () => 'cut',
    )
  try {
    expect(await Promise.all([ask(), ask({ method: 'POST', body: '{}' })])).toEqual(['cut', 'answered'])
  } finally {
    server.stop(true)
  }
}, 30_000)
