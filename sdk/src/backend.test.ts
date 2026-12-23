import { expect, test } from 'bun:test'
import { ConnectSchema, readConnect } from '../../server/src/apps/connect'
import { serveBackend } from './backend'

test('aina.json cannot give a connection the name of something `env` has already', async () => {
  let has: string[] = []
  const { fetch } = serveBackend({
    async fetch(_request: Request, env: object) {
      has = Object.keys(env)
      return new Response()
    },
  })
  await fetch?.(new Request('http://app.invalid/'), async () => ({ kind: 'value', value: null }), { waitUntil() {} })
  expect(has).toContain('writeSheet')
  for (const name of has) {
    const said = readConnect(ConnectSchema.parse({ [name]: { url: 'https://photos.example.com' } }))
    expect([name, 'problems' in said]).toEqual([name, true])
  }
})
