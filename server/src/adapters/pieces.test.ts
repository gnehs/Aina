import { expect, test } from 'bun:test'
import { inPieces } from './pieces'

const body = new Uint8Array(200_000).map((_, i) => i % 251)

test('all of it arrives, and its room is given back once, when it has', async () => {
  let done = 0
  const to = inPieces(body, () => done++, 1000)
  expect(done).toBe(0)
  expect(await new Response(to).bytes()).toEqual(body)
  expect(done).toBe(1)
})

test('the room is given back when nobody reads on, and when whoever asked leaves', async () => {
  let done = 0
  const quiet = inPieces(body, () => done++, 50).getReader()
  await quiet.read()
  await Bun.sleep(150)
  expect(done).toBe(1)
  expect(quiet.read()).rejects.toThrow()
  const left = inPieces(body, () => done++, 1000).getReader()
  await left.read()
  await left.cancel()
  expect(done).toBe(2)
})
