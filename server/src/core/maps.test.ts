import { expect, test } from 'bun:test'
import { readMapArea } from './maps'

const bbox = [135.72, 34.95, 135.79, 35.02] as const

test('takes a box, and the most detail when none is said', () => {
  expect(readMapArea({ bbox })).toMatchObject({ area: { bbox, maxzoom: 15 } })
  expect(readMapArea({ bbox, maxzoom: 10 })).toEqual({ area: { bbox, maxzoom: 10 } })
})

test('says what to change about each mistake', () => {
  for (const [raw, problem] of [
    [{ bbox: [34.95, 135.72, 35.02, 135.79] }, '經度和緯度好像寫反了'],
    [{ bbox: [1, 2, 3] }, '四個數字'],
    [{ bbox: ['121', 24, 122, 25] }, '四個數字'],
    [{ bbox: [200, 1, 201, 2] }, '-180 到 180'],
    [{ bbox: [1, 2, 3, 2] }, '南（第二個數字）'],
    [{ bbox: [3, 1, 2, 2] }, '西（第一個數字）'],
    [{ bbox, maxzoom: 16 }, '0 到 15'],
    [{ bbox, maxzoom: 1.5 }, '0 到 15'],
    [{ bbox, zoom: 3 }, '拿掉 zoom'],
    [bbox, '寫成'],
  ] as const) {
    const read = readMapArea(raw)
    expect('problem' in read && read.problem).toContain(problem)
  }
})
