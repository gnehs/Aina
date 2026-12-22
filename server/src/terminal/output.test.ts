import { expect, test } from 'bun:test'
import { createOutput } from './output'

const letters = (n: number, from = 0) => Buffer.from(Array.from({ length: n }, (_, i) => 97 + ((from + i) % 26)))

test('keeps everything up to the limit, then the beginning and the end, and says where each piece starts', () => {
  const o = createOutput(100)
  let at = 0
  const write = (n: number) => {
    o.add(letters(n, at))
    at += n
  }
  write(30)
  write(60)
  expect(o.read(0, 1000).data.toString()).toBe(letters(50).toString())
  expect(o.read(50, 1000)).toEqual({ from: 50, data: letters(40, 50) })
  expect(o.read(10, 5)).toEqual({ from: 10, data: letters(5, 10) })
  for (let i = 0; i < 200; i++) write(7)
  expect(o.written).toBe(1490)
  expect(o.read(0, 1000)).toEqual({ from: 0, data: letters(50) })
  const tail = o.read(50, 1000)
  expect(tail.from).toBeGreaterThan(1400)
  expect(tail.from).toBeLessThanOrEqual(1440)
  expect(tail.data.toString()).toBe(letters(1490 - tail.from, tail.from).toString())
  expect(o.read(1490, 10)).toEqual({ from: 1490, data: Buffer.alloc(0) })
  expect(o.read(9999, 10).from).toBe(1490)
})

test('one write larger than the limit keeps both ends', () => {
  const o = createOutput(100)
  o.add(letters(1000))
  expect(o.read(0, 1000).data).toEqual(letters(50))
  const tail = o.read(50, 1000)
  expect(tail.data.toString()).toBe(letters(1000 - tail.from, tail.from).toString())
  expect(tail.data.length).toBeGreaterThanOrEqual(50)
})
