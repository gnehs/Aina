/** The pipe Chromium talks through: what is too long to take in, and what comes after it. */
import { expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { type CdpEvent, type CdpTooLong, connectCdp } from './cdp'

function connected() {
  const [to, from] = [new PassThrough(), new PassThrough()]
  const events: CdpEvent[] = []
  const tooLong: CdpTooLong[] = []
  const cdp = connectCdp(
    to,
    from,
    (e) => events.push(e),
    (e) => tooLong.push(e),
  )
  const piece = Buffer.alloc(1e6, 'A')
  /** As the pipe gives it: in pieces, the end of one message together with the start of the next. */
  function long(before: string, after: string) {
    from.write(before)
    for (let i = 0; i < 40; i++) from.write(piece)
    from.write(after)
  }
  return { cdp, from, events, tooLong, long }
}

test('a request too long to take in is known by its id, and what follows is heard', async () => {
  const { long, from, events, tooLong } = connected()
  const said = JSON.stringify({ method: 'Page.loadEventFired', params: { timestamp: 1 }, sessionId: 'S2' })
  long(
    '{"method":"Fetch.requestPaused","params":{"requestId":"job-1.0","request":{"url":"http://a.test/","postData":"',
    // The page writes what is in the middle, also what looks like the end.
    `\\",\\"sessionId\\":\\"FAKE\\"}"}},"sessionId":"S1"}\0${said.slice(0, 20)}`,
  )
  from.write(`${said.slice(20)}\0`)
  await Bun.sleep(10)
  expect(tooLong).toEqual([{ method: 'Fetch.requestPaused', requestId: 'job-1.0', sessionId: 'S1' }])
  expect(events).toEqual([{ method: 'Page.loadEventFired', params: { timestamp: 1 }, sessionId: 'S2' }])
})

test('an answer too long to take in fails the call that asked for it, and no other', async () => {
  const { cdp, long, from } = connected()
  const [one, two] = [cdp.send('Network.getResponseBody').catch((e) => e.code), cdp.send('Browser.getVersion')]
  long('{"id":1,"result":{"body":"', '"},"sessionId":"S1"}\0')
  from.write('{"id":2,"result":{"product":"x"}}\0')
  expect(await one).toBe('too_large')
  expect(await two).toEqual({ product: 'x' })
})
