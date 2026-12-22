/**
 * A tab that shows a web page an agent made (docs/decisions/17). Nothing it asks for goes out: what it
 * asks of its own address is handed to aina, which answers as the agent it knows the ticket belongs to,
 * and everything else ends here. A tab without a ticket has no part in this, and the proxy refuses it the
 * same addresses.
 */
import type { Json } from './cdp'
import type { Header } from './devtools-types'

export type AppTicket = {
  readonly origin: string
  /** Means something to aina alone. */
  readonly ticket: string
  /** Aina lets the page write nothing, so no button in it needs the person's approval first. */
  readonly readOnly: boolean
}
export type AppRequest = { readonly method: string; readonly path: string; readonly headers: readonly Header[] }
export type AppAnswer = { readonly status: number; readonly headers: readonly Header[] }

/** Whether an address is one of the page's own: the only ones that are answered, shown and opened in its tab. */
export const isAppAddress = (app: Pick<AppTicket, 'origin'>, url: string) =>
  URL.canParse(url) && new URL(url).origin === app.origin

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
/** Never cookies: the page has none that Aina gave it, and what it set itself is not Aina's to read. */
const passedOn = new Set(['accept', 'content-type', 'origin', 'range', 'if-range'])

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

export function createAppRequests(tell: (ask: number, ticket: string, request: AppRequest, body: Buffer) => void) {
  const asked = new Map<number, { readonly by: Asker; settle(answer: Answered | null): void }>()
  const queue: Waiting[] = []
  let running = 0
  let queuedBytes = 0
  let last = 0

  /** false: too much waits already, or what asks went away before it was its turn. */
  function turn(by: Asker, bytes: number): Promise<boolean> {
    if (running < policy.atOnce) {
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

  const ask = (by: Asker, ticket: string, request: AppRequest, body: Buffer) =>
    new Promise<Answered | null>((resolve) => {
      const id = ++last
      const settle = (answer: Answered | null) => {
        clearTimeout(timer)
        asked.delete(id)
        resolve(answer)
      }
      const timer = setTimeout(() => settle(null), policy.waitMs)
      asked.set(id, { by, settle })
      tell(id, ticket, request, body)
    })

  async function answered(by: Asker, isThere: () => boolean, ticket: string, request: AppRequest, body: Buffer) {
    const head = request.path.length + request.headers.reduce((n, [name, value]) => n + name.length + value.length, 0)
    if (!(await turn(by, head + body.length))) return null
    try {
      return isThere() ? await ask(by, ticket, request, body) : null
    } finally {
      done()
    }
  }

  return {
    /**
     * `isThere`: whether the tab still shows the page that asks. Waits for nothing itself: what Chromium said
     * holds the whole body twice more, and must be let go before anything takes its time.
     */
    paused(app: AppTicket, by: Asker, isThere: () => boolean, p: Json, send: Send) {
      const requestId = String(p.requestId)
      const request = p.request as Json
      const url = String(request.url)
      // Made by the page itself, out of what it has already.
      if (/^(blob|data):/i.test(url)) return end(send, 'Fetch.continueRequest', { requestId })
      const pieces = (request.postDataEntries ?? []) as readonly { bytes?: string }[]
      if (!isAppAddress(app, url) || (request.hasPostData && !pieces.length)) return refuse(send, requestId)
      const headers = Object.entries((request.headers ?? {}) as Record<string, string>)
        .map(([name, value]): Header => [name.toLowerCase(), value])
        .filter(([name]) => passedOn.has(name))
      const { pathname, search } = new URL(url)
      const wanted = { method: String(request.method), path: pathname + search, headers }
      void answered(by, isThere, app.ticket, wanted, bodyOf(pieces)).then((answer) => {
        if (!answer) return refuse(send, requestId)
        end(send, 'Fetch.fulfillRequest', {
          requestId,
          responseCode: answer.head.status,
          responseHeaders: answer.head.headers.map(([name, value]) => ({ name, value })),
          body: answer.body.toString('base64'),
        })
      })
    },
    /** One whose body was too much to even take in: what aina says of any that is over its limit. */
    tooLong: (requestId: string, send: Send) => end(send, 'Fetch.fulfillRequest', { requestId, responseCode: 413 }),
    answer(id: number, head: AppAnswer | null, body: Buffer) {
      asked.get(id)?.settle(head && { head, body })
    },
    /** The page is gone from its tab: what it still waits for is not asked, and holds up nobody. */
    forget(by: Asker) {
      for (const w of queue.filter((q) => q.by === by)) {
        queue.splice(queue.indexOf(w), 1)
        queuedBytes -= w.bytes
        w.drop()
      }
      for (const a of [...asked.values()]) if (a.by === by) a.settle(null)
    },
  }
}
