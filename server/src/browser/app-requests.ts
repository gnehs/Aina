/**
 * A tab that shows a web page an agent made (docs/decisions/17). Nothing it asks for goes out by itself: what
 * it asks of its own address is handed to aina, which answers as the agent it knows the ticket belongs to. Of
 * the rest, aina is asked about each one whether the app may reach that site right now, and outside.ts then
 * asks in its place (docs/decisions/61). Everything else ends here. A tab without a ticket has no part in this,
 * and the proxy refuses it the same addresses.
 */
import { type AppBase, appRequestHeaders, isAppAddress } from '../core/app-tab'
import type { Json } from './cdp'
import type { Header } from './devtools-types'
import { type OutsideAnswer, type OutsideRequest, outsideRequest } from './outside'

export type AppTicket = {
  readonly base: AppBase
  /** Means something to aina alone. */
  readonly ticket: string
  /** Aina lets the page write nothing, so no button in it needs the person's approval first. */
  readonly readOnly: boolean
}
export type AppRequest = { readonly method: string; readonly path: string; readonly headers: readonly Header[] }
/** Where the page wants to, for aina to say whether it may. */
export type SiteWish = Pick<OutsideRequest, 'origin' | 'means'>
export type AppAnswer = { readonly status: number; readonly headers: readonly Header[] }

export const appRequestPolicy = {
  /** Aina's own limit on a request to a page's address is this without the last byte, and it says so itself. */
  bodyBytes: 4 * 1024 * 1024 + 1,
  /** These are for all such tabs of one browser. */
  atOnce: 8,
  waiting: 500,
  waitingBytes: 24 * 1024 * 1024,
  waitMs: 45_000,
} as const
const policy = appRequestPolicy

type Send = (method: string, params: Json) => Promise<unknown>
type Answered = { readonly head: AppAnswer; readonly body: Buffer }
/** What asks, by identity: the page a tab has right now. What it asked is worth nothing once it has gone. */
type Asker = object
type Waiting = {
  readonly by: Asker
  readonly bytes: number
  readonly start: () => void
  readonly drop: () => void
}

/** Never a letter more than aina needs to see that it is too much. */
function bodyOf(entries: readonly { readonly bytes?: string }[]): Buffer {
  const pieces: Buffer[] = []
  let left: number = policy.bodyBytes
  for (const { bytes = '' } of entries) {
    if (left <= 0) break
    const piece = Buffer.from(bytes.slice(0, Math.ceil(left / 3) * 4), 'base64').subarray(0, left)
    pieces.push(piece)
    left -= piece.length
  }
  return Buffer.concat(pieces)
}

/** Fails when the page has moved on, or the browser is gone: nobody waits for this any more. */
const end = (send: Send, method: string, params: Json) => void send(method, params).catch(() => undefined)
const refuse = (send: Send, requestId: string) =>
  end(send, 'Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })

/** Lets so many go at once. The others wait, in order. */
function createLine(atOnce: number) {
  const queue: Waiting[] = []
  let running = 0
  let queuedBytes = 0

  /** false: too much waits already, or what asks went away before it was its turn. */
  function turn(by: Asker, bytes: number): Promise<boolean> {
    if (running < atOnce) {
      running++
      return Promise.resolve(true)
    }
    if (queue.length >= policy.waiting || queuedBytes + bytes > policy.waitingBytes) return Promise.resolve(false)
    queuedBytes += bytes
    return new Promise((resolve) => {
      queue.push({ by, bytes, start: () => resolve(true), drop: () => resolve(false) })
    })
  }
  /** The place passes from one to the next, so nothing that comes meanwhile can take it. */
  function done() {
    const next = queue.shift()
    if (!next) {
      running--
      return
    }
    queuedBytes -= next.bytes
    next.start()
  }
  return {
    async through<T>(by: Asker, bytes: number, work: () => Promise<T | null>): Promise<T | null> {
      if (!(await turn(by, bytes))) return null
      try {
        return await work()
      } finally {
        done()
      }
    },
    forget(by: Asker) {
      for (const w of queue.filter((q) => q.by === by)) {
        queue.splice(queue.indexOf(w), 1)
        queuedBytes -= w.bytes
        w.drop()
      }
    },
  }
}

const sizeOf = (address: string, headers: readonly Header[], body: Buffer) =>
  address.length + headers.reduce((n, [name, value]) => n + name.length + value.length, 0) + body.length

/** Where questions to aina go. Without `site` no page here is let to any site. */
type Tell = {
  readonly own: (ask: number, ticket: string, request: AppRequest, body: Buffer) => void
  readonly site?: (ask: number, ticket: string, wish: SiteWish) => void
}
/** Asks a site in the page's place. */
type AskOutside = (request: OutsideRequest, body: Buffer) => Promise<OutsideAnswer | null>

/** Questions to aina that wait for an answer. null: there is none, or it came too late. */
function createAsks<T>() {
  const asked = new Map<number, { readonly by: Asker; settle(answer: T | null): void }>()
  let last = 0
  return {
    ask: (by: Asker, say: (id: number) => void) =>
      new Promise<T | null>((resolve) => {
        const id = ++last
        const settle = (answer: T | null) => {
          clearTimeout(timer)
          asked.delete(id)
          resolve(answer)
        }
        const timer = setTimeout(() => settle(null), policy.waitMs)
        asked.set(id, { by, settle })
        say(id)
      }),
    answer: (id: number, answer: T | null) => asked.get(id)?.settle(answer),
    forget(by: Asker) {
      for (const a of [...asked.values()]) if (a.by === by) a.settle(null)
    },
  }
}

export function createAppRequests(tell: Tell) {
  const own = { line: createLine(policy.atOnce), asks: createAsks<Answered>() }
  // Sites are slower than aina, and hold up nothing that is asked of it.
  const outside = { line: createLine(policy.atOnce), asks: createAsks<boolean>() }

  return {
    /**
     * `isThere`: whether the tab still shows the page that asks. Waits for nothing itself: what Chromium said
     * holds the whole body twice more, and must be let go before anything takes its time.
     */
    paused(app: AppTicket, by: Asker, isThere: () => boolean, p: Json, send: Send, askOutside?: AskOutside) {
      const requestId = String(p.requestId)
      const request = p.request as Json
      const url = String(request.url)
      // Made by the page itself, out of what it has already.
      if (/^(blob|data):/i.test(url)) return end(send, 'Fetch.continueRequest', { requestId })
      const pieces = (request.postDataEntries ?? []) as readonly { bytes?: string }[]
      if (request.hasPostData && !pieces.length) return refuse(send, requestId)
      const give = (answer: Answered | null) => {
        if (!answer) return refuse(send, requestId)
        end(send, 'Fetch.fulfillRequest', {
          requestId,
          responseCode: answer.head.status,
          responseHeaders: answer.head.headers.map(([name, value]) => ({ name, value })),
          body: answer.body.toString('base64'),
        })
      }
      if (!isAppAddress(app.base, url)) {
        const out = outsideRequest(p)
        const { site } = tell
        // A piece Chromium does not tell of may still be written, by a person who has the tab by then.
        if (!out || !site || !askOutside || pieces.some((x) => x.bytes === undefined)) return refuse(send, requestId)
        const body = bodyOf(pieces)
        if (body.length === policy.bodyBytes) return refuse(send, requestId)
        const wish = { origin: out.origin, means: out.means }
        return void outside.line
          .through(by, sizeOf(out.url, out.headers, body), async () => {
            const may = isThere() && (await outside.asks.ask(by, (id) => site(id, app.ticket, wish)))
            const answer = may && isThere() ? await askOutside(out, body) : null
            return answer && isThere() ? { head: answer, body: answer.body } : null
          })
          .catch(() => null)
          .then(give)
      }
      const headers = Object.entries((request.headers ?? {}) as Record<string, string>)
        .map(([name, value]): Header => [name.toLowerCase(), value])
        .filter(([name]) => appRequestHeaders.has(name))
      const { pathname, search } = new URL(url)
      const wanted = { method: String(request.method), path: pathname + search, headers }
      const body = bodyOf(pieces)
      void own.line
        .through(by, sizeOf(wanted.path, headers, body), async () =>
          isThere() ? await own.asks.ask(by, (id) => tell.own(id, app.ticket, wanted, body)) : null,
        )
        .then(give)
    },
    /** One whose body was too much to even take in: what aina says of any that is over its limit. */
    tooLong: (requestId: string, send: Send) =>
      end(send, 'Fetch.fulfillRequest', {
        requestId,
        responseCode: 413,
        // The page has no origin, so it hears of no answer that does not say so.
        responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }],
      }),
    answer: (id: number, head: AppAnswer | null, body: Buffer) => own.asks.answer(id, head && { head, body }),
    /** Whether the page may reach the site it asked for, this once. */
    answerSite: (id: number, may: boolean) => outside.asks.answer(id, may),
    /** The page is gone from its tab: what it still waits for is not asked, and holds up nobody. */
    forget(by: Asker) {
      for (const { line, asks } of [own, outside]) {
        line.forget(by)
        asks.forget(by)
      }
    },
  }
}
