import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { type Automation, automationPolicy } from '../actions/automation'
import type { Avatars } from '../actions/avatars'
import type { Browser } from '../actions/browser'
import type { RequestFrom } from '../actions/define'
import type { Exports } from '../actions/exports'
import type { Files } from '../actions/files'
import type { Invoke, VisitorInvoke } from '../actions/invoke'
import type { PictureCache } from '../actions/picture-cache'
import type { Terminal } from '../actions/terminal'
import type { Collected, Connections } from '../auth/connect'
import { devicePolicy } from '../auth/devices'
import type { Directories } from '../auth/directory'
import type { Client } from '../auth/logins'
import type { WebAuth } from '../auth/web'
import type { Session } from '../core/actor'
import { appsPath } from '../core/app-places'
import { clientAddress, type TrustedProxies } from '../core/client-address'
import { connectGuide } from '../core/connect-guide'
import { notFound } from '../core/errors'
import { isLanguage, type Language, wantedLanguage } from '../core/languages'
import {
  authorizationPath,
  authorizationServerPath,
  decodeClientId,
  isChallenge,
  protectedResourcePath,
  redirectAllowed,
  registerClient,
  registrationPath,
} from '../core/oauth'
import {
  AgentNameSchema,
  AgentSystemSchema,
  DisplayNameSchema,
  explainIssues,
  NewPasswordSchema,
  PasswordSchema,
  ProjectIdSchema,
  TimeZoneSchema,
  UsernameSchema,
  z,
} from '../core/schema'
import { currentLanguage, inLanguage, speak, speaking } from '../core/speaking'
import { text } from '../core/text'
import type { LinkVisitor } from '../core/visitor'
import type { Registry } from '../registry'
import { type AppSite, isAppPath } from './apps'
import { receiveAvatar } from './avatar-upload'
import { bodyLimit, withinBodyLimit } from './body'
import { answered, contentPolicy, createFileRoutes, fileNotFound, fileResponse, linkGone } from './files'
import { gitLoginRequired } from './git'
import type { GuestBudget } from './guest-budget'
import { type LiveHandler, openBrowserLive, openTerminalLive } from './live'
import { handleMcpRequest, type McpDeps, readGroups } from './mcp'
import {
  connectionErrorPage,
  invitePage,
  linkInvalidPage,
  loginConfirmPage,
  pageAssets,
  pageScript,
  pageStyle,
  resetPage,
  setupPage,
} from './pages'
import { renderOutcome, statusOf } from './render'
import { handleScimRequest } from './scim'

export type StaticHandler = MiddlewareHandler

/** Bearer token → Session, or null. Cookies are handled here through `WebAuth`. */
export type Authenticate = (request: Request, surface: 'web' | 'mcp' | 'git') => Session | null

export type { WebAuth }

export type HttpConfig = {
  /**
   * Where people open Aina. Requests must name one of these hosts, and cookie writes one of these
   * origins. Empty: only this machine's own names on `port`. An admin changes it while the server runs.
   */
  readonly origins: () => readonly string[]
  /** The port the server listens on. */
  readonly port: number
  /** Proxies whose X-Forwarded-For says who the client is. */
  readonly trustedProxies: () => TrustedProxies
  /** Told once when requests look proxied but no proxy is declared. */
  readonly warn?: (message: string) => void
}

/** Where Aina may be opened while no address is set: this machine's own names on the port it listens on. */
export const localOrigins = (port: number): string[] =>
  ['localhost', '127.0.0.1', '[::1]'].map((host) => `http://${host}:${port}`)

/**
 * On HTTPS the name starts with __Host-, which a browser takes only from this very host: a page on a
 * sibling name could otherwise set a cookie for the whole domain and log its visitor in as someone else.
 */
const cookieNames = {
  http: { login: 'aina_login', flow: 'aina_sso' },
  https: { login: '__Host-aina_login', flow: '__Host-aina_sso' },
} as const
/** The browser's device tokens, '.'-joined (auth/devices.ts). Sent only to /auth, where logins happen. */
const deviceCookie = 'aina_device'
/** A view link's secret, once it was opened. Sent only to that link's own routes. */
const linkCookie = 'aina_link'
/** The one page every view link opens; which link it is stands after the '#' and is never sent. */
const sharedPage = '/share'
const sharedRoutes = '/api/shared'
const ssoCallback = '/auth/sso/callback'
const feedRoutes = '/calendar-feed'
const feedCache = { 'cache-control': 'private, no-cache', 'x-robots-tag': 'noindex, nofollow' } as const

/** A policy has no way to write an IPv6 address, so apps do not open at one. */
const frames = (origins: readonly string[], paths: readonly string[]) =>
  origins
    .filter((o) => !o.includes('['))
    .flatMap((o) => paths.map((path) => o + path))
    .join(' ') || "'none'"

/**
 * On every response of Aina's own; what is under /app/ has its own (adapters/app-policy.ts). Scripts,
 * styles and requests come only from this origin, so injected markup cannot run or call out; no other
 * site may frame Aina; a browser never guesses a content type. Frames hold apps, which go nowhere but
 * under /app/, and files. `origins` are only those of the host this request named: anyone may read the
 * header, and where else Aina is open is not theirs to know. The Referer leaves only for this origin, so
 * a link token in a page's address never reaches another site. `same-origin` rather than `no-referrer`:
 * the latter makes the browser send `Origin: null` on a page's own form posts, which the Origin check
 * refuses.
 */
export const securityHeaders = (
  origins: readonly string[],
  framed: readonly string[] = [appsPath, '/api/files/content/'],
): Readonly<Record<string, string>> => ({
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    `frame-src ${frames(origins, framed)}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
})

/** Bun.serve passes the server as env; app.request() in tests passes nothing. */
type Env = {
  Bindings: {
    requestIP?(request: Request): { address: string } | null
    /** Turns this request into a WebSocket that speaks `protocol`. false when it is not asking for one. */
    upgrade?(handler: LiveHandler, protocol?: string): boolean
  }
}

const setupForm = z.object({ username: UsernameSchema, displayName: DisplayNameSchema, timezone: TimeZoneSchema })
const passwordLoginBody = z.object({ username: UsernameSchema, password: PasswordSchema })
const accountForm = setupForm.extend({ password: NewPasswordSchema })
const ssoStartBody = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('login'), returnTo: z.string().optional(), timezone: TimeZoneSchema }),
  z.object({ purpose: z.literal('link') }),
  z.object({ purpose: z.literal('try'), draft: z.string().max(100) }),
])
/**
 * Called by an agent or a tool that may have no token yet, so by no browser: one with an Origin is held to
 * the Origin rule. None of these reads a cookie.
 */
const forAgents: ReadonlySet<string> = new Set(['/api/connect', '/api/connect/token', registrationPath, '/mcp'])
const connectForm = z.object({ name: AgentNameSchema, system: AgentSystemSchema })
/** RFC 8628 §3.4. The token endpoint goes by the grant: this one, or an authorization code. */
const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code'

/**
 * The query of an MCP address that picks groups of tools. It is part of which resource that is, and a
 * client holds the metadata to the exact address it was given (RFC 9728, 3.1 and 3.3).
 */
function toolsQuery(request: Request): string {
  const url = new URL(request.url)
  return url.searchParams.has('tools') ? url.search : ''
}
const filled = z.string().min(1)
const codeGrant = z.object({ code: filled, client_id: filled, redirect_uri: filled, code_verifier: filled })
/** What an agent reads when there is no token for it: OAuth's word for why, and what to do about it. */
const connectErrors = {
  waiting: 'authorization_pending',
  slow_down: 'slow_down',
  refused: 'access_denied',
  gone: 'expired_token',
  spent: 'invalid_grant',
} as const satisfies Record<Exclude<Collected['kind'], 'token'>, string>
/** Longer than any tool needs, and short enough to keep a thousand of. */
const stateLength = 2048
const passwordForm = z.object({ password: NewPasswordSchema })

/** The same, in the language of this request for as long as the socket is open. */
const heardIn = (h: LiveHandler): LiveHandler => ({
  open: speaking((s) => h.open(s)),
  message: speaking((data) => h.message(data)),
  close: speaking(() => h.close()),
})

/**
 * One generic route for every action, the MCP endpoint, and the thin login endpoints that run before
 * there is a Session. This file knows wire formats only: no business rules, no database.
 */
export function createHttpApp(deps: {
  registry: Registry
  invoke: Invoke
  authenticate: Authenticate
  auth: WebAuth
  /** The secret of a view link → whoever has it, or null when there is no such link. */
  visitorOf: (secret: string) => LinkVisitor | null
  visitorInvoke: VisitorInvoke
  guestBudget: GuestBudget
  /**
   * The iCalendar file a subscription's secret stands for, as it is now; null when it opens nothing.
   * `origin`: where this request opened Aina, for the links in it.
   */
  calendarFeed(secret: string, floating: boolean, origin: string): string | null
  /** Agents asking to be connected, before they have a token. */
  connections: Connections
  /** What the identity service keeps over SCIM. */
  directories: Directories
  /** Ends what still runs for whoever may not go on, as every action that changes something does. */
  settle: () => Promise<void>
  /** `of`: what this session's person chose, null when they never did. `server`: for whom nothing else says. */
  language: { of: (session: Session) => Language | null; server: () => Language }
  /** The address SCIM resources name themselves by. */
  siteUrl: () => string
  files: Files['web']
  pictures: PictureCache
  avatars: Pick<Avatars, 'serve' | 'receive'>
  exports: Exports['web']
  /** The apps agents write, under /app/ (adapters/apps.ts). */
  apps: AppSite
  git: (session: Session, request: Request, repo: string, path: string) => Promise<Response>
  browser: Browser
  terminal: Terminal
  hook: Automation['hook']
  visible: McpDeps['visible']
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
  const linkInvalid = () => html(linkInvalidPage(), 404)
  /** Whom this turned out to be from. Until then a request is in the language its browser asks for. */
  const speakTo = <S extends Session | null>(session: S): S => {
    const language = session && deps.language.of(session)
    if (language) speak(language)
    return session
  }
  /** For what is fetched by an address that names its language, as `l`. */
  const askedLanguage = (c: Context<Env>): Language => {
    const asked = c.req.query('l')
    return isLanguage(asked) ? asked : currentLanguage()
  }

  let warnedProxy = false
  const clientOf = (c: Context<Env>): Client => {
    const address = clientAddress(
      c.req.raw.headers,
      c.env?.requestIP?.(c.req.raw)?.address ?? null,
      deps.config.trustedProxies(),
    )
    if (!address.known && address.ip && !warnedProxy) {
      warnedProxy = true
      deps.config.warn?.(text.cli.undeclaredProxy(address.ip))
    }
    return {
      userAgent: c.req.header('user-agent') ?? null,
      ip: address.known ? address.ip : null,
      devices: (getCookie(c, deviceCookie) ?? '').split('.').filter((t) => /^[A-Za-z0-9_-]{43}$/.test(t)),
    }
  }

  /**
   * Whether the browser that sent this request is on HTTPS. Cookies are only set on writes, which the
   * Origin middleware has already matched, so the Origin names the scheme the browser really used,
   * behind a proxy or not.
   */
  const isHttps = (request: Request) => request.headers.get('origin')?.startsWith('https://') ?? false

  let known: {
    readonly set: readonly string[]
    readonly origins: readonly string[]
    readonly sites: readonly URL[]
  }
  /** Where Aina is open right now, read again only when it was changed. */
  const open = () => {
    const set = deps.config.origins()
    if (known?.set !== set) {
      const origins = set.length ? set : localOrigins(deps.config.port)
      const sites = origins.flatMap((o) => (URL.canParse(o) ? [new URL(o)] : []))
      known = { set, origins, sites }
    }
    return known
  }

  /**
   * A site whose name resolves to this machine (DNS rebinding) makes the browser send its own name as
   * both Host and Origin, so matching one against the other proves nothing. The Host must be one Aina
   * is opened at. Proxies must pass the Host on; X-Forwarded-Host is never read.
   */
  const sitesAt = (request: Request): URL[] => {
    const host = request.headers.get('host') ?? new URL(request.url).host
    if (!/^[A-Za-z0-9.:[\]-]+$/.test(host)) return []
    return open().sites.filter(
      (u) => URL.canParse(`${u.protocol}//${host}`) && new URL(`${u.protocol}//${host}`).host === u.host,
    )
  }
  const hostAllowed = (request: Request) => sitesAt(request).length > 0
  /** Where this request opened Aina, for an address to hand out: HTTPS when Aina is opened both ways there. */
  const siteOf = (request: Request): string => {
    const at = sitesAt(request)
    return (at.find((u) => u.protocol === 'https:') ?? at[0])?.origin ?? deps.siteUrl()
  }

  /** SameSite stops neither a sibling name nor, in Safari, an app's page: cookie writes must name an allowed Origin. */
  const originAllowed = (request: Request) => open().origins.includes(request.headers.get('origin') ?? '')

  /**
   * The names go by how Aina is opened at this Host, not by what the request says of itself: a proxy
   * speaks plain HTTP to this server for a site whose people are on HTTPS. When this Host is open both
   * ways, a write says by its Origin which one it came from, and a read by the cookie it brought.
   */
  const names = (request: Request) => {
    const host = request.headers.get('host') ?? new URL(request.url).host
    const { sites } = open()
    if (!sites.some((u) => u.protocol === 'https:' && u.host === host.replace(/:443$/, ''))) return cookieNames.http
    if (!sites.some((u) => u.protocol === 'http:' && u.host === host.replace(/:80$/, ''))) return cookieNames.https
    const origin = request.headers.get('origin')
    const secure = origin
      ? origin.startsWith('https://')
      : /(^|;\s*)__Host-aina_/.test(request.headers.get('cookie') ?? '')
    return secure ? cookieNames.https : cookieNames.http
  }
  const clearCookie = (name: string) =>
    `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${name.startsWith('__Host-') ? '; Secure' : ''}`

  type Who = { session: Session } | { error: Response }
  const identify = (c: Context<Env>, surface: 'web' | 'mcp'): Who => {
    const request = c.req.raw
    if (request.headers.has('authorization')) {
      const session = speakTo(deps.authenticate(request, surface))
      return session ? { session } : { error: failure('unauthenticated', text.errors.unauthenticated, 401) }
    }
    const loginCookie = names(request).login
    const secret = surface === 'web' ? getCookie(c, loginCookie) : undefined
    const session = speakTo(secret ? deps.auth.session(secret) : null)
    if (!session) {
      const res = failure('unauthenticated', text.errors.unauthenticated, 401)
      if (secret) res.headers.append('set-cookie', clearCookie(loginCookie))
      return { error: res }
    }
    // Another tab logged someone else in: what this page still wants done must not be done in their name.
    // The cookie stays, since the login is good; it is this page that has to be opened again.
    const meant = request.headers.get('x-aina-user')
    if (meant !== null && !(session.actor.kind === 'human' && session.actor.userId === meant)) {
      return { error: failure('unauthenticated', text.errors.otherPerson, 401) }
    }
    return { session }
  }

  app.use('*', (c, next) =>
    inLanguage(wantedLanguage(c.req.header('accept-language')) ?? deps.language.server(), async () => {
      await next()
      if (!c.res.headers.get('content-type')?.startsWith('text/html') || isAppPath(c.req.path)) return
      c.res.headers.set('content-language', currentLanguage())
      c.res.headers.append('vary', 'Accept-Language, Cookie')
    }),
  )

  app.use('*', async (c, next) => {
    await next()
    if (isAppPath(c.req.path)) return
    // By name alone, once the Host is a known one: a proxy may leave out the port the browser is at.
    const hosts = new Set(sitesAt(c.req.raw).map((u) => u.hostname))
    const here = open().sites.flatMap((u) => (hosts.has(u.hostname) ? [u.origin] : []))
    // The page of a view link frames that link's files, and no app.
    const headers = c.req.path === sharedPage ? securityHeaders(here, [`${sharedRoutes}/`]) : securityHeaders(here)
    for (const [name, value] of Object.entries(headers)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value)
    }
    // A cache in front may keep one copy for all of Aina's addresses, as nginx does unless told otherwise.
    c.res.headers.append('vary', 'Host')
    if (c.req.path === sharedPage || c.req.path.startsWith(`${sharedRoutes}/`)) {
      c.res.headers.set('cache-control', 'no-store')
      c.res.headers.set('x-robots-tag', 'noindex, nofollow')
    }
  })

  /** Every request, reads included: a rebound name could otherwise read whatever a login cookie opens. */
  app.use('*', async (c, next) => {
    const allowed = hostAllowed(c.req.raw)
    if (allowed && isAppPath(c.req.path)) {
      const login = () => {
        const secret = getCookie(c, names(c.req.raw).login)
        return speakTo(secret ? deps.auth.session(secret) : null)
      }
      const client = clientOf(c)
      const address = client.ip
      return deps.apps.handle(c.req.raw, siteOf(c.req.raw), {
        login,
        address,
        upgrade: c.env?.upgrade ? (h, protocol) => c.env.upgrade?.(heardIn(h), protocol) ?? false : null,
      })
    }
    if (c.req.path === '/healthz' || allowed) return next()
    const [first] = deps.config.origins()
    const why = first ? text.errors.unknownHost(first) : text.errors.localOnly(deps.config.port)
    const refused = new Response(why, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    return isAppPath(c.req.path) ? deps.apps.sealed(refused) : refused
  })

  /**
   * An app's page shares this host and has no origin. Its own headers keep it from asking for anything
   * here; this is for when they fail, and for reads, which the next rule lets by. Safari sends the login
   * cookie even with those. Opening an address in the browser is not asking, so that is let through.
   */
  app.use('*', async (c, next) => {
    const h = c.req.raw.headers
    const site = h.get('sec-fetch-site')
    const stranger = h.get('origin') === 'null' || site === 'cross-site' || site === 'same-site'
    const opening = c.req.method === 'GET' && h.get('sec-fetch-mode') === 'navigate'
    if (!stranger || opening) return next()
    // Neither of these goes by a cookie: a token somebody has to hand over, and the secret in an address.
    if (
      h.get('origin') !== 'null' &&
      (h.has('authorization') || /^\/api\/(files|exports|avatars)\/(get|put)\//.test(c.req.path))
    ) {
      return next()
    }
    return failure('bad_origin', text.errors.badOrigin, 403)
  })

  /**
   * A browser sends cookies with a request another site starts, so every request that may change
   * state must name an allowed Origin. One rule ahead of every route: a new endpoint has it without
   * asking. Bearer calls are exempt because a browser never attaches a token by itself, and so are
   * one-time upload addresses and webhooks: the secret in the path is all they go by, and cookies are
   * not read. An agent asking to be connected has no token yet and no Origin either; cookies are not
   * read there, nor at /mcp, which answers such a caller with where to get a token.
   */
  app.use('*', async (c, next) => {
    const request = c.req.raw
    if (request.method === 'GET' || request.method === 'HEAD' || request.headers.has('authorization')) return next()
    if (request.method === 'PUT' && /^\/api\/(files|avatars)\/put\//.test(c.req.path)) return next()
    if (forAgents.has(c.req.path) && !request.headers.has('origin')) return next()
    if (request.method === 'POST' && c.req.path.startsWith('/hooks/')) return next()
    return originAllowed(request) ? next() : failure('bad_origin', text.errors.badOrigin, 403)
  })

  /**
   * Bodies are read only from here on, past the Host and Origin checks, and by each route only once it
   * knows who is asking. /auth is for people nobody knows yet, so its limit is small instead.
   */
  const takeBody = async (c: Context<Env>, max: number): Promise<Response | null> => {
    const taken = await withinBodyLimit(c.req.raw, max)
    if (taken instanceof Response) return taken
    c.req.raw = taken
    return null
  }
  const files = createFileRoutes(deps)

  app.use('/auth/*', async (c, next) => (await takeBody(c, bodyLimit.anyone)) ?? next())

  app.post('/api/actions/:name', async (c) => {
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const refused = await takeBody(c, bodyLimit.signedIn)
    if (refused) return refused
    const def = deps.registry.byName(c.req.param('name'))
    let body: unknown = {}
    try {
      body = await c.req.json()
    } catch {
      body = null
    }
    const from: RequestFrom = {
      origin: c.req.header('origin') ?? null,
      headers: c.req.raw.headers,
      connection: c.env?.requestIP?.(c.req.raw)?.address ?? null,
      site: siteOf(c.req.raw),
    }
    const outcome = def ? await deps.invoke(def, who.session, body, from) : { ok: false as const, error: notFound }
    const res = json(renderOutcome(outcome), statusOf(outcome))
    // Some of these are private to one person, and none is for a cache.
    res.headers.set('cache-control', 'no-store')
    return res
  })

  /**
   * View links (docs/decisions/34), for people who have no login. Nothing here looks at the login cookie,
   * and nothing elsewhere at the link's. A link that is closed, was never made or shows nothing any more
   * gets the same answer.
   */
  const noLink = () => json(renderOutcome({ ok: false, error: notFound }), 404)
  const metered = async (c: Context<Env>, work: () => Response | Promise<Response>): Promise<Response> => {
    const spent = await deps.guestBudget.spend(clientOf(c).ip, work)
    return spent.ok ? spent.value : busy(spent.retryAfterMs)
  }
  const busy = (ms: number) => {
    const seconds = Math.max(1, Math.ceil(ms / 1000))
    const res = failure('busy', text.viewLinks.busy(seconds), 429)
    res.headers.set('retry-after', String(seconds))
    return res
  }
  /** What a guest asked for, which stays counted until they have read it. */
  const carried = (c: Context<Env>, answer: string, status: ReturnType<typeof statusOf>): Response => {
    const sent = deps.guestBudget.carry(clientOf(c).ip, answer)
    if (!sent.ok) return busy(sent.retryAfterMs)
    return c.body(sent.body, status, { 'content-type': 'application/json; charset=utf-8' })
  }
  /** Whoever has this link's cookie, if the cookie is this link's. */
  const visitorOf = (c: Context<Env>): LinkVisitor | null => {
    const visitor = deps.visitorOf(getCookie(c, linkCookie) ?? '')
    return visitor?.linkId === c.req.param('link') ? visitor : null
  }

  /**
   * Calendar subscriptions (docs/decisions/88), read by calendar apps, which have no login. Neither the
   * cookie nor Authorization is looked at. Whatever opens nothing gets the same answer.
   */
  const noFeed = () => new Response('not found', { status: 404, headers: feedHeaders })
  const feedHeaders = { 'content-type': 'text/plain; charset=utf-8', ...feedCache }
  app.on(['GET', 'HEAD'], `${feedRoutes}/*`, async (c) => {
    const [secret = '', file = '', ...rest] = c.req.path.slice(feedRoutes.length + 1).split('/')
    const spent = await deps.guestBudget.spend(clientOf(c).ip, () => {
      const known = rest.length === 0 && (file === 'floating.ics' || file === 'utc.ics')
      return known ? deps.calendarFeed(secret, file === 'floating.ics', siteOf(c.req.raw)) : null
    })
    if (!spent.ok) return busy(spent.retryAfterMs)
    const body = spent.value
    if (body === null) return noFeed()
    const etag = `"${new Bun.CryptoHasher('sha256').update(body).digest('base64url')}"`
    const headers = { 'content-type': 'text/calendar; charset=utf-8', etag, ...feedCache }
    // A cache in front may mark it weak, which is still this file.
    const held = (c.req.header('if-none-match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''))
    if (held.includes(etag)) return new Response(null, { status: 304, headers })
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers })
    const sent = deps.guestBudget.carry(clientOf(c).ip, body)
    if (!sent.ok) return busy(sent.retryAfterMs)
    return new Response(sent.body, { status: 200, headers })
  })

  app.post(`${sharedRoutes}/open`, async (c) => {
    const refused = await takeBody(c, bodyLimit.anyone)
    if (refused) return refused
    const body = z.object({ secret: z.string() }).safeParse(await readJson(c))
    return metered(c, async () => {
      const visitor = body.success ? deps.visitorOf(body.data.secret) : null
      if (!body.success || !visitor) return noLink()
      const { linkId } = visitor
      const outcome = await deps.visitorInvoke('shared.get', visitor, { projectId: visitor.project })
      if (!outcome.ok) return noLink()
      setCookie(c, linkCookie, body.data.secret, {
        path: `${sharedRoutes}/${linkId}/`,
        httpOnly: true,
        sameSite: 'Strict',
        secure: isHttps(c.req.raw),
      })
      return carried(c, JSON.stringify({ ok: true, value: { linkId, shared: outcome.value } }), 200)
    })
  })
  app.post(`${sharedRoutes}/:link/actions/:name`, async (c) => {
    const refused = await takeBody(c, bodyLimit.anyone)
    if (refused) return refused
    const input = await readJson(c)
    return metered(c, async () => {
      const visitor = visitorOf(c)
      if (!visitor) return noLink()
      const outcome = await deps.visitorInvoke(c.req.param('name'), visitor, input)
      return carried(c, renderOutcome(outcome), statusOf(outcome))
    })
  })
  app.get(`${sharedRoutes}/:link/files/:fileId/:version`, async (c) => {
    const spent = await deps.guestBudget.spend(clientOf(c).ip, () => {
      const visitor = visitorOf(c)
      return visitor ? files.contentFor(visitor, c.req.raw, c.req.param()) : fileNotFound()
    })
    // Waiting for a picture is not the server's time, so it is not counted.
    return spent.ok ? answered(spent.value) : busy(spent.retryAfterMs)
  })

  /**
   * What an agent reads to connect itself (docs/decisions/18). Its addresses are the ones it was read at. The
   * agent does not say what language it reads, so the words it was given have it in the address.
   */
  app.get('/connect.md', (c) =>
    inLanguage(askedLanguage(c), () =>
      c.body(connectGuide(siteOf(c.req.raw)), 200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-language': currentLanguage(),
        'cache-control': 'no-store',
      }),
    ),
  )

  /** OAuth's device authorization (RFC 8628), with what the agent says about itself in place of a client id. */
  const oauth = (body: Record<string, unknown>, status: 200 | 400 | 429 = 200) => {
    const res = json(JSON.stringify(body), status)
    res.headers.set('cache-control', 'no-store')
    return res
  }
  const oauthError = (error: string, why: string, status: 400 | 429 = 400) =>
    oauth({ error, error_description: why }, status)

  /** A body that is no form has none of the fields, and is answered as such. */
  const formOf = (c: Context<Env>): Promise<Record<string, unknown>> => c.req.parseBody().catch(() => ({}))

  app.post('/api/connect', async (c) => {
    const refused = await takeBody(c, bodyLimit.connect)
    if (refused) return refused
    const parsed = connectForm.safeParse(await formOf(c))
    if (!parsed.success) {
      const why = explainIssues(parsed.error.issues).map((i) => text.joins.labelled(i.path, i.message))
      return oauthError('invalid_request', text.joins.clauses(why))
    }
    const r = deps.connections.request(parsed.data, clientOf(c).ip)
    if (!r.ok) {
      const seconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000))
      const res = oauthError('temporarily_unavailable', text.connect.busy(seconds), 429)
      res.headers.set('retry-after', String(seconds))
      return res
    }
    const page = `${siteOf(c.req.raw)}/connect`
    return oauth({
      device_code: r.secret,
      user_code: r.code,
      verification_uri: page,
      verification_uri_complete: `${page}/${r.code}`,
      expires_in: r.expiresInMs / 1000,
      interval: r.intervalMs / 1000,
    })
  })

  const tokenAnswer = (c: Context<Env>, r: { token: string; expiresAt: string | null }) =>
    oauth({
      access_token: r.token,
      token_type: 'Bearer',
      ...(r.expiresAt === null
        ? {}
        : { expires_in: Math.max(0, Math.floor((Date.parse(r.expiresAt) - Date.now()) / 1000)) }),
      mcp_url: `${siteOf(c.req.raw)}/mcp`,
    })

  app.post('/api/connect/token', async (c) => {
    const refused = await takeBody(c, bodyLimit.oauth)
    if (refused) return refused
    const form = await formOf(c)
    if (form.grant_type === 'authorization_code') {
      const sent = codeGrant.safeParse(form)
      if (!sent.success) return oauthError('invalid_request', text.connect.noGrant)
      const r = deps.connections.exchange({
        code: sent.data.code,
        clientId: sent.data.client_id,
        redirectUri: sent.data.redirect_uri,
        verifier: sent.data.code_verifier,
      })
      return r.kind === 'token' ? tokenAnswer(c, r) : oauthError('invalid_grant', text.connect.invalidGrant)
    }
    if (form.grant_type !== deviceGrant) return oauthError('unsupported_grant_type', text.connect.wrongGrant)
    const { device_code: secret } = form
    if (typeof secret !== 'string' || !secret) return oauthError('invalid_request', text.connect.noSecret)
    const r = deps.connections.collect(secret)
    return r.kind === 'token' ? tokenAnswer(c, r) : oauthError(connectErrors[r.kind], text.connect.why[r.kind])
  })

  /** What a tool that was given only the MCP address reads to get a token (docs/decisions/43). */
  app.get(`${protectedResourcePath}/:of{mcp}?`, (c) => {
    const site = siteOf(c.req.raw)
    const resource = `${site}/mcp${toolsQuery(c.req.raw)}`
    return oauth({ resource, authorization_servers: [site], bearer_methods_supported: ['header'] })
  })
  app.get(authorizationServerPath, (c) => {
    const site = siteOf(c.req.raw)
    return oauth({
      issuer: site,
      authorization_endpoint: `${site}${authorizationPath}`,
      token_endpoint: `${site}/api/connect/token`,
      registration_endpoint: `${site}${registrationPath}`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    })
  })
  /** Never the web app's page: a client takes that for metadata it cannot read. */
  app.all('/.well-known/*', (c) => c.notFound())

  app.post(registrationPath, async (c) => {
    const refused = await takeBody(c, bodyLimit.oauth)
    if (refused) return refused
    const r = registerClient(await readJson(c))
    if (!r.ok) {
      const why = r.error === 'invalid_redirect_uri' ? text.connect.badRedirect : text.connect.badClient
      return oauthError(r.error, why)
    }
    const res = json(
      JSON.stringify({
        client_id: r.clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: r.client.redirectUris,
        client_name: r.client.name,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      }),
      201,
    )
    res.headers.set('cache-control', 'no-store')
    return res
  })

  /**
   * Where a tool sends its person's browser. Anyone may register any address, so a mistake is shown here
   * and nobody is sent to that address before a person has agreed (RFC 9700 §4.11).
   */
  app.get(authorizationPath, (c) => {
    const refuse = (why: string, status: 400 | 429 = 400) => html(connectionErrorPage(why), status)
    // A tool opens this as a page of its own. A frame or a picture of it would spend the visitor's limit.
    const dest = c.req.header('sec-fetch-dest')
    if (dest !== undefined && dest !== 'document') return refuse(text.connect.framed)
    const query = new URL(c.req.url).searchParams
    const only = (name: string) => {
      const [first, ...more] = query.getAll(name)
      return more.length ? null : first
    }
    const clientId = only('client_id')
    const client = clientId ? decodeClientId(clientId) : null
    const asked = only('redirect_uri')
    const redirectUri =
      asked === undefined && client?.redirectUris.length === 1 ? client.redirectUris[0] : (asked ?? undefined)
    if (!clientId || !client || !redirectUri || !client.redirectUris.some((u) => redirectAllowed(u, redirectUri))) {
      return refuse(text.connect.badLink)
    }
    // An APP is served from Aina's own host and could read the code there, then trade it for more than
    // its maker has. Checked here: anyone can write a client id without registering.
    // A name with a dot after it is the same one, and a proxy may drop the dot before Aina reads the Host.
    const named = (u: URL) => `${u.hostname.replace(/\.+$/, '')}:${u.port}`
    const back = named(new URL(redirectUri))
    if (open().sites.some((site) => named(site) === back)) return refuse(text.connect.ownAddress)
    const [state, type, challenge, method] = [
      only('state'),
      only('response_type'),
      only('code_challenge'),
      only('code_challenge_method'),
    ]
    if ([state, type, challenge, method].includes(null)) return refuse(text.connect.repeated)
    if (state && state.length > stateLength) return refuse(text.connect.longState)
    if (type !== 'code') return refuse(text.connect.badResponseType)
    if (method !== 'S256' || !challenge || !isChallenge(challenge)) return refuse(text.connect.badChallenge)
    const issuer = siteOf(c.req.raw)
    const claim = { name: client.name, system: client.name }
    const to = { clientId, redirectUri, issuer, state: state ?? null, challenge }
    const r = deps.connections.authorize(claim, clientOf(c).ip, to)
    if (!r.ok) {
      const seconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000))
      const res = refuse(text.connect.busy(seconds), 429)
      res.headers.set('retry-after', String(seconds))
      return res
    }
    c.header('cache-control', 'no-store')
    return c.redirect(`${issuer}/connect/${r.code}`, 302)
  })

  /** A person's own browser and an agent's token open files the same way; the project decides. */
  app.get('/api/files/content/:projectId/:fileId/:version', (c) => {
    const who = identify(c, 'web')
    return 'error' in who ? who.error : files.content(who.session, c.req.raw, c.req.param())
  })
  app.put('/api/files/uploads/:projectId/:uploadId', (c) => {
    const who = identify(c, 'web')
    return 'error' in who ? who.error : files.append(who.session, c.req.raw, c.req.param())
  })
  app.get('/api/files/get/:token', (c) => files.link(c.req.raw, c.req.param('token')))
  app.put('/api/files/put/:projectId/:uploadId/:secret', (c) => files.put(c.req.raw, c.req.param()))
  app.get('/api/exports/get/:token', (c) => {
    const file = deps.exports.serveLink(c.req.param('token'))
    return file ? fileResponse(c.req.raw, file, { inline: false, link: true }) : linkGone()
  })

  /** What another service sends to a project's webhook. Nothing of it is read unless the address leads somewhere. */
  app.post('/hooks/:id/:secret', async (c) => {
    const { id, secret } = c.req.param()
    const open = deps.hook.open(id, secret)
    const refused = 'status' in open ? null : await takeBody(c, automationPolicy.hookBytes)
    if (refused) return refused
    const answer =
      'status' in open
        ? open
        : deps.hook.receive(id, secret, c.req.raw.headers, new Uint8Array(await c.req.raw.arrayBuffer()))
    const { status, duplicate } = answer
    const res = json(JSON.stringify({ ok: status === 200, ...(duplicate ? { duplicate } : {}) }), status)
    if (status === 429 || status === 503) res.headers.set('retry-after', '60')
    return res
  })

  /**
   * The live views. A browser opens a WebSocket for any site that asks and sends the cookie along, and an
   * upgrade is a GET, which the Origin rule above lets by. So these name their Origin themselves.
   */
  const live = (c: Context<Env>, open: (session: Session, projectId: string) => LiveHandler | null) => {
    if (!originAllowed(c.req.raw)) return failure('bad_origin', text.errors.badOrigin, 403)
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const handler = open(who.session, c.req.param('projectId') ?? '')
    if (!handler) return failure('not_found', text.errors.notFound, 404)
    // What it says later is not said in this request any more.
    if (c.env?.upgrade?.(heardIn(handler))) return new Response(null)
    handler.close()
    return failure('invalid', text.errors.invalid, 426)
  }
  app.get('/api/browser/live/:projectId', (c) => live(c, (s, id) => openBrowserLive(deps.browser, s, id)))
  /** The icon of a site open in the caller's own browser: which sites those are is nobody else's to see. */
  app.get('/api/browser/icon/:projectId/:icon', async (c) => {
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const id = ProjectIdSchema.safeParse(c.req.param('projectId'))
    const png = id.success ? await deps.browser.icon(who.session, id.data, c.req.param('icon')) : null
    if (!png) return failure('not_found', text.errors.notFound, 404)
    c.header('content-type', 'image/png')
    c.header('cache-control', 'no-store')
    return c.body(new Uint8Array(png))
  })
  /**
   * The picture of someone this person can see (docs/decisions/42). The address changes with the picture, so
   * it is kept for good. Aina made the file itself (account/avatar/), and still it is never opened as a page.
   */
  app.get('/api/avatars/:of/:hash', (c) => {
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const webp = deps.avatars.serve(who.session, c.req.param('of'), c.req.param('hash'))
    if (!webp) return failure('not_found', text.errors.notFound, 404)
    c.header('content-type', 'image/webp')
    c.header('content-security-policy', contentPolicy)
    c.header('x-content-type-options', 'nosniff')
    c.header('cross-origin-resource-policy', 'same-origin')
    c.header('cache-control', 'private, max-age=31536000, immutable')
    c.header('vary', 'Cookie, Authorization')
    return c.body(new Uint8Array(webp))
  })
  app.put('/api/avatars/put/:secret', (c) => receiveAvatar(deps.avatars, c.req.raw, c.req.param('secret')))
  app.get('/api/terminal/live/:projectId', (c) => live(c, (s, id) => openTerminalLive(deps.terminal, s, id)))

  app.all('/mcp', async (c) => {
    const asked = readGroups(c.req.raw)
    if ('refused' in asked) return asked.refused
    const who = identify(c, 'mcp')
    if ('error' in who) {
      // RFC 9728 §5.1: where a client starts when it has no token, or one that is no good any more.
      const where = `${siteOf(c.req.raw)}${protectedResourcePath}/mcp${toolsQuery(c.req.raw)}`
      const invalid = c.req.header('authorization') ? ', error="invalid_token"' : ''
      who.error.headers.set('www-authenticate', `Bearer resource_metadata="${where}"${invalid}`)
      return who.error
    }
    const refused = await takeBody(c, bodyLimit.mcp)
    if (refused) return refused
    const from: RequestFrom = {
      origin: null,
      headers: c.req.raw.headers,
      connection: c.env?.requestIP?.(c.req.raw)?.address ?? null,
      site: siteOf(c.req.raw),
    }
    return handleMcpRequest(deps, who.session, c.req.raw, asked.selection, from)
  })

  /** git sends the token as the password. Cookies open nothing here, so no page can push for its visitor. */
  app.all('/git/:repo/:path{.+}', async (c) => {
    const session = c.req.header('authorization') ? speakTo(deps.authenticate(c.req.raw, 'git')) : null
    return session ? deps.git(session, c.req.raw, c.req.param('repo'), c.req.param('path')) : gitLoginRequired()
  })

  const loginCookieOptions = (secure: boolean) =>
    ({ path: '/', httpOnly: true, sameSite: 'Lax', secure, maxAge: deps.auth.cookieMaxAge }) as const

  /** The identity service's own token, and only here: agents' tokens and login cookies open nothing under /scim. */
  app.all('/scim/v2/*', async (c) => {
    const directory = deps.directories.open(c.req.raw)
    const refused = directory && (await takeBody(c, bodyLimit.signedIn))
    if (refused) return refused
    const answer = await handleScimRequest(directory, c.req.raw, deps.siteUrl())
    if (directory && c.req.method !== 'GET') await deps.settle()
    return answer
  })

  /** The only place a browser is given a login. */
  const giveLogin = (c: Context<Env>, name: string, secret: string, secure: boolean) => {
    const before = getCookie(c, name)
    if (before) deps.auth.replaceLogin(before, secret)
    setCookie(c, name, secret, loginCookieOptions(secure))
  }
  /** The login cookie, and the device cookie that lets this browser past a stranger's failures next time. */
  const setLoginCookie = (c: Context<Env>, secret: string) => {
    const secure = isHttps(c.req.raw)
    giveLogin(c, names(c.req.raw).login, secret, secure)
    const devices = deps.auth.rememberDevice(secret, clientOf(c))
    if (devices) {
      setCookie(c, deviceCookie, devices.join('.'), {
        path: '/auth',
        httpOnly: true,
        sameSite: 'Strict',
        secure,
        maxAge: Math.floor(devicePolicy.unusedMs / 1000),
      })
    }
    c.header('cache-control', 'no-store')
  }
  /** The page that posted held a link token in its address; the app it lands on gets no Referer from it. */
  const startSession = (c: Context<Env>, secret: string) => {
    setLoginCookie(c, secret)
    c.header('referrer-policy', 'no-referrer')
    return c.redirect('/', 303)
  }

  /** Ceremony answers in JSON. Failures share one shape, so equal failures are equal bytes. */
  const loggedIn = (c: Context<Env>, secret: string) => {
    setLoginCookie(c, secret)
    return c.json({ ok: true }, 200)
  }
  const readJson = async (c: Context<Env>): Promise<unknown> => {
    try {
      return await c.req.json()
    } catch {
      return null
    }
  }
  /** The account an invite page's script sends before it starts a passkey or SSO, or why it will not do. */
  const inviteAccount = async (c: Context<Env>, token: string) => {
    const invite = deps.auth.invite(token)
    if (!invite) return failure('not_found', text.auth.linkInvalid, 404)
    const body = await readJson(c)
    const parsed = setupForm.safeParse({
      ...(typeof body === 'object' && body !== null ? body : {}),
      ...(invite.username ? { username: invite.username } : {}),
    })
    if (parsed.success) return parsed.data
    return failure('invalid', explainIssues(parsed.error.issues)[0]?.message ?? text.errors.invalid, 422)
  }
  const formValues = (form: Record<string, unknown>) => ({
    username: String(form.username ?? ''),
    displayName: String(form.displayName ?? ''),
  })
  const throttled = (retryAfterMs: number) => {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
    const res = failure('throttled', text.auth.throttled(seconds), 429)
    res.headers.set('retry-after', String(seconds))
    return res
  }
  const passwordOffText = () => (deps.auth.methods().ssoOnly ? text.auth.ssoOnly : text.auth.passwordLoginDisabled)
  const passwordOff = () => failure('password_login_disabled', passwordOffText(), 403)
  const passkeyOff = () =>
    failure('passkey_unavailable', deps.auth.methods().ssoOnly ? text.auth.ssoOnly : text.auth.passkeyUnavailable, 404)
  const invalidCredentials = () => failure('invalid_credentials', text.auth.invalidCredentials, 401)

  const asset = (body: string, type: string) => () =>
    new Response(body, { headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-cache' } })
  app.get(pageAssets.style, asset(pageStyle, 'text/css'))
  app.get(pageAssets.script, (c) => inLanguage(askedLanguage(c), () => asset(pageScript(), 'text/javascript')()))

  app.get('/auth/methods', (c) => {
    c.header('cache-control', 'no-store')
    return c.json(deps.auth.methods())
  })

  app.post('/auth/password', async (c) => {
    const parsed = passwordLoginBody.safeParse(await readJson(c))
    // A malformed name cannot belong to any account; the answer is the same as a wrong password.
    if (!parsed.success) return deps.auth.methods().password ? invalidCredentials() : passwordOff()
    const r = await deps.auth.passwordLogin(parsed.data, clientOf(c))
    if (r.ok) return loggedIn(c, r.secret)
    if (r.reason === 'throttled') return throttled(r.retryAfterMs)
    if (r.reason === 'disabled') return passwordOff()
    return invalidCredentials()
  })
  app.post('/auth/passkey/options', async (c) => {
    const options = await deps.auth.passkeyLoginOptions()
    if (options === null) return passkeyOff()
    c.header('cache-control', 'no-store')
    return c.json({ ok: true, options })
  })

  app.post('/auth/passkey', async (c) => {
    const r = await deps.auth.passkeyLogin(await readJson(c), clientOf(c))
    if (r.ok) return loggedIn(c, r.secret)
    if (r.reason === 'throttled') return throttled(r.retryAfterMs)
    return r.reason === 'unknown_credential'
      ? failure('unknown_credential', text.auth.unknownPasskey, 404)
      : failure('passkey_failed', text.auth.passkeyFailed, 401)
  })

  app.get('/auth/login/:token', (c) => {
    const name = deps.auth.loginLinkName(c.req.param('token'))
    return name === null ? linkInvalid() : html(loginConfirmPage(c.req.path, name), 200)
  })

  app.post('/auth/login/:token', (c) => {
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
    if (!parsed.success) return html(setupPage(c.req.path, formValues(form), explainIssues(parsed.error.issues)), 422)
    const secret = deps.auth.completeSetup(token, parsed.data, clientOf(c))
    return secret ? startSession(c, secret) : linkInvalid()
  })

  /**
   * SSO starts with a write from Aina's own page, which the Origin middleware has checked, and answers
   * with an address for that page to open. A form post answered by a redirect would need the identity
   * service in the CSP's form-action. The flow cookie is Lax because it comes back on a navigation
   * from another site; the login cookie is Lax already.
   */
  const ssoStarted = (c: Context<Env>, started: { url: string; flow: string } | 'unavailable' | null) => {
    c.header('cache-control', 'no-store')
    if (!started) return failure('not_found', text.auth.ssoNotSetUp, 404)
    if (started === 'unavailable') return failure('sso_unavailable', text.auth.ssoFailures.unavailable, 503)
    const flowCookie = names(c.req.raw).flow
    setCookie(c, flowCookie, started.flow, {
      // __Host- cookies are for the whole host or not at all.
      path: flowCookie.startsWith('__Host-') ? '/' : ssoCallback,
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps(c.req.raw),
      maxAge: deps.auth.ssoFlowMaxAge,
    })
    return c.json({ ok: true, url: started.url })
  }
  const originOf = (c: Context<Env>) => c.req.header('origin') ?? ''

  app.post('/auth/sso/start', async (c) => {
    const parsed = ssoStartBody.safeParse(await readJson(c))
    if (!parsed.success) return failure('invalid', text.errors.invalid, 422)
    if (parsed.data.purpose === 'login') return ssoStarted(c, await deps.auth.ssoLogin(originOf(c), parsed.data))
    const who = identify(c, 'web')
    if ('error' in who) return who.error
    const { actor } = who.session
    if (actor.kind !== 'human') return ssoStarted(c, null)
    const [origin, asked] = [originOf(c), parsed.data]
    return ssoStarted(
      c,
      asked.purpose === 'try'
        ? await deps.auth.ssoTry(origin, actor.loginId, asked.draft)
        : await deps.auth.ssoLink(origin, actor.loginId),
    )
  })

  /**
   * The browser comes back by GET from another site, so there is no Origin to check: what proves this
   * is the browser that left is the flow cookie. It never touches the device cookie, which is Strict
   * and so not here to be read; writing it would forget this browser's other accounts.
   */
  app.get(ssoCallback, async (c) => {
    const { flow: flowCookie, login: loginCookie } = names(c.req.raw)
    const flow = getCookie(c, flowCookie) ?? null
    const url = new URL(c.req.url)
    const browser = { flow, login: getCookie(c, loginCookie) ?? null }
    const r = await deps.auth.ssoCallback(url.searchParams, browser, clientOf(c))
    if (!r) return linkInvalid()
    c.header('cache-control', 'no-store')
    // The address that led here holds the code; the page it lands on gets no Referer from it.
    c.header('referrer-policy', 'no-referrer')
    c.header(
      'set-cookie',
      flowCookie.startsWith('__Host-')
        ? clearCookie(flowCookie)
        : `${flowCookie}=; Path=${ssoCallback}; Max-Age=0; HttpOnly; SameSite=Lax`,
    )
    if (!r.ok) {
      const to = new URL(r.to, 'http://here.invalid')
      to.searchParams.set('sso', r.reason)
      return c.redirect(`${to.pathname}${to.search}`, 303)
    }
    if (r.secret) giveLogin(c, loginCookie, r.secret, r.https)
    return c.redirect(r.to, 303)
  })

  const ways = () => deps.auth.methods()
  /** Why an SSO attempt that started on this page came back without an account. */
  const ssoFailureOf = (c: Context<Env>) => {
    const reason = c.req.query('sso')
    return Object.entries(text.auth.ssoFailures).find(([k]) => k === reason)?.[1] ?? null
  }

  app.get('/auth/invite/:token', (c) => {
    const invite = deps.auth.invite(c.req.param('token'))
    return invite ? html(invitePage(c.req.path, invite, ways(), {}, [], ssoFailureOf(c)), 200) : linkInvalid()
  })

  app.post('/auth/invite/:token/sso', async (c) => {
    const token = c.req.param('token')
    const account = await inviteAccount(c, token)
    return account instanceof Response ? account : ssoStarted(c, await deps.auth.ssoInvite(originOf(c), token, account))
  })
  app.post('/auth/reset/:token/sso', async (c) =>
    ssoStarted(c, await deps.auth.ssoReset(originOf(c), c.req.param('token'))),
  )

  app.post('/auth/invite/:token', async (c) => {
    const token = c.req.param('token')
    const invite = deps.auth.invite(token)
    if (!invite) return linkInvalid()
    const form = await c.req.parseBody()
    if (!ways().password) {
      const page = invitePage(c.req.path, invite, ways(), formValues(form), [], passwordOffText())
      return html(page, 403)
    }
    const parsed = accountForm.safeParse({ ...form, ...(invite.username ? { username: invite.username } : {}) })
    if (!parsed.success) {
      const page = invitePage(c.req.path, invite, ways(), formValues(form), explainIssues(parsed.error.issues))
      return html(page, 422)
    }
    const { password, ...account } = parsed.data
    const r = await deps.auth.acceptInviteWithPassword(token, account, password, clientOf(c))
    if (!r) return linkInvalid()
    if (!r.ok) {
      const issues = [{ path: 'username', message: text.auth.usernameTaken }]
      return html(invitePage(c.req.path, invite, ways(), formValues(form), issues), 422)
    }
    return startSession(c, r.secret)
  })

  app.post('/auth/invite/:token/passkey/options', async (c) => {
    const token = c.req.param('token')
    const account = await inviteAccount(c, token)
    if (account instanceof Response) return account
    const options = await deps.auth.invitePasskeyOptions(token, account)
    if (!options) return passkeyOff()
    return c.json({ ok: true, options })
  })

  app.post('/auth/invite/:token/passkey', async (c) => {
    const r = await deps.auth.acceptInviteWithPasskey(c.req.param('token'), await readJson(c), clientOf(c))
    if (!r) return failure('passkey_failed', text.auth.passkeyFailed, 400)
    if (!r.ok) return failure('taken', text.auth.usernameTaken, 409)
    return loggedIn(c, r.secret)
  })

  app.get('/auth/reset/:token', (c) => {
    const account = deps.auth.resetAccount(c.req.param('token'))
    return account ? html(resetPage(c.req.path, account, ways(), [], ssoFailureOf(c)), 200) : linkInvalid()
  })

  app.post('/auth/reset/:token', async (c) => {
    const token = c.req.param('token')
    const account = deps.auth.resetAccount(token)
    if (!account) return linkInvalid()
    if (!ways().password) return html(resetPage(c.req.path, account, ways(), [], passwordOffText()), 403)
    const parsed = passwordForm.safeParse(await c.req.parseBody())
    if (!parsed.success) {
      return html(resetPage(c.req.path, account, ways(), explainIssues(parsed.error.issues)), 422)
    }
    const secret = await deps.auth.resetWithPassword(token, parsed.data.password, clientOf(c))
    return secret ? startSession(c, secret) : linkInvalid()
  })

  app.post('/auth/reset/:token/passkey/options', async (c) => {
    const options = await deps.auth.resetPasskeyOptions(c.req.param('token'))
    if (options === null) return failure('not_found', text.auth.linkInvalid, 404)
    return c.json({ ok: true, options })
  })

  app.post('/auth/reset/:token/passkey', async (c) => {
    const secret = await deps.auth.resetWithPasskey(c.req.param('token'), await readJson(c), clientOf(c))
    return secret ? loggedIn(c, secret) : failure('passkey_failed', text.auth.passkeyFailed, 400)
  })

  app.get('/healthz', (c) => c.text('ok'))
  // The page itself comes in the language its person chose. A view link's looks at no login.
  app.get('/*', (c, next) => {
    const secret =
      c.req.path.startsWith('/assets/') || c.req.path === sharedPage ? null : getCookie(c, names(c.req.raw).login)
    speakTo(secret ? deps.auth.session(secret) : null)
    return next()
  })
  for (const h of deps.staticFiles) app.get('/*', h)
  return app
}
