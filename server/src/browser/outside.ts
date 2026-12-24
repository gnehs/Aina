/**
 * What the page of an app an agent tries out asks of the sites its owner has open (docs/decisions/61). The page's
 * own browser context leads nowhere, so nothing it does reaches a site by itself. A blank page in another
 * context, which has no login and nothing of the app, asks instead: Chromium makes the request, so it takes the
 * proxy like everything else, and `credentials: 'omit'` keeps cookies and logins out of both directions.
 */
import { bodyOf } from './body'
import type { Json } from './cdp'
import type { Header } from './devtools-types'

export const outsidePolicy = {
  /** An answer is held whole before the page gets it. */
  bytes: 16 * 1024 * 1024,
  ms: 20_000,
} as const

/** Pictures, sound and film, and what the page's program asks. `fetch` counts as XHR; `Fetch` is a prefetch. */
const kinds: ReadonlySet<unknown> = new Set(['Image', 'Media', 'XHR'])
/** What would say who asks. The page has no origin and sends no `Referer`, for a person either. */
const kept = /^(cookie|authorization|proxy-.*|referer|host)$/i
/** What is about the connection, or would leave something behind. The body is not packed any more. */
const dropped = /^(set-cookie2?|clear-site-data|content-encoding|content-length|transfer-encoding)$/i

export type OutsideRequest = {
  readonly url: string
  /** As it stands in the app's headers: `https://` and the host. */
  readonly origin: string
  readonly method: string
  /** The method this is about: of a question before the request (CORS), the one that is to follow. */
  readonly means: string
  readonly headers: readonly Header[]
}
export type OutsideAnswer = { readonly status: number; readonly headers: readonly Header[]; readonly body: Buffer }

/** Of a `Fetch.requestPaused`, what may be asked of a site if the app is let to it. null: nothing of that kind. */
export function outsideRequest(p: Json): OutsideRequest | null {
  const { url: raw, method, headers: given = {} } = p.request as Json
  const url = URL.parse(String(raw))
  // Where a site sends a request on to is never followed: nor does the page's own header let a person's browser.
  if (!url || !kinds.has(p.resourceType) || p.redirectedRequestId !== undefined) return null
  if (url.protocol !== 'https:' || url.username || url.password) return null
  url.hash = ''
  const headers = Object.entries(given as Record<string, string>).filter(([name]) => !kept.test(name))
  const next = method === 'OPTIONS' && headers.find(([name]) => /^access-control-request-method$/i.test(name))?.[1]
  return { url: url.href, origin: url.origin, method: String(method), means: next || String(method), headers }
}

type Send = (method: string, params?: Json, timeoutMs?: number) => Promise<Json>

/** `send` is the blank page's, whose requests have to be paused as they start and once they are answered. */
export function createOutside(send: Send) {
  type Asked = { readonly request: OutsideRequest; readonly body: Buffer; settle(answer: OutsideAnswer | null): void }
  /** By the fragment of the address: it is said of a paused request, and no site hears of it. */
  const asked = new Map<string, Asked>()
  let last = 0

  async function answer(p: Json, status: number): Promise<OutsideAnswer | null> {
    const headers = ((p.responseHeaders ?? []) as readonly { name: string; value: string }[])
      .map(({ name, value }): Header => [name, value])
      .filter(([name]) => !dropped.test(name))
    const endless = headers.some(([name, value]) => /^content-type$/i.test(name) && /^text\/event-stream/i.test(value))
    if (endless || (status >= 300 && status < 400 && status !== 304)) return null
    const body = await bodyOf(send, p.requestId, outsidePolicy.bytes)
    return body && { status, headers: [...headers, ['content-length', String(body.length)]], body }
  }

  return {
    hear(method: string, p: Json) {
      if (method !== 'Fetch.requestPaused') return
      const { requestId, responseStatusCode: status } = p
      const refuse = () => void send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => undefined)
      const a = asked.get(String((p.request as Json).urlFragment))
      if (!a || p.redirectedRequestId !== undefined || p.responseErrorReason !== undefined) {
        a?.settle(null)
        return refuse()
      }
      if (typeof status === 'number') {
        return void answer(p, status)
          .catch(() => null)
          .then(a.settle)
          .finally(refuse)
      }
      const { method: as, headers } = a.request
      const said = {
        method: as,
        headers: headers.map(([name, value]) => ({ name, value })),
        ...(a.body.length ? { postData: a.body.toString('base64') } : {}),
      }
      void send('Fetch.continueRequest', { requestId, ...said }).catch(() => a.settle(null))
    },

    /** null: it was not answered, or not in a way that a page is given. */
    ask(request: OutsideRequest, body: Buffer): Promise<OutsideAnswer | null> {
      const id = `#${++last}`
      const { promise, resolve } = Promise.withResolvers<OutsideAnswer | null>()
      // With an origin it is one the page wants to read. What it says itself is put in once it is paused.
      const mode = request.headers.some(([name]) => /^origin$/i.test(name)) ? 'cors' : 'no-cors'
      const how = `{ mode: '${mode}', credentials: 'omit', signal: AbortSignal.timeout(${outsidePolicy.ms}) }`
      const expression = `void fetch(${JSON.stringify(request.url + id)}, ${how}).catch(() => 0)`
      const timer = setTimeout(() => resolve(null), outsidePolicy.ms)
      asked.set(id, { request, body, settle: resolve })
      send('Runtime.evaluate', { expression }).catch(() => resolve(null))
      return promise.finally(() => {
        clearTimeout(timer)
        asked.delete(id)
      })
    },
  }
}
export type Outside = ReturnType<typeof createOutside>
