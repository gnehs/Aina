import { expect, test } from 'bun:test'
import { untilCut } from './streams'

const endless = () => new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array([1])) })

test('a body breaks off the moment it is cut, also while nothing comes', async () => {
  const cut = new AbortController()
  let over = 0
  const reader = untilCut(endless(), cut.signal, () => over++).getReader()
  expect((await reader.read()).value).toEqual(new Uint8Array([1]))
  const waiting = reader.read().then(
    () => 'more',
    () => 'broken off',
  )
  cut.abort()
  expect([await waiting, over]).toEqual(['broken off', 1])
})

test('what broke it is not passed on, since it ends up in the server’s log', async () => {
  const body = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new Error('王小明的電話')) })
  let over = 0
  const said = await new Response(untilCut(body, new AbortController().signal, () => over++)).text().catch(String)
  expect([said, over]).toEqual(['Error: the answer broke off', 1])
})
