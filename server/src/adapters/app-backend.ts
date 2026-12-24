/**
 * `/app/{…}/api/…`: a request on its way to the program of an app's server, and the program's answer on its
 * way back (docs/decisions/28). The program is other people's code and it answers at Aina's address, so
 * both directions go by a list: what is not named does not pass.
 */
import type { BackendAnswer, Backends, HeaderList, Served } from '../actions/backends'
import type { AppPages, Tab } from '../auth/apps'
import { type AppPlace, pathOf } from '../core/app-places'
import { text } from '../core/text'
import { withinBodyLimit } from './body'

const t = text.apps.backend
const maxBody = 4 * 1024 * 1024
export const backendMethods: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Cookies, logins, the app's token, where the request came from and what a proxy added all stay behind. */
const asked = [
  'accept',
  'accept-language',
  'content-type',
  'range',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'if-range',
]
/** No length: Bun frames what it sends by itself. */
const answered: ReadonlySet<string> = new Set([
  'content-type',
  'content-range',
  'accept-ranges',
  'content-disposition',
  'cache-control',
  'etag',
  'last-modified',
  'retry-after',
])
const exposed = [...answered, 'location', 'x-aina-error'].join(', ')
/** A browser that would show the answer as a page or inside one. It saves it instead. */
const shownAsPage: ReadonlySet<string> = new Set(['document', 'iframe', 'frame', 'embed', 'object'])

export const requestHeaders = (from: Headers): HeaderList =>
  asked.flatMap((name) => {
    const value = from.get(name)
    return value === null ? [] : ([[name, value]] as const)
  })

/** A failure that is Aina's and not the program's, which `x-aina-error` tells apart: no program can set it. */
export function platformFailure(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-aina-error': code,
      'access-control-expose-headers': exposed,
      ...(code === 'busy' && { 'retry-after': '5' }),
    },
  })
}
const notThere = () => platformFailure('not_found', text.apps.http.notFound, 404)

/** Never for a cache that others share: the same address answers each person with their own. */
function privately(value: string | null): string {
  const kept = (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !/^(public|private|s-maxage|proxy-revalidate)\b/i.test(part))
  return ['private', ...(kept.length ? kept : ['no-store'])].join(', ')
}

/** Where a redirect leads, as an address under the app. null: outside it. `from`: the path the program was asked. */
function withinApp(location: string, base: string, from: string): string | null {
  const to = URL.parse(location, `http://app.invalid${from}`)
  if (!to || to.protocol !== 'http:' || to.host !== 'app.invalid' || to.username || to.password) return null
  return `${base}${to.pathname.slice(1)}${to.search}${to.hash}`
}

const drop = (body: ReadableStream<Uint8Array>) => void body.cancel().catch(() => undefined)

/** The program's answer, with nothing of it that could act on Aina's address. */
function passed(answer: BackendAnswer, request: Request, base: string, path: string): Response {
  const refuse = (code: string, message: string) => {
    drop(answer.body)
    return platformFailure(code, message, 502)
  }
  const { status } = answer
  if (!Number.isInteger(status) || status < 200 || status > 599) return refuse('bad_response', t.badAnswer)
  const headers = new Headers()
  let location: string | null = null
  let packed = false
  try {
    for (const [name, value] of answer.headers) {
      const n = name.toLowerCase()
      if (n === 'location') location = value
      // This header does not go out, and without it the page would read the packed bytes as they are.
      else if (n === 'content-encoding' && !/^\s*(identity)?\s*$/i.test(value)) packed = true
      else if (answered.has(n)) headers.append(n, value)
    }
  } catch {
    return refuse('bad_response', t.badAnswer)
  }
  if (packed) return refuse('bad_response', t.packedAnswer)
  const redirect = status >= 300 && status < 400 && status !== 304
  const to = location === null ? null : withinApp(location, base, path)
  if (redirect && !to) return refuse('bad_redirect', t.badRedirect)
  if (to) headers.set('location', to)
  if (!headers.has('content-type')) headers.set('content-type', 'application/octet-stream')
  headers.set('cache-control', privately(headers.get('cache-control')))
  headers.set('vary', 'authorization')
  headers.set('access-control-expose-headers', exposed)
  if (shownAsPage.has(request.headers.get('sec-fetch-dest') ?? '')) {
    const said = headers.get('content-disposition') ?? ''
    headers.set('content-disposition', /^\s*attachment\s*(;|$)/i.test(said) ? said : 'attachment')
  }
  const bodiless = request.method === 'HEAD' || status === 204 || status === 205 || status === 304
  if (bodiless) drop(answer.body)
  return new Response(bodiless ? null : answer.body, { status, headers })
}

/**
 * `/api/hooks/…`, which reaches the live version only from Aina's own webhooks: a page that could ask for it
 * could make up an event nobody signed. However it is written: a program may decode a path once more.
 */
function isHook(path: string): boolean {
  let read = path.split(/[?#]/, 1)[0] ?? ''
  for (let n = 0; n < 5 && read.includes('%'); n++) {
    // One byte at a time: what does not decode as a whole is still read by a program that decodes parts.
    read = read.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
  }
  const parts: string[] = []
  for (const part of read.split(/[/\\]+/)) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return /^api\/hooks(\/|$)/i.test(parts.join('/'))
}

const signature = /[?&]_aina=([\w-]+)\.(\d{1,15})\.([\w-]+)$/

export function createBackendRoute(deps: { backends: Backends; pages: AppPages }) {
  /** What each way of not getting an answer says. Only a preview says what the program said. */
  function notServed(no: Extract<Served, { ok: false }>, place: AppPlace): Response {
    switch (no.why) {
      case 'not_found':
        return notThere()
      case 'updated':
        return platformFailure('updated', t.updated, 409)
      case 'held':
        return platformFailure('not_allowed', text.apps.rules.held, 409)
      case 'busy':
        return platformFailure('busy', t.full, 503)
      case 'timeout':
        return platformFailure('timeout', t.timeout, 504)
      case 'unavailable':
        return platformFailure('unavailable', no.detail, 503)
      case 'build':
        return platformFailure('build', t.devBroken(no.detail), 500)
      default: {
        const status = no.why === 'crashed' ? 502 : 500
        if (place.at.kind !== 'live') return platformFailure(no.why, t.broken(no.detail || no.why), status)
        const id = crypto.randomUUID().slice(0, 8)
        console.error(`apps: the server of ${place.label} ${no.why} (${id})`, no.places.join(', '))
        return platformFailure(no.why, t.broke(id), status)
      }
    }
  }

  /**
   * `path`: under the app's own address, `api/…`. The page is known by its token, or for a GET by the
   * signature in the address (sdk/src/host.ts `apiUrl`); nothing else counts, and no cookie.
   */
  return async function serve(ask: {
    request: Request
    url: URL
    place: AppPlace
    path: string
    trial: Tab | null
  }): Promise<Response> {
    const { request, url, place, trial } = ask
    // Visitors of a link have no server side, and are answered like at an app that has none.
    if (place.at.kind === 'link' || !backendMethods.includes(request.method)) {
      return notThere()
    }
    const [, token] = request.headers.get('authorization')?.match(/^Bearer ([\w-]+)$/) ?? []
    let path = `/${ask.path}${url.search}`
    const signed = path.match(signature)
    path = signed ? path.slice(0, signed.index) : path
    const reading = request.method === 'GET' || request.method === 'HEAD'
    const [, page = '', until = '', mac = ''] = signed ?? []
    const caller = token
      ? deps.pages.serverCaller(token, place, trial)
      : signed && reading
        ? deps.pages.signedCaller({ page, until: Number(until), mac, path }, place, trial)
        : null
    // Without either, `api/` is no more there than anything else under an app that is not a file of it.
    if (!token && !signed) return notThere()
    if (!caller) return platformFailure('unauthenticated', text.errors.unauthenticated, 401)
    if (place.at.kind === 'live' && isHook(path)) return platformFailure('not_allowed', t.hooksOnly, 403)

    const taken = await withinBodyLimit(request, maxBody)
    if (taken instanceof Response) return platformFailure('too_large', t.tooLarge, 413)
    const body = reading || taken.body === null ? null : new Uint8Array(await taken.arrayBuffer())
    const served = await deps.backends.serve({
      caller,
      place,
      trial,
      request: { method: request.method, path, headers: requestHeaders(request.headers), body, signal: request.signal },
    })
    return served.ok ? passed(served.answer, request, pathOf(place), path) : notServed(served, place)
  }
}
