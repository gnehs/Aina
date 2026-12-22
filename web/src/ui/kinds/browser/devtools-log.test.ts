import { describe, expect, test } from 'bun:test'
import type {
  ConsoleEntry,
  DevtoolsAnswer,
  DevtoolsWant,
  RequestEntry,
} from '../../../../../server/src/browser/devtools-types'
import { DevtoolsLog, shownMessages, shownRequests, taken } from './devtools-log'

type Feed = Extract<DevtoolsAnswer, { kind: 'feed' }>

const said = (n: number, text: string, more: Partial<ConsoleEntry> = {}): ConsoleEntry => ({
  n,
  seq: n,
  page: 1,
  at: n,
  from: null,
  type: 'message',
  level: 'info',
  pieces: [{ text, kind: 'text', ref: null }],
  times: 1,
  depth: 0,
  source: null,
  stack: [],
  ...more,
})
const asked = (n: number, url: string, more: Partial<RequestEntry> = {}): RequestEntry => ({
  n,
  seq: n,
  page: 1,
  at: n,
  from: null,
  method: 'GET',
  url,
  type: 'Fetch',
  status: 200,
  mime: '',
  size: 1,
  cached: false,
  ms: 1,
  state: 'done',
  failure: null,
  ...more,
})
const feed = (more: Partial<Feed>): Feed => ({
  kind: 'feed',
  log: 'a',
  page: 1,
  seq: 1,
  more: false,
  flooded: false,
  oldest: { console: 0, requests: 0 },
  console: [],
  requests: [],
  ...more,
})
const start = new DevtoolsLog(async () => null).get()
const texts = (all: readonly ConsoleEntry[]) => all.map((e) => e.pieces.map((p) => p.text).join(''))
const everything = { keep: false, after: 0, text: '' }

describe('what the developer tools have', () => {
  test('a changed entry takes the place of the old one, and those that left the server leave here', () => {
    const first = taken(start, feed({ console: [said(1, '一'), said(2, '二'), said(4, '四', { at: 9 })] }))
    const next = taken(
      first,
      feed({
        console: [said(2, '二', { times: 5, seq: 7 }), said(5, '五', { at: 3 })],
        oldest: { console: 2, requests: 0 },
      }),
    )
    expect(texts(next.console)).toEqual(['二', '五', '四'])
    expect(next.console[0]?.times).toBe(5)
    // Nothing new: the list is the same one, so nothing is drawn again.
    expect(taken(next, feed({ oldest: { console: 2, requests: 0 } })).console).toBe(next.console)
  })

  test('another log starts over, because its numbers mean something else', () => {
    const first = taken(start, feed({ console: [said(1, '舊的')], requests: [asked(2, 'https://a.example/')] }))
    const next = taken(first, feed({ log: 'b', console: [said(9, '新的')] }))
    expect(texts(next.console)).toEqual(['新的'])
    expect(next.requests).toEqual([])
  })

  test('shows this page only, and what came after the page or the person cleared', () => {
    const all = taken(
      start,
      feed({
        page: 2,
        console: [
          said(1, '上一頁'),
          said(2, '之前', { page: 2 }),
          said(3, '', { page: 2, type: 'cleared' }),
          said(4, '之後', { page: 2 }),
          said(5, '壞了', { page: 2, level: 'error', source: 'https://a.example/App.js:3:1' }),
        ],
        requests: [asked(6, 'https://a.example/old'), asked(7, 'https://a.example/new?q=1', { page: 2 })],
      }),
    )
    expect(texts(shownMessages(all, everything, 'debug'))).toEqual(['', '之後', '壞了'])
    expect(texts(shownMessages(all, { ...everything, keep: true }, 'debug'))).toEqual([
      '上一頁',
      '之前',
      '',
      '之後',
      '壞了',
    ])
    expect(texts(shownMessages(all, { ...everything, after: 4 }, 'debug'))).toEqual(['壞了'])
    expect(texts(shownMessages(all, everything, 'warning'))).toEqual(['壞了'])
    expect(texts(shownMessages(all, { ...everything, text: ' app.JS ' }, 'debug'))).toEqual(['壞了'])
    expect(shownRequests(all, everything).map((r) => r.n)).toEqual([7])
    expect(shownRequests(all, { ...everything, keep: true, text: 'OLD' }).map((r) => r.n)).toEqual([6])
  })
})

describe('asking for what is new', () => {
  function served(answers: Feed[]) {
    const wants: DevtoolsWant[] = []
    const log = new DevtoolsLog(async (want) => {
      wants.push(want)
      return answers.shift() ?? null
    })
    return { log, wants }
  }

  test('goes on until there is no more, one question at a time, and draws once', async () => {
    const { log, wants } = served([
      feed({ seq: 5, more: true, console: [said(1, '一')] }),
      feed({ seq: 8, console: [said(2, '二')] }),
      feed({ seq: 9, console: [said(3, '三')] }),
    ])
    let drawn = 0
    const stop = log.subscribe(() => drawn++)
    void log.refresh()
    void log.refresh()
    await Bun.sleep(50)
    expect(wants).toEqual([
      { kind: 'feed', log: null, since: 0 },
      { kind: 'feed', log: 'a', since: 5 },
    ])
    expect([texts(log.get().console), drawn]).toEqual([['一', '二'], 1])
    // Told again meanwhile: asked once more, after a rest.
    await Bun.sleep(300)
    expect(texts(log.get().console)).toEqual(['一', '二', '三'])
    stop()
  })

  test('asks nothing while nobody looks, and keeps what it has when nobody answers', async () => {
    const { log, wants } = served([feed({ console: [said(1, '一')] })])
    await log.refresh()
    expect(wants).toEqual([])
    log.subscribe(() => undefined)
    void log.refresh()
    await Bun.sleep(300)
    void log.refresh()
    await Bun.sleep(20)
    expect(texts(log.get().console)).toEqual(['一'])
  })
})
