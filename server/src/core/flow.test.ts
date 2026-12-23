import { expect, test } from 'bun:test'
import { createAllowance, createRoom, turns } from './flow'

test('an allowance is what may come at once, and fills up again evenly', () => {
  let now = 0
  const may = createAllowance({ size: 100, perMs: 1000 }, () => now)
  expect([may(60), may(40), may(1)]).toEqual([true, true, false])
  now = 100
  expect([may(11), may(10), may(1)]).toEqual([false, true, false])
  now = 60_000
  expect([may(101), may(100), may(1)]).toEqual([false, true, false])
})

test('one owner gets its share of the room, all of them no more than there is, and it is given back once', () => {
  const room = createRoom({ all: 10, each: 6 })
  const first = room.take('a', 6)
  expect([room.take('a', 1), room.take('b', 5)]).toEqual([null, null])
  const second = room.take('b', 4)
  expect(second).not.toBeNull()
  first?.()
  first?.()
  expect([room.take('b', 3), typeof room.take('c', 6), room.take('d', 1)]).toEqual([null, 'function', null])
})

test('no more at once than there are turns, however others come in between, and in the order they came', async () => {
  const inTurn = turns(2)
  const began: number[] = []
  let busy = 0
  let most = 0
  const work = (n: number) =>
    inTurn(async () => {
      began.push(n)
      most = Math.max(most, ++busy)
      await Bun.sleep(1)
      busy--
      if (n === 3) throw new Error('its own')
    }).catch(() => undefined)
  const first = Array.from({ length: 6 }, (_, n) => work(n).then(() => work(n + 10)))
  await Promise.all(first)
  expect([most, began.slice(0, 6), began.length]).toEqual([2, [0, 1, 2, 3, 4, 5], 12])
})
