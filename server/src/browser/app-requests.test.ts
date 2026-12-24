/** What a page an agent made may have waiting, and what comes of it once the page is gone (docs/decisions/17). */
import { expect, test } from 'bun:test'
import { appRequestPolicy, createAppRequests } from './app-requests'
import type { Json } from './cdp'

const app = { base: 'http://localhost:3000/app/x/', ticket: 'k', readOnly: false }

function requests() {
  const told: { ask: number; path: string; bytes: number }[] = []
  const done: string[] = []
  const all = createAppRequests({ own: (ask, _, { path }, body) => told.push({ ask, path, bytes: body.length }) })
  const send = async (method: string, { requestId }: Json) => done.push(`${requestId} ${method}`)
  return {
    told,
    done,
    all,
    ask(by: { there: boolean }, id: string, body = '', url = `${app.base}${id}`) {
      const postDataEntries = body ? [{ bytes: body }] : []
      const request = { url, method: 'POST', headers: {}, hasPostData: body !== '', postDataEntries }
      all.paused(app, by, () => by.there, { requestId: id, request }, send)
    },
    answer: (id: number) => all.answer(id, { status: 200, headers: [] }, Buffer.alloc(0)),
  }
}
const soon = () => Bun.sleep(1)
const many = Array.from({ length: appRequestPolicy.atOnce }, (_, i) => `first${i}`)

test('what waits when its page goes is never asked, and the place it held is free', async () => {
  const r = requests()
  const [gone, stays] = [{ there: true }, { there: true }]
  for (const id of [...many, 'late1', 'late2']) r.ask(gone, id)
  r.ask(stays, 'mine')
  await soon()
  expect(r.told.map((t) => t.path)).toEqual(many.map((id) => `/app/x/${id}`))
  gone.there = false
  r.all.forget(gone)
  await soon()
  expect(r.told.at(-1)?.path).toBe('/app/x/mine')
  expect(r.told.some((t) => t.path.includes('late'))).toBe(false)
  r.answer(r.told.at(-1)?.ask ?? 0)
  await soon()
  expect(r.done).toContain('mine Fetch.fulfillRequest')
  expect(r.done.filter((d) => d.endsWith('failRequest'))).toHaveLength(many.length + 2)
  // As many as before may go at once.
  for (const id of many) r.ask(stays, `again-${id}`)
  await soon()
  expect(r.told.filter((t) => t.path.startsWith('/app/x/again'))).toHaveLength(many.length)
})

test('one whose turn comes when its tab shows another page is not asked either', async () => {
  const r = requests()
  const page = { there: true }
  for (const id of [...many, 'late']) r.ask(page, id)
  await soon()
  page.there = false
  r.answer(r.told[0]?.ask ?? 0)
  await soon()
  expect(r.told).toHaveLength(many.length)
  expect(r.done).toContain('late Fetch.failRequest')
})

test('only so many wait, and only so much', async () => {
  const r = requests()
  const page = { there: true }
  for (const id of many) r.ask(page, id)
  for (let i = 0; i <= appRequestPolicy.waiting; i++) r.ask(page, `next${i}`)
  await soon()
  expect(r.done).toEqual([`next${appRequestPolicy.waiting} Fetch.failRequest`])

  const large = requests()
  for (const id of many) large.ask(page, id)
  const body = Buffer.alloc(4e6).toString('base64')
  for (let i = 0; i < 10; i++) large.ask(page, `next${i}`, body)
  await soon()
  expect(large.done).toHaveLength(10 - Math.floor(appRequestPolicy.waitingBytes / 4e6))
})

test('no more of a body is taken than shows that it is over the limit', async () => {
  const r = requests()
  r.ask({ there: true }, 'huge', Buffer.alloc(20e6).toString('base64'))
  r.ask({ there: true }, 'small', Buffer.from('abcd').toString('base64'))
  await soon()
  expect(r.told.map((t) => t.bytes)).toEqual([appRequestPolicy.bodyBytes, 4])
})
