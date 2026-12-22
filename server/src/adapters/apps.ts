import { type ActionDef, mutates } from '../actions/define'
import type { Files } from '../actions/files'
import type { Invoke } from '../actions/invoke'
import type { Apps } from '../apps/service'
import type { AppAuth } from '../auth/apps'
import type { Session } from '../core/actor'
import { isAppAddress } from '../core/app-tab'
import type { AppPlace } from '../core/apps'
import { notFound, type Outcome } from '../core/errors'
import type { BuildId } from '../core/ids'
import { BuildIdSchema, FileIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { withinBodyLimit } from './body'
import { fileNotFound, fileResponse } from './files'
import { appEnterPage, appPage, appPageStyle, appProblemPage, pageStyle } from './pages'
import { renderOutcome, statusOf } from './render'

const t = text.apps
const KB = 1024
const bodyLimits = { api: 4 * KB * KB, error: 16 * KB } as const

/** What an app keeps for itself under its own address; everything else there is the app's. */
const own = '/_aina/'
const errorBody = z.object({
  message: z.string().max(1000),
  stack: z.string().max(8000),
  path: z.string().max(500),
})

/**
 * On everything an app's address answers. An app is a program nobody at Aina has read, run by people who
 * are logged in, so it may load and reach its own address and nothing else, be in no frame and hold
 * none, and keep no worker that would outlive a rollback.
 *
 * CSP has no say over WebRTC or over where the page itself goes. Connection-Allowlist has, in browsers
 * that know it (docs/decisions/13), and it stops every redirect with them: see `enter`.
 */
const appHeaders: Readonly<Record<string, string>> = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "worker-src 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    'sandbox allow-scripts allow-same-origin allow-forms allow-modals allow-downloads',
  ].join('; '),
  'connection-allowlist': '(response-origin)',
  'permissions-policy':
    'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-dns-prefetch-control': 'off',
  'x-robots-tag': 'noindex',
}

const types: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
}

const json = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
const failure = (code: string, message: string, status: number) =>
  json(JSON.stringify({ ok: false, error: { code, message } }), status)
const html = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })

/** A path on the same address, or its front page. */
export const localTarget = (to: string | null): string =>
  to !== null && /^\/(?![/\\])[^\\\s]*$/.test(to) && !to.startsWith(own) ? to : '/'

const cookieOf = (request: Request, name: string): string | null => {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

/** Answers for every app's address. It never sees Aina's cookies and none of Aina's own routes are here. */
type Visit = NonNullable<ReturnType<AppAuth['open']>> & { app: NonNullable<ReturnType<Apps['web']['at']>> }

export function createAppSite(deps: {
  apps: Apps
  auth: AppAuth
  invoke: Invoke
  registry: Registry
  files: Files['web']
  /** Where Aina itself is opened. */
  siteUrl: string
}) {
  const { apps, auth } = deps
  const problem = (title: string, body: string, retry: boolean, status: number) =>
    html(appProblemPage({ title, body, retry: retry ? '/' : null, home: deps.siteUrl }), status)
  const ownStyle = () =>
    new Response(pageStyle, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' } })
  /** The answers that only send someone to Aina. */
  const passages = new WeakSet<Response>()

  async function answer(request: Request, place: AppPlace, origin: string): Promise<Response> {
    const url = new URL(request.url)
    const https = origin.startsWith('https:')
    const names = https
      ? { session: '__Host-aina_app', state: '__Host-aina_app_state' }
      : { session: 'aina_app', state: 'aina_app_state' }
    const setCookie = (name: string, value: string, maxAge: number) =>
      `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`
    /**
     * Off to Aina, which knows who this is, and back to /_aina/enter. By a page and not a redirect: an app
     * whose login ended loads its address again, and its allowlist would stop the redirect. This page has
     * nothing of the app in it, so it is the one that goes without an allowlist.
     */
    const enter = (to: string, build: string | null) => {
      const { secret, hash } = auth.state()
      const query = new URLSearchParams({ app: place.label, state: hash, to })
      if (place.preview) query.set('preview', build ?? '')
      const res = html(appEnterPage(`${deps.siteUrl}/auth/app?${query}`), 200)
      res.headers.append('set-cookie', setCookie(names.state, secret, 600))
      passages.add(res)
      return res
    }

    const get = request.method === 'GET' || request.method === 'HEAD'
    if (get && url.pathname === appPageStyle) return ownStyle()
    if (get && url.pathname === `${own}open`) return enter('/', url.searchParams.get('build'))
    if (get && url.pathname === `${own}enter`) {
      const state = cookieOf(request, names.state)
      const code = url.searchParams.get('code')
      const session = state && code ? auth.redeem(place, code, state) : null
      if (!session) return problem(t.page.failedTitle, t.page.failedBody, true, 403)
      const res = new Response(null, {
        status: 303,
        headers: { location: localTarget(url.searchParams.get('to')), 'cache-control': 'no-store' },
      })
      res.headers.append('set-cookie', setCookie(names.session, session.secret, session.maxAge))
      res.headers.append('set-cookie', setCookie(names.state, '', 0))
      return res
    }

    const cookie = cookieOf(request, names.session)
    const visit = cookie ? auth.open(place, cookie, apps.web.at) : null
    if (!visit) {
      const page = get && !url.pathname.startsWith(own) && (request.headers.get('accept') ?? '').includes('text/html')
      return page
        ? enter(localTarget(`${url.pathname}${url.search}`), null)
        : failure('unauthenticated', text.errors.unauthenticated, 401)
    }
    return serve(request, origin, place, visit)
  }

  async function act(
    def: ActionDef | null,
    session: Session,
    input: Readonly<Record<string, unknown>> | null,
    trial: { readonly mayWrite: boolean; readonly app: string; readonly place: AppPlace } | null,
  ): Promise<Outcome<unknown>> {
    if (!def) return { ok: false, error: { ...notFound, message: t.http.notFound } }
    if (!trial || !mutates(def)) return deps.invoke(def, session, input)
    // A preview is refused further on, in the words everybody gets.
    if (!trial.mayWrite && !trial.place.preview) {
      return { ok: false, error: { code: 'not_allowed', message: t.rules.held } }
    }
    return deps.invoke(def, session, input && { ...input, reason: t.trying(trial.app) })
  }

  /** What the app's address answers once it is known who asks. The same for a person and for an agent. */
  async function serve(
    request: Request,
    origin: string,
    place: AppPlace,
    visit: Visit,
    trial: { readonly mayWrite: boolean } | null = null,
  ): Promise<Response> {
    const { session, app } = visit
    const url = new URL(request.url)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      if (request.method !== 'POST') return failure('not_found', t.http.notFound, 404)
      if (request.headers.get('origin') !== origin) return failure('bad_origin', t.http.badOrigin, 403)
      const isError = url.pathname === `${own}error`
      const taken = await withinBodyLimit(request, isError ? bodyLimits.error : bodyLimits.api)
      if (taken instanceof Response) return taken
      let body: unknown = null
      try {
        body = await taken.json()
      } catch {
        // Not JSON: the action says what it wants instead.
      }
      if (isError) {
        const e = errorBody.safeParse(body)
        // An agent reads the console instead: the list is of what went wrong for people.
        if (e.success && !trial) apps.web.report(session, app, e.data)
        return json(JSON.stringify({ ok: true, value: null }))
      }
      const name = url.pathname.startsWith(`${own}api/`) ? url.pathname.slice(`${own}api/`.length) : ''
      const def = deps.registry.byName(name)
      const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body : null
      const input = fields && { ...fields, projectId: app.projectId }
      const outcome = await act(def?.app ? def : null, session, input, trial && { ...trial, app: app.title, place })
      return json(renderOutcome(outcome), statusOf(outcome))
    }

    if (url.pathname === `${own}me`) {
      return json(JSON.stringify({ ok: true, value: apps.web.me(session, app, place.preview) }))
    }
    if (url.pathname.startsWith(`${own}files/`)) {
      const [, id = '', version = ''] = url.pathname.slice(own.length).split('/')
      const file = FileIdSchema.safeParse(id)
      const found =
        file.success && app.scope.files && /^\d{1,9}$/.test(version)
          ? deps.files.serve(session, app.projectId, file.data, Number(version))
          : null
      if (!found) return fileNotFound()
      return fileResponse(request, found, { inline: !url.searchParams.has('download'), link: false })
    }
    if (url.pathname.startsWith(own)) return failure('not_found', t.http.notFound, 404)

    const path = url.pathname.slice(1)
    const file = apps.web.file(session, app, path)
    if (file) {
      return new Response(Bun.file(file), {
        headers: {
          'content-type': types[path.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream',
          // The name has the content's hash in it.
          'cache-control': 'private, max-age=31536000, immutable',
        },
      })
    }
    if (/\.[a-z0-9]+$/i.test(path)) return failure('not_found', t.http.notFound, 404)
    return html(appPage(app.title, apps.web.files(session, app)), 200)
  }

  const dressed = (res: Response): Response => {
    for (const [name, value] of Object.entries(appHeaders)) if (!res.headers.has(name)) res.headers.set(name, value)
    return res
  }

  return {
    placeOf: (request: Request): AppPlace | null =>
      apps.sites?.placeOf(request.headers.get('host') ?? new URL(request.url).host) ?? null,

    async handle(request: Request, place: AppPlace): Promise<Response> {
      const res = dressed(await answer(request, place, apps.sites?.origin(place) ?? ''))
      if (passages.has(res)) res.headers.delete('connection-allowlist')
      return res
    },

    /**
     * The same address for an agent that tries the app in its browser (docs/decisions/17): nobody logs in,
     * because aina itself says which agent the tab belongs to, and no cookie is given or read. `session`
     * null, or an app it may not open: the page that says there is nothing here.
     */
    async tryOut(
      session: Session | null,
      at: { readonly place: AppPlace; readonly buildId: BuildId | null; readonly mayWrite: boolean },
      asked: {
        readonly method: string
        readonly path: string
        readonly headers: readonly (readonly [string, string])[]
      },
      body: Buffer,
    ): Promise<{ response: Response; build: { id: BuildId; number: number } | null }> {
      const origin = apps.sites?.origin(at.place) ?? ''
      const { method } = asked
      const url = URL.parse(`${origin}${asked.path}`)
      if (method === 'GET' && url?.pathname === appPageStyle) return { response: dressed(ownStyle()), build: null }
      const visit = session && auth.asAgent(session, at.place.label, at.buildId, apps.web.at)
      if (!visit || !asked.path.startsWith('/') || !url || !isAppAddress(`${origin}/`, url.href)) {
        const page = method === 'GET' && !url?.pathname.startsWith(own)
        const response = page
          ? problem(t.page.notFoundTitle, t.page.notFoundBody, false, 404)
          : failure('not_found', t.http.notFound, 404)
        return { response: dressed(response), build: null }
      }
      const request = new Request(url.href, {
        method,
        headers: asked.headers.map(([name, value]): [string, string] => [name, value]),
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: new Uint8Array(body) }),
      })
      return {
        response: dressed(await serve(request, origin, at.place, visit, { mayWrite: at.mayWrite })),
        build: visit.app.build,
      }
    },

    /**
     * Aina's side of opening an app: who this is and whether they may, then back with a code. `login`
     * is the person's own Aina session, or null when they have to log in first.
     */
    admit(login: Parameters<AppAuth['issueCode']>[0] | null, query: URLSearchParams): string | 'login' | null {
      const label = query.get('app') ?? ''
      const state = query.get('state') ?? ''
      if (!apps.sites || !/^[a-z0-9-]{1,63}$/.test(label) || !/^[0-9a-f]{64}$/.test(state)) return null
      if (!login) return 'login'
      const asked = query.get('preview')
      const build =
        asked === null ? null : asked === '' ? apps.web.newest(login, label) : BuildIdSchema.safeParse(asked).data
      if (build === undefined || (asked !== null && build === null)) return null
      if (!apps.web.at(login, label, build)) return null
      const code = auth.issueCode(login, label, build, state)
      if (!code) return null
      const back = new URLSearchParams({ code, to: localTarget(query.get('to')) })
      return `${apps.sites.origin({ label, preview: build !== null })}${own}enter?${back}`
    },
  }
}
export type AppSite = ReturnType<typeof createAppSite>
