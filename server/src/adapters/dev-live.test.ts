import { expect, test } from 'bun:test'
import { devLimits } from '../core/dev-limits'
import { openDevLive } from './live'

test('a browser that does not take its updates is hung up on, and gets no pile of old ones', async () => {
  const sent: string[] = []
  const closed: number[] = []
  let unread = 0
  let say: (data: string) => void = () => undefined
  let left = 0
  const live = await openDevLive(
    async ({ said }) => {
      say = said
      said('early')
      return { send: () => undefined, close: () => left++ }
    },
    () => true,
  )
  live?.open({
    send: (data) => sent.push(String(data)),
    close(code) {
      closed.push(code ?? 0)
      live.close()
    },
    getBufferedAmount: () => unread,
  })
  say('one')
  unread = devLimits.behindBytes + 1
  for (const data of ['two', 'three']) say(data)
  expect([sent, closed, left]).toEqual([['early', 'one'], [1001], 1])
})
