import { describe, expect, test } from 'bun:test'
import { judged, newPace, type Pace, pacing, pictureDropped, pictureShown, restarted } from './pace'

/** A screen over time: each window it shows `shown` pictures `lag` old and drops `dropped`. */
function screen() {
  let pace: Pace = newPace(0)
  let at = 0
  return (windows: number, lag: number, shown = 20, dropped = 0, waitingMs = 0): boolean => {
    for (let w = 0; w < windows; w++) {
      for (let i = 0; i < shown; i++) pace = pictureShown(pace, lag)
      for (let i = 0; i < dropped; i++) pace = pictureDropped(pace)
      at += pacing.windowMs
      pace = judged(pace, at, waitingMs)
    }
    return pace.light
  }
}
/** The page stands still. */
const still = [0, 0, 0] as const

test('pictures grow lighter only after being old twice in a row, and sharper only after a longer good while', () => {
  const run = screen()
  expect(run(1, 600)).toBe(false)
  expect(run(1, 50)).toBe(false)
  expect(run(1, 600)).toBe(false)
  expect(run(1, 600)).toBe(true)
  expect(run(pacing.goodToSharpen - 1, 50)).toBe(true)
  expect(run(1, 50)).toBe(false)
})

test('between old and young nothing changes either way', () => {
  const run = screen()
  expect(run(20, 180)).toBe(false)
  expect(run(2, 600)).toBe(true)
  expect(run(40, 180)).toBe(true)
})

test('a page that stands still says nothing: neither that the way is slow nor that it is good again', () => {
  const run = screen()
  expect(run(1, 600)).toBe(false)
  expect(run(300, ...still)).toBe(false)
  expect(run(1, 600)).toBe(true)
  expect(run(300, ...still)).toBe(true)
  expect(run(pacing.goodToSharpen, 50)).toBe(false)
})

test('one odd slow picture on a page that then stands still is not a slow way', () => {
  const run = screen()
  expect(run(1, 900, 1)).toBe(false)
  expect(run(300, ...still)).toBe(false)
})

test('a way too slow to finish a picture is seen', () => {
  expect(screen()(2, 0, 0, 0, pacing.windowMs + 1)).toBe(true)
})

test('full pictures that fail soon after they came back wait longer each time, also with a long rest in between', () => {
  const run = screen()
  run(2, 600)
  const waited: number[] = []
  for (let tries = 0; tries < 5; tries++) {
    let windows = 1
    while (run(1, 50)) windows++
    waited.push(windows)
    run(100, ...still)
    run(2, 600)
  }
  expect(waited).toEqual([5, 20, 80, 160, 160])
  // Once they have lasted, the next slow spell starts over.
  while (run(1, 50));
  run(pacing.provenAfter + 1, 50)
  run(2, 600)
  expect(run(pacing.goodToSharpen, 50)).toBe(false)
})

/**
 * Twenty minutes of somebody who reads for `read` seconds and scrolls for `scroll`, looked at twice a second
 * as the server does. `ms`: how long a full and a light picture are on their way; one at a time, and of those
 * the page draws meanwhile only the newest is kept. Answers when it switched, in seconds.
 */
function twentyMinutes(o: { read: number; scroll: number; full: number; light: number; everyMs?: number }): number[] {
  let pace = newPace(0)
  let sent: ReturnType<typeof send> | null = null
  let next: number | null = null
  let drew = Number.NEGATIVE_INFINITY
  const switched: number[] = []
  const send = (drawn: number, at: number) => ({ drawn, there: at + (pace.light ? o.light : o.full) })
  for (let at = 0; at < 20 * 60_000; at += 10) {
    if (sent && at >= sent.there) {
      pace = pictureShown(pace, at - sent.drawn)
      sent = null
      if (next !== null) sent = send(next, at)
      next = null
    }
    const scrolls = at % ((o.read + o.scroll) * 1000) >= o.read * 1000
    if (scrolls && at - drew >= Math.max(pace.light ? 100 : 50, o.everyMs ?? 0)) {
      drew = at
      if (!sent) sent = send(at, at)
      else {
        if (next !== null) pace = pictureDropped(pace)
        next = at
      }
    }
    if (at % 500) continue
    const was = pace.light
    pace = judged(pace, at, sent ? at - sent.drawn : 0)
    if (pace.light === was) continue
    pace = restarted(pace, at)
    switched.push(at / 1000)
  }
  return switched
}

test('three pictures a second that take a second each are too slow for the full ones', () => {
  const switched = twentyMinutes({ read: 0, scroll: 1, full: 1000, light: 430, everyMs: 333 })
  expect(switched).toHaveLength(1)
  expect(switched[0]).toBeLessThan(10)
})

describe('reading and scrolling in turns', () => {
  const rhythms = [
    { read: 40, scroll: 6 },
    { read: 10, scroll: 2 },
    { read: 4, scroll: 1 },
  ]
  test.each(rhythms)('$read s and $scroll s: a slow line gets light pictures and keeps them', (rhythm) => {
    expect(twentyMinutes({ ...rhythm, full: 425, light: 230 })).toHaveLength(1)
    expect(twentyMinutes({ ...rhythm, full: 80, light: 60 })).toEqual([])
  })

  /** By what a full and a light picture weighed when measured, and 40 ms to make and to show one. */
  const over = (mbit: number, delay: number) => (kilobytes: number) => 40 + delay + (kilobytes * 8) / mbit
  test.each([...rhythms, { read: 0, scroll: 1 }])(
    '$read s and $scroll s: no line makes it go back and forth',
    (rhythm) => {
      for (const delay of [0, 10, 40, 80]) {
        for (let mbit = 4; mbit <= 40; mbit++) {
          const way = over(mbit, delay)
          const switched = twentyMinutes({ ...rhythm, full: way(345), light: way(148) })
          expect({ mbit, delay, switches: Math.max(1, switched.length) }).toEqual({ mbit, delay, switches: 1 })
        }
      }
    },
  )

  // The worst there is: light pictures always arrive in time and full ones never do, so every try fails.
  test.each(rhythms)('$read s and $scroll s: tries that fail grow rare', (rhythm) => {
    const switched = twentyMinutes({ ...rhythm, full: 400, light: 90 })
    expect(switched.length).toBeLessThanOrEqual(7)
    expect(switched.filter((at) => at > 600).length).toBeLessThanOrEqual(2)
  })
})
