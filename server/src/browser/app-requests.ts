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

const policy = {
  /** Aina's own limit on a request to a page's address is this without the last byte, and it says so itself. */
  bodyBytes: 4 * 1024 * 1024 + 1,
  /** At once, for all such tabs of one browser. */
  atOnce: 8,
  waitMs: 45_000,
}
/** Never cookies: the page has none that Aina gave it, and what it set itself is not Aina's to read. */
const passedOn = new Set(['accept', 'content-type', 'origin', 'range', 'if-range'])

type Send = (method: string, params: Json) => Promise<unknown>

export function createAppRequests(tell: (ask: number, ticket: string, request: AppRequest, body: Buffer) => void) {
  const waiting = new Map<number, (answer: { head: AppAnswer; body: Buffer } | null) => void>()
  const queue: (() => void)[] = []
  let running = 0
  let last = 0

  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (running >= policy.atOnce) await new Promise<void>((go) => queue.push(go))
    running++
    try {
      return await work()
    } finally {
      running--
      queue.shift()?.()
    }
  }

  const ask = (ticket: string, request: AppRequest, body: Buffer) =>
    new Promise<{ head: AppAnswer; body: Buffer } | null>((resolve) => {
      const id = ++last
      const settle = (answer: { head: AppAnswer; body: Buffer } | null) => {
        clearTimeout(timer)
        waiting.delete(id)
        resolve(answer)
      }
      const timer = setTimeout(() => settle(null), policy.waitMs)
      waiting.set(id, settle)
      tell(id, ticket, request, body)
    })

  return {
    async paused(app: AppTicket, p: Json, send: Send): Promise<void> {
      const requestId = String(p.requestId)
      const refuse = () => send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      const request = p.request as Json
      const url = new URL(String(request.url))
      try {
        // Made by the page itself, out of what it has already.
        if (url.protocol === 'blob:' || url.protocol === 'data:') {
          await send('Fetch.continueRequest', { requestId })
          return
        }
        if (url.origin !== app.origin) return void (await refuse())
        const pieces = (request.postDataEntries ?? []) as readonly { bytes?: string }[]
        if (request.hasPostData && !pieces.length) return void (await refuse())
        const body = Buffer.concat(pieces.map((e) => Buffer.from(e.bytes ?? '', 'base64')))
        const headers = Object.entries((request.headers ?? {}) as Record<string, string>)
          .map(([name, value]): Header => [name.toLowerCase(), value])
          .filter(([name]) => passedOn.has(name))
        const path = url.pathname + url.search
        const wanted = { method: String(request.method), path, headers }
        const answer = await inTurn(() => ask(app.ticket, wanted, body.subarray(0, policy.bodyBytes)))
        if (!answer) return void (await refuse())
        await send('Fetch.fulfillRequest', {
          requestId,
          responseCode: answer.head.status,
          responseHeaders: answer.head.headers.map(([name, value]) => ({ name, value })),
          body: answer.body.toString('base64'),
        })
      } catch {
        // The page has moved on, or the browser is gone: nobody waits for this any more.
      }
    },
    answer(id: number, head: AppAnswer | null, body: Buffer) {
      waiting.get(id)?.(head && { head, body })
    },
  }
}
