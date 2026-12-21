import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { Invoke } from '../actions/invoke'
import type { Client, Profile } from '../auth/logins'
import type { Session } from '../core/actor'
import { notFound } from '../core/errors'
import { DisplayNameSchema, explainIssues, TimeZoneSchema, UsernameSchema, z } from '../core/schema'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { handleMcpRequest } from './mcp'
import { linkInvalidPage, setupPage } from './pages'
import { renderOutcome, statusOf } from './render'

export type StaticHandler = MiddlewareHandler

/** Bearer token → Session, or null. Cookies are handled here through `WebAuth`. */
export type Authenticate = (request: Request, surface: 'web' | 'mcp') => Session | null

/** The login operations the web needs. Built in app.ts from auth/logins.ts; every one is synchronous. */
export type WebAuth = {
  session(secret: string): Session | null
  redeemLoginLink(token: string, client: Client): string | null
  setupLinkUsable(token: string): boolean
  completeSetup(token: string, profile: Profile, client: Client): string | null
  /** Seconds a login cookie may live in the browser; the server enforces the real limits. */
  readonly cookieMaxAge: number
}

export type HttpConfig = {
  /** Origins allowed to send cookie-authenticated writes (AINA_ORIGIN). null: only the request's own Host. */
  readonly origins: readonly string[] | null
}

const loginCookie = 'aina_login'

/** Bun.serve passes the server as env; app.request() in tests passes nothing. */
type Env = { Bindings: { requestIP?(request: Request): { address: string } | null } }

const setupForm = z.object({ username: UsernameSchema, displayName: DisplayNameSchema, timezone: TimeZoneSchema })

/**
 * One generic route for every action, the MCP endpoint, and the thin login endpoints that run before
 * there is a Session. This file knows wire formats only: no business rules, no database.
 */
export function createHttpApp(deps: {
  registry: Registry
  invoke: Invoke
  authenticate: Authenticate
  auth: WebAuth
  config: HttpConfig
  /** The built web app, served after the API routes; the last handler is the SPA fallback. */
  staticFiles: readonly StaticHandler[]
}) {
  const app = new Hono<Env>()
  const json = (body: string, status: number) =>
    new Response(body, { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
  const failure = (code: string, message: string, status: number) =>
    json(JSON.stringify({ ok: false, error: { code, message } }), status)
  const html = (body: string, status: number) =>
    new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
  const linkInvalid = () => html(linkInvalidPage, 404)

  const clientOf = (c: Context<Env>): Client => ({
    userAgent: c.req.header('user-agent') ?? null,
    ip: c.env?.requestIP?.(c.req.raw)?.address ?? null,
  })

  /** Secure whenever the browser reached us over HTTPS, directly or through a proxy that says so. */
  const isHttps = (request: Request) =>
    new URL(request.url).protocol === 'https:' ||
    request.headers.get('x-forwarded-proto') === 'https' ||
    (deps.config.origins?.[0]?.startsWith('https://') ?? false)

  /** App subdomains share the site, so SameSite does not stop them: cookie writes must name an allowed Origin. */
  const originAllowed = (request: Request) => {
    const origin = request.headers.get('origin')
    if (!origin) return false
    if (deps.config.origins) return deps.config.origins.includes(origin)
    try {
      return new URL(origin).host === (request.headers.get('host') ?? new URL(request.url).host)
    } catch {
      return false
    }
  }

  type Who = { session: Session } | { error: Response }
  const identify = (c: Context<Env>, surface: 'web' | 'mcp'): Who => {
    const request = c.req.raw
    if (request.headers.has('authorization')) {
      const session = deps.authenticate(request, surface)
      return session ? { session } : { error: failure('unauthenticated', text.errors.unauthenticated, 401) }
    }
    const secret = surface === 'web' ? getCookie(c, loginCookie) : undefined
    const session = secret ? deps.auth.session(secret) : null
    if (!session) {
      const res = failure('unauthenticated', text.errors.unauthenticated, 401)
      if (secret) res.headers.append('set-cookie', `${loginCookie}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`)
      return { error: res }
    }
    if (request.method !== 'GET' && request.method !== 'HEAD' && !originAllowed(request)) {
      return { error: failure('bad_origin', text.errors.badOrigin, 403) }
    }
    return { session }
  }

  app.post('/api/actions/:name', async (c) => {
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const def = deps.registry.byName(c.req.param('name'))
    let body: unknown = {}
    try {
      body = await c.req.json()
    } catch {
      body = null
    }
    const outcome = def ? await deps.invoke(def, who.session, body) : { ok: false as const, error: notFound }
    return json(renderOutcome(outcome), statusOf(outcome))
  })

  app.all('/mcp', async (c) => {
    const who = identify(c, 'mcp')
    if ('error' in who) return who.error
    return handleMcpRequest(deps, who.session, c.req.raw)
  })

  const startSession = (c: Context<Env>, secret: string) => {
    setCookie(c, loginCookie, secret, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps(c.req.raw),
      maxAge: deps.auth.cookieMaxAge,
    })
    c.header('cache-control', 'no-store')
    return c.redirect('/', 303)
  }

  app.get('/auth/login/:token', (c) => {
    const secret = deps.auth.redeemLoginLink(c.req.param('token'), clientOf(c))
    return secret ? startSession(c, secret) : linkInvalid()
  })

  app.get('/auth/setup/:token', (c) => {
    if (!deps.auth.setupLinkUsable(c.req.param('token'))) return linkInvalid()
    return html(setupPage(c.req.path, {}), 200)
  })

  app.post('/auth/setup/:token', async (c) => {
    const token = c.req.param('token')
    if (!deps.auth.setupLinkUsable(token)) return linkInvalid()
    const form = await c.req.parseBody()
    const parsed = setupForm.safeParse(form)
    if (!parsed.success) {
      const values = { username: String(form.username ?? ''), displayName: String(form.displayName ?? '') }
      return html(setupPage(c.req.path, values, explainIssues(parsed.error.issues)), 422)
    }
    const secret = deps.auth.completeSetup(token, parsed.data, clientOf(c))
    return secret ? startSession(c, secret) : linkInvalid()
  })

  app.get('/healthz', (c) => c.text('ok'))
  for (const h of deps.staticFiles) app.get('/*', h)
  return app
}
