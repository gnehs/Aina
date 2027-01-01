import { randomBytes } from 'node:crypto'
import type { CallSite, TickSite } from '../actions/app-calls'
import type { Backends } from '../actions/backends'
import type { AppTabDeps } from '../actions/browser-apps'
import { type ActionDef, mutates } from '../actions/define'
import type { Files } from '../actions/files'
import type { Invoke, VisitorInvoke } from '../actions/invoke'
import type { MapCache } from '../actions/map-cache'
import type { PictureCache } from '../actions/picture-cache'
import type { DevServers, Unsaid } from '../actions/terminal-dev'
import { devManifest, devStart, forPage, isDevProtocol, workingLook } from '../apps/dev'
import { appDrawing, appPicture } from '../apps/picture'
import type { Apps } from '../apps/service'
import type { AppPages, Tab } from '../auth/apps'
import type { Limits } from '../auth/limits'
import type { Session } from '../core/actor'
import { principalOf } from '../core/actor'
import {
  type AppPlace,
  appsPath,
  coverAddress,
  installQuery,
  openDocFile,
  openFile,
  pathOf,
  placeAt,
} from '../core/app-places'
import { isAppAddress } from '../core/app-tab'
import { coverSize } from '../core/covers'
import { devLimits } from '../core/dev-limits'
import { notFound, type Outcome } from '../core/errors'
import { createRoom } from '../core/flow'
import type { BuildId } from '../core/ids'
import { isLanguage } from '../core/languages'
import { FileIdSchema, z } from '../core/schema'
import { currentLanguage, inLanguage } from '../core/speaking'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { backendMethods, createBackendRoute, platformFailure } from './app-backend'
import { appManifest, mayInstall } from './app-install'
import {
  appPolicy,
  framePolicy,
  inertPolicy,
  manifestFile,
  manifestPolicy,
  noticePolicy,
  outsideOrigins,
  type Policy,
  platformFiles,
} from './app-policy'
import { withinBodyLimit } from './body'
import { answered, createFileRoutes, type FileAnswer, fileAnswer, fileNotFound, fileResponse } from './files'
import type { GuestBudget } from './guest-budget'
import { type LiveHandler, openDevLive } from './live'
import {
  appEnterPage,
  appFramePage,
  appFrameScript,
  appHopPage,
  appHopScript,
  appLoginPage,
  appPage,
  appProblemPage,
  pageStyle,
  type Shared,
} from './pages'
import { inPieces } from './pieces'
import { renderOutcome, statusOf } from './render'

const t = text.apps
const KB = 1024
/** `visitor`: someone without an account only asks. `unknown`: whoever it is has the token in the body itself. */
const bodyLimits = { api: 4 * KB * KB, error: 16 * KB, visitor: 64 * KB, unknown: 64 * KB } as const

/** What an app keeps for itself under its own address; everything else there is the app's. */
const own = '_aina/'
const errorBody = z.object({
  message: z.string().max(1000),
  stack: z.string().max(8000),
  path: z.string().max(500),
})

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
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  cur: 'image/x-icon',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
}

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** Whose browser it is, as far as Aina can tell. */
type Who = {
  /** By Aina's login cookie, or the agent a tab belongs to. */
  readonly login: () => Session | null
  /** null when it may be a proxy's, which many share. */
  readonly address: string | null
  /** The tab of its browser in which an agent tries the app out. */
  readonly trial: Tab | null
  /** Turns the request into a WebSocket that speaks `protocol`. null where there can be none. */
  readonly upgrade: ((handler: LiveHandler, protocol: string) => boolean) | null
}
type Standing = NonNullable<ReturnType<Apps['web']['at'] | Apps['web']['atLink']>>
type Ground = Parameters<typeof framePolicy>[0]

type Build = { readonly id: BuildId; readonly number: number }
/** What goes out, and the policy it goes out with. `sent` is the only place that turns one into a Response. */
type Answer = {
  readonly body: Response
  readonly policy: Policy
  /** The version of the app, when this is its page. */
  readonly build?: Build
}

const json = (body: string | ReadableStream<Uint8Array>, status = 200) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
const failure = (code: string, message: string, status: number) =>
  json(JSON.stringify({ ok: false, error: { code, message } }), status)
/** The token a page's request goes by. `said`: the rest of the body where the token came in it, or null. */
type Asking = { readonly token: string; readonly said: string | null }
/**
 * A page has no origin, so its browser remembers no answer to whether it may send a header, and asks before every
 * request that has one. A POST of plain text it sends without asking: that one has the token in its first line.
 * A site that sends such a request from elsewhere has no token, and no cookie counts here.
 */
async function askingOf(request: Request): Promise<Asking | Response> {
  const header = request.headers.get('authorization')
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (header !== null || request.method !== 'POST' || type !== 'text/plain') {
    return { token: header?.match(/^Bearer ([\w-]+)$/)?.[1] ?? '', said: null }
  }
  const taken = await withinBodyLimit(request, bodyLimits.unknown)
  if (taken instanceof Response) return taken
  const body = await taken.text().catch(() => '')
  const [token = ''] = body.match(/^[\w-]+(?=\n|$)/) ?? []
  return { token, said: body.slice(token.length + 1) }
}
const html = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      vary: 'Sec-Fetch-Dest, Cookie',
    },
  })
const inert = (body: Response): Answer => ({ body, policy: inertPolicy })
const nothing = () => inert(failure('not_found', t.http.notFound, 404))
const fixed: Readonly<Record<string, readonly [body: () => string, type: string]>> = {
  [platformFiles.style]: [() => pageStyle, 'text/css'],
  [platformFiles.frame]: [appFrameScript, 'text/javascript'],
  [platformFiles.hop]: [() => appHopScript, 'text/javascript'],
}

/** The map the version declared under this name, and nothing that only looks like one. */
const declaredMap = (app: Standing, name: string) => {
  const maps = app.build.manifest.maps
  return maps && Object.hasOwn(maps, name) ? maps[name] : undefined
}

export const isAppPath = (path: string) => path === appsPath.slice(0, -1) || path.startsWith(appsPath)

/**
 * Everything under /app/. What an app's page may do is in app-policy.ts; who is at the page, in
 * auth/apps.ts. Aina's login cookie counts for one thing here: whom a page is made for. Everything the
 * page asks for afterwards goes by the token it was given, or by an address made with it.
 */
export function createAppSite(deps: {
  apps: Apps
  pages: AppPages
  invoke: Invoke
  visitorInvoke: VisitorInvoke
  limits: Limits
  guestBudget: GuestBudget
  registry: Registry
  files: Files['web']
  pictures: PictureCache
  backends: Backends
  maps: Pick<MapCache, 'state' | 'file'>
  dev: Pick<DevServers, 'there' | 'get' | 'listen'>
  /** The address the tabs of agents are at. */
  siteUrl: () => string
  /** Every host name Aina is opened at. */
  siteHosts: () => readonly string[]
}) {
  const { apps, pages } = deps
  const { web } = apps
  const uploads = createFileRoutes(deps)
  const backend = createBackendRoute(deps)

  type Ask = {
    readonly request: Request
    readonly url: URL
    readonly place: AppPlace
    /** Under the app's own path. */
    readonly path: string
    readonly origin: string
    readonly who: Who
  }

  /** Whether one more page may open for a visitor. Links in other places are not limited here. */
  function mayOpen({ place, who }: Ask): boolean {
    const all = { kind: 'linkOpenAll', id: pathOf(place) } as const
    return deps.limits.take(who.address === null ? [all] : [{ kind: 'linkOpen', id: who.address }, all]).ok
  }

  /** A browser going to the address, by itself or in a frame. `opened`: it can only be by itself. */
  async function document(ask: Ask, opened = false): Promise<Answer> {
    const { request, url, place, path, origin, who } = ask
    const site = request.headers.get('sec-fetch-site')
    const mode = request.headers.get('sec-fetch-mode')
    if ((mode !== null && mode !== 'navigate') || /\.[a-z0-9]+$/i.test(path)) return nothing()
    // Only a browser that says so is given the page around the app. Any other gets the app, which has no origin.
    const alone = opened || request.headers.get('sec-fetch-dest') === 'document'
    const notice = (body: string, status: number): Answer => ({
      body: html(body, status),
      policy: noticePolicy(origin),
    })
    const problem = (title: string, body: string, status: number, home = false) =>
      notice(appProblemPage({ title, body, home }), status)
    const ground = { origin, base: pathOf(place) }
    // Whoever has the link may know what it opens. Of an app that asks for a login nothing is said before it.
    const around = (app: Standing, own: readonly string[], offer = false): Answer => {
      const install = mayInstall(place)
        ? { manifest: `${ground.base}${manifestFile}`, icon: appPicture(app.icon, app.cover.color, 'touch') }
        : null
      const page = appFramePage({
        title: app.title,
        base: ground.base,
        own,
        install,
        offer,
        shared: sharedOf(app, place, origin),
      })
      return { body: html(page, 200), policy: framePolicy(ground) }
    }
    if (place.at.kind === 'link') {
      const tooMuch = () => problem(t.access.slow, t.access.fullBody, 429)
      const found = await deps.guestBudget.spend(who.address, () => (who.trial ? null : web.atLink(place)))
      if (!found.ok) return tooMuch()
      const app = found.value
      if (!app) return problem(t.page.notFoundTitle, t.page.notFoundBody, 404)
      // The page around the app loads it from here once more, and that is the one that counts.
      // Anybody can read it, and Aina's other names are often those of a network at home: they are not told here.
      if (alone) return around(app, [])
      if (!mayOpen(ask)) return tooMuch()
      const page = pages.openLink(place, app)
      return page ? itself(app, place, ground, page) : problem(t.access.full, t.access.fullBody, 503)
    }
    const person = who.login()
    if (!person && !who.trial) {
      if (alone) {
        const to = `${url.pathname}${url.search}`
        return notice(appEnterPage(`${origin}/open-app?${new URLSearchParams({ to })}`), 200)
      }
      // From inside the frame no login comes along, so that says nothing about whether there is one.
      if (site === 'cross-site') return notice(appHopPage(), 200)
      return notice(appLoginPage(), 401)
    }
    const closed = () =>
      person && web.archived(person, place)
        ? problem(t.page.archivedTitle, t.page.archivedBody, 403, alone)
        : problem(t.page.notFoundTitle, t.page.notFoundBody, 404, alone)
    const app = person && web.at(person, place)
    if (!app) return closed()
    if (alone) {
      // Only Aina's own pages ask: not a link from elsewhere, and not the tab an agent tries the app out in.
      const offer = place.at.kind === 'live' && !who.trial && site === 'same-origin' && url.search === installQuery
      return around(app, deps.siteHosts(), offer)
    }
    const dev = place.at.kind === 'dev'
    const [there, look] = dev
      ? await Promise.all([runs(app, ground.base, request.signal), lookNow(app, ground.base, request.signal)])
      : [true, app.look]
    if (!there) {
      const [title, body] = (await deps.dev.there())
        ? [t.page.devTitle, t.page.devBody(app.folder)]
        : [t.page.devOffTitle, t.page.devOffBody]
      return notice(appProblemPage({ title, body, home: false, again: true }), 503)
    }
    const page = pages.open(person, place, app, who.trial)
    return page ? itself(app, place, ground, page, look) : closed()
  }

  /**
   * What a browser asks for the page around the app, to put the app on a home screen. It goes by the login or the
   * link like that page does, and to everybody else it is as if there were no app. The app has no use for it.
   */
  async function manifest({ request, place, origin, who }: Ask): Promise<Answer> {
    // Every answer under the same rule, or another page on this host would see by it whether there was an app.
    const said = (body: Response): Answer => ({ body, policy: manifestPolicy })
    const none = () => said(failure('not_found', t.http.notFound, 404))
    const dest = request.headers.get('sec-fetch-dest')
    // Safari says where the page is that asks. An app has no origin, and says `null` in so many letters.
    const from = request.headers.get('origin')
    const asked = (dest === null || dest === 'manifest') && (from === null || from === origin)
    if (!asked || !mayInstall(place) || who.trial) return none()
    const made = (app: Standing | null) => app && appManifest(app, place, dest === null)
    let found: string | null
    if (place.at.kind === 'link') {
      const spent = await deps.guestBudget.spend(who.address, () => made(web.atLink(place)))
      if (!spent.ok) return said(slow(spent.retryAfterMs))
      found = spent.value
    } else {
      const person = who.login()
      found = person && made(web.at(person, place))
    }
    if (!found) return none()
    const headers = { 'content-type': 'application/manifest+json', 'cache-control': 'private, no-store' }
    return said(new Response(found, { headers }))
  }

  /** What a chat is told of a link to an app, which it asks for like anybody who has the link. */
  function sharedOf(app: Standing, place: AppPlace, origin: string): Shared | null {
    if (place.at.kind !== 'link') return null
    const url = `${origin}${pathOf(place)}`
    const { mark, mime } = apps.covers.look(app.cover)
    // Chats keep a picture for long, by its address: another cover has another one.
    const picture = { url: `${url}${coverAddress}?v=${mark}`, mime, ...coverSize }
    return { title: app.title, line: app.cover.wish?.line ?? t.shared, url, picture }
  }

  /**
   * That picture. It goes by the link each time it is asked for, and to everybody else it is as if there were no
   * app. Visitors are charged for looking the link up and not for the drawing: a link has one cover at a time,
   * which is drawn once for all who ask and then kept (apps/covers.ts).
   */
  async function cover({ place, who }: Ask): Promise<Answer> {
    if (place.at.kind !== 'link' || who.trial) return nothing()
    const spent = await deps.guestBudget.spend(who.address, () => web.atLink(place))
    if (!spent.ok) return inert(slow(spent.retryAfterMs))
    const app = spent.value
    if (!app) return nothing()
    const bytes = await apps.covers.get(app.cover)
    // Asked again: the drawing took its time, and the link may have been closed meanwhile.
    if (!web.atLink(place)) return nothing()
    if (!bytes) return inert(failure('busy', t.issues.noCover, 503))
    const headers = { 'content-type': apps.covers.look(app.cover).mime, 'cache-control': 'private, no-store' }
    return inert(new Response(new Uint8Array(bytes), { headers }))
  }

  /** The app's own page. */
  function itself(
    app: Standing,
    place: AppPlace,
    ground: Ground,
    opened: NonNullable<ReturnType<AppPages['open']>>,
    look: Standing['look'] = app.look,
  ): Answer {
    const at = (file: string) => `${ground.base}${own}p/${opened.program}/${file}`
    const built = (kind: string) => app.files().filter((f) => new RegExp(`^app-[A-Z0-9]+\\.${kind}$`).test(f))
    const dev = place.at.kind === 'dev'
    const nonce = dev ? randomBytes(16).toString('base64url') : null
    const page = appPage({
      title: app.title,
      styles: dev ? [] : built('css').map(at),
      scripts: (dev ? devStart : built('js')).map(at),
      nonce,
      meta: { ...opened.keys, base: ground.base, now: pages.now() },
      shared: sharedOf(app, place, ground.origin),
      look: look && { ...look, icon: appDrawing(app.icon) },
    })
    const policy = appPolicy(ground, app.sites, deps.siteHosts(), nonce ?? undefined)
    return { body: html(page, 200), policy, build: app.build }
  }

  /** Whether the server in the project's terminal is there, and is for this app and not another. */
  async function runs(app: Standing, base: string, quit: AbortSignal): Promise<boolean> {
    const said = await deps.dev.get(app.projectId, `${base}${devStart[1]}`, '*/*', quit)
    return typeof said === 'object' && said?.status === 200
  }
  async function lookNow(app: Standing, base: string, quit: AbortSignal) {
    const said = await deps.dev.get(app.projectId, `${base}${devManifest}`, 'application/json', quit)
    return workingLook(app.nodeId, typeof said === 'object' && said?.status === 200 ? said.body : null)
  }
  /** For what servers in development said and browsers have not read yet. */
  const devRoom = createRoom(devLimits.room)
  const refused = {
    too_large: ['devTooLarge', 413],
    busy: ['devBusy', 503],
  } as const satisfies Record<Unsaid, readonly [keyof typeof t.page, number]>

  /** A module, a style or a picture from the server in development, or its updates. */
  async function fromDev({ request, url, place, who }: Ask, app: Standing, key: string): Promise<Response> {
    const missing = failure('not_found', t.http.notFound, 404)
    const base = pathOf(place)
    const keyed = `${base}${own}p/${key}/`
    // As it was asked, since what Vite calls a file may hold anything.
    const path = `${base}${url.pathname.slice(keyed.length)}${url.search}`
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const protocol = request.headers.get('sec-websocket-protocol')
      const { upgrade } = who
      if (!upgrade || !isDevProtocol(protocol)) return missing
      const handler = await openDevLive(
        (sink) => deps.dev.listen(app.projectId, path, protocol, sink),
        () => pages.program(key, place, web, null) !== null,
      )
      if (!handler) return missing
      if (upgrade(handler, protocol)) return new Response(null)
      handler.close()
      return failure('invalid', text.errors.invalid, 426)
    }
    const said = await deps.dev.get(app.projectId, path, request.headers.get('accept') ?? '*/*', request.signal)
    // Asked again: the answer took its time, and access may have been taken back meanwhile.
    if (!said || !pages.program(key, place, web, null)) return missing
    const unsaid = (why: Unsaid) => failure(why, t.page[refused[why][0]], refused[why][1])
    if (typeof said === 'string') return unsaid(said)
    const page = forPage(said, base, keyed)
    if (!page) return unsaid('too_large')
    // Where a redirect leads is the project's word, and is not passed on.
    const passed = said.status === 200 || (said.status >= 400 && said.status < 600)
    const status = passed ? said.status : 502
    const keep = said.lasting ? 'private, max-age=31536000, immutable' : 'no-store'
    const headers = { 'content-type': page.type, 'cache-control': keep }
    if (request.method === 'HEAD') return new Response(null, { status, headers })
    const back = devRoom.take(app.projectId, page.body.length)
    if (!back) return unsaid('busy')
    return new Response(inPieces(page.body, back, devLimits.quietMs), { status, headers })
  }

  /** What a visitor's page asks for: counted by the time it takes, once all of it is here. */
  async function visitorService(ask: Ask): Promise<FileAnswer> {
    const taken = await withinBodyLimit(ask.request, bodyLimits.visitor)
    if (taken instanceof Response) return taken
    const body = taken.body && (await taken.arrayBuffer().catch(() => null))
    const { url, method, headers, signal } = taken
    const request = new Request(url, { method, headers, signal, ...(body ? { body } : {}) })
    const spent = await deps.guestBudget.spend(ask.who.address, () => service({ ...ask, request }))
    return spent.ok ? spent.value : slow(spent.retryAfterMs)
  }
  function slow(ms: number): Response {
    const res = failure('not_allowed', t.access.slow, 429)
    res.headers.set('retry-after', String(Math.max(1, Math.ceil(ms / 1000))))
    return res
  }

  /** What the page asks for once it is open. */
  async function service(ask: Ask): Promise<FileAnswer> {
    const { request, place, path } = ask
    const { trial } = ask.who
    const refused = () => failure('unauthenticated', text.errors.unauthenticated, 401)
    const get = request.method === 'GET' || request.method === 'HEAD'
    const [what = '', ...more] = path.slice(own.length).split('/')

    if (get && what === 'p') {
      const [key = '', ...name] = more
      const visit = pages.program(key, place, web, trial)
      if (visit && place.at.kind === 'dev') return fromDev(ask, visit.app, key)
      const file = visit?.app.file(decoded(name.join('/')))
      if (!file) return failure('not_found', t.http.notFound, 404)
      return new Response(Bun.file(file), {
        headers: {
          'content-type': types[file.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream',
          // The name has the content's hash in it, and the key is the same for as long as the login.
          'cache-control': 'private, max-age=31536000, immutable',
        },
      })
    }
    if (get && what === 'file') {
      const [page = '', until = '', mac = '', id = '', version = '', extra] = more
      const file = FileIdSchema.safeParse(id)
      if (!file.success || extra !== undefined || !/^\d{1,15}$/.test(until) || !/^\d{1,9}$/.test(version)) {
        return fileNotFound()
      }
      const wanted = { page, until: Number(until), mac, file: file.data, version: Number(version) }
      const visit = pages.file(wanted, place, web, trial)
      if (!visit) return fileNotFound()
      const project = visit.by === 'visitor' ? visit.visitor.project : visit.app.projectId
      const asker = visit.by === 'visitor' ? `visitor:${project}` : principalOf(visit.session.actor)
      /** Everything is asked again: the signature, the login and who may see the file. */
      const find = () => {
        const now = pages.file(wanted, place, web, trial)
        if (!now) return null
        return now.by === 'visitor'
          ? deps.files.serveVisitor(now.visitor, file.data, wanted.version)
          : // Version 0 is the current one: a cell of a database names a file and no version.
            deps.files.serve(now.session, now.app.projectId, file.data, wanted.version || null)
      }
      return fileAnswer(request, find, { pictures: deps.pictures, project, asker, holds: true })
    }

    if (get && what === 'map') {
      const [page = '', until = '', mac = '', name = '', extra] = more
      if (extra !== undefined || !/^\d{1,15}$/.test(until)) return fileNotFound()
      const visit = pages.map({ page, until: Number(until), mac, name }, place, web, trial)
      const area = visit && declaredMap(visit.app, name)
      const found = area && deps.maps.file(visit.app.projectId, area)
      if (!found) return fileNotFound()
      const res = fileResponse(request, found, { inline: false, link: false })
      // A reader of pieces has to see that the file was replaced between two of them.
      res.headers.set('access-control-expose-headers', 'etag')
      return res
    }

    const asking = await askingOf(request)
    if (asking instanceof Response) return asking
    const { token, said } = asking
    /** A question that has its token in the body can only be a POST. */
    const asks = get || said !== null
    if (request.method === 'POST' && what === 'renew') {
      const keys = pages.renew(token, place, web, trial)
      return keys ? json(JSON.stringify({ ok: true, value: keys })) : refused()
    }
    const visit = pages.read(token, place, web, trial)
    if (!visit) return refused()
    const { app } = visit
    if (asks && what === 'me') {
      const nobody = { id: null, name: null, preview: false, canWrite: false }
      const value = visit.by === 'member' ? web.me(visit.session, app, place.at.kind !== 'live') : nobody
      return json(JSON.stringify({ ok: true, value }))
    }
    if (asks && what === 'map-state') {
      const area = declaredMap(app, more.join('/'))
      if (!area) return failure('not_found', text.apps.maps.undeclared, 404)
      return json(JSON.stringify({ ok: true, value: deps.maps.state(app.projectId, area) }))
    }
    if (request.method === 'PUT' && what === 'uploads' && visit.by === 'member') {
      // A preview is refused further on, in the words everybody gets.
      if (trial?.mayWrite() === false && place.at.kind === 'live') return failure('not_allowed', t.rules.held, 409)
      return uploads.append(visit.session, request, { projectId: app.projectId, uploadId: more.join('/') })
    }
    if (request.method !== 'POST' || (what !== 'api' && what !== 'error')) {
      return failure('not_found', t.http.notFound, 404)
    }
    const taken = said ?? (await withinBodyLimit(request, what === 'error' ? bodyLimits.error : bodyLimits.api))
    if (taken instanceof Response) return taken
    let body: unknown = null
    try {
      body = typeof taken === 'string' ? JSON.parse(taken) : await taken.json()
    } catch {
      // Not JSON: the action says what it wants instead.
    }
    if (what === 'error') {
      const e = errorBody.safeParse(body)
      // A visitor writes nothing, and what they say went wrong could be anything. An agent reads the console
      // instead, and what is being written is not the build these are kept for.
      if (e.success && visit.by === 'member' && !trial && place.at.kind !== 'dev') app.report(e.data)
      return json(JSON.stringify({ ok: true, value: null }))
    }
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body : null
    const input = fields && { ...fields, projectId: app.projectId }
    const name = more.join('/')
    const def = deps.registry.byName(name)
    if (visit.by === 'visitor') {
      const outcome = await deps.visitorInvoke(name, visit.visitor, input)
      const sent = deps.guestBudget.carry(ask.who.address, renderOutcome(outcome))
      return sent.ok ? json(sent.body, statusOf(outcome)) : slow(sent.retryAfterMs)
    }
    const outcome = await act(def?.app ? def : null, visit.session, input, trial !== null)
    return json(renderOutcome(outcome), statusOf(outcome))
  }

  /**
   * The page around an app leaves for the document of a row. It is read as the app would read it, so it has to
   * be in a database this version declares and be the person's to see. Anything else answers with nothing,
   * which leaves the browser on the page it is on.
   */
  async function rowDoc({ request, url, place, who }: Ask): Promise<Answer> {
    const blank = inert(new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }))
    // Only the frame's own top-level navigation reads this. This route runs before the cross-site guard
    // below and reads the login cookie, so a cross-site no-cors or image request (which WebKit sends with
    // that cookie) must be turned away here, or its 303-vs-204 answer tells the other site whether a node
    // exists and is the signed-in person's to see. A real navigation sends sec-fetch-mode: navigate.
    const mode = request.headers.get('sec-fetch-mode')
    if (mode !== null && mode !== 'navigate') return blank
    const nodeId = url.searchParams.get('id') ?? ''
    const person = who.login()
    const app = person && web.at(person, place)
    const session = person && pages.once(person, place, web.at)
    const def = deps.registry.byName('doc.read')
    if (!app || !session || !def) return blank
    const found = await deps.invoke(def, session, { projectId: app.projectId, nodeId })
    if (!found.ok || !(found.value && typeof found.value === 'object' && 'row' in found.value)) return blank
    const location = `/p/${app.projectId}/n/${encodeURIComponent(nodeId)}`
    return inert(new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } }))
  }

  async function act(
    def: ActionDef | null,
    session: Session,
    input: Readonly<Record<string, unknown>> | null,
    /** An agent tries the app out. */
    tried: boolean,
  ): Promise<Outcome<unknown>> {
    if (!def) return { ok: false, error: { ...notFound, message: t.http.notFound } }
    if (!tried || !mutates(def)) return deps.invoke(def, session, input)
    return deps.invoke(def, session, input && { ...input, reason: t.trying })
  }

  /** To an app's page every address is a stranger's. Any page may read these, and none can without a token. */
  function shared(res: Response): Response {
    res.headers.set('access-control-allow-origin', '*')
    return res
  }

  async function answer(request: Request, origin: string, who: Who): Promise<Answer> {
    const url = new URL(request.url)
    const get = request.method === 'GET' || request.method === 'HEAD'
    // A worker's script would answer for the whole path, long after the version it came with is gone.
    if (request.headers.has('service-worker')) return nothing()
    const file = fixed[url.pathname]
    if (get && file) {
      const headers = { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-cache' }
      const asked = url.searchParams.get('l')
      return inert(new Response(inLanguage(isLanguage(asked) ? asked : currentLanguage(), file[0]), { headers }))
    }
    const asked = placeAt(url.pathname)
    if (!asked) return get && !/\.[a-z0-9]+$/i.test(url.pathname) ? missing(request, origin, url, who) : nothing()
    const { place, rest } = asked
    if (rest === null) {
      const location = `${pathOf(place)}${url.search}`
      return inert(new Response(null, { status: 308, headers: { location, 'cache-control': 'no-store' } }))
    }
    const ask = { request, url, place, path: rest, origin, who }
    // Reserved for the app's server (decision 26), whether or not it has one.
    if (rest === 'api' || rest.startsWith('api/')) return server(ask)
    // An agent's tab has no WebSocket of the page's own (actions/browser-apps.ts), and opens what was built.
    if (place.at.kind === 'dev' && who.trial) return missing(request, origin, url, who)
    if (!rest.startsWith(own)) return get ? document(ask) : nothing()
    if (get && rest === manifestFile) return manifest(ask)
    if (get && rest === coverAddress) return cover(ask)
    if (get && rest === openDocFile && place.at.kind !== 'link' && !who.trial) return rowDoc(ask)
    if (get && rest === openFile) {
      const dest = request.headers.get('sec-fetch-dest')
      const page = (dest === null || dest === 'document') && mayInstall(place) && !who.trial
      return page ? document({ ...ask, path: '' }, true) : nothing()
    }
    if (request.method === 'OPTIONS') {
      const headers = {
        'access-control-allow-methods': 'GET, POST, PUT',
        'access-control-allow-headers': 'authorization, content-type, range',
        'access-control-max-age': '600',
      }
      return inert(shared(new Response(null, { status: 204, headers })))
    }
    // Aina's own pages have no business with an app's parts: one could be made to run an app's script.
    const site = request.headers.get('sec-fetch-site')
    if (site === 'same-origin' || site === 'same-site') return nothing()
    const from = request.headers.get('origin')
    if (from !== null && from !== 'null') return inert(failure('bad_origin', t.http.badOrigin, 403))
    return inert(shared(await answered(await (place.at.kind === 'link' ? visitorService(ask) : service(ask)))))
  }

  /**
   * A request to the app's server. Every answer goes out with the words the app's page is held by, so
   * nothing it says can run with Aina's own origin, and a page with no origin of its own can still show it.
   */
  async function server({ request, url, place, path, origin, who }: Ask): Promise<Answer> {
    const app = appPolicy({ origin, base: pathOf(place) }, [], deps.siteHosts())
    const held = (body: Response): Answer => ({
      body,
      policy: { ...inertPolicy, 'content-security-policy': app['content-security-policy'] ?? '' },
    })
    if (request.method === 'OPTIONS') {
      const headers = {
        'access-control-allow-methods': backendMethods.join(', '),
        'access-control-allow-headers': request.headers.get('access-control-request-headers') ?? 'authorization',
        'access-control-max-age': '600',
      }
      return held(shared(new Response(null, { status: 204, headers })))
    }
    const site = request.headers.get('sec-fetch-site')
    if (site === 'same-origin' || site === 'same-site') return nothing()
    const from = request.headers.get('origin')
    if (from !== null && from !== 'null') return held(platformFailure('bad_origin', t.http.badOrigin, 403))
    return held(shared(await backend({ request, url, place, path, trial: who.trial })))
  }

  /** An address no app could have is answered like one that nobody has. */
  const missing = (request: Request, origin: string, url: URL, who: Who) =>
    document({ request, url, place: { label: '', at: { kind: 'live' } }, path: '', origin, who })

  async function sent(
    request: Request,
    origin: string,
    who: Who,
  ): Promise<{ response: Response; build: Build | null }> {
    const { body, policy, build } = await answer(request, origin, who).catch((e): Answer => {
      console.error('apps: a request failed', e)
      return inert(failure('internal', text.errors.internal, 500))
    })
    for (const [name, value] of Object.entries(policy)) body.headers.set(name, value)
    return { response: body, build: build ?? null }
  }

  return {
    /** `origin`: the one of Aina's own that this browser has it open at. */
    handle: async (request: Request, origin: string, who: Omit<Who, 'trial'>): Promise<Response> =>
      (await sent(request, origin, { ...who, trial: null })).response,

    /**
     * A request to the app's server for an agent that has no browser there (actions/app-calls.ts): a page is
     * opened for it, asked from once, and forgotten. It goes the same way as any page's request.
     */
    async call(
      { session, place, gone, ...tab }: Parameters<CallSite>[0],
      ask: Parameters<CallSite>[1],
      take: Parameters<CallSite>[2],
    ) {
      const now = session()
      const app = now && web.at(now, place)
      const opened = app && pages.open(now, place, app, { ...tab, session })
      if (!opened) return null
      try {
        const origin = deps.siteUrl()
        const headers = new Headers([['authorization', `Bearer ${opened.keys.token}`]])
        for (const [name, value] of ask.headers) headers.set(name, value)
        const url = `${origin}${pathOf(place)}${ask.path}`
        const request = new Request(url, { method: ask.method, headers, body: ask.body, signal: gone })
        const who = { login: () => null, address: null, upgrade: null, trial: { ...tab, session } }
        return await take((await sent(request, origin, who)).response)
      } finally {
        pages.forgetTab(tab.ticket)
      }
    },

    /** `scheduled()` of the app's server for the same agent (actions/app-calls.ts). */
    async tick({ session, place, gone: _, ...tab }: Parameters<TickSite>[0], at: Parameters<TickSite>[1]) {
      const now = session()
      const app = now && web.at(now, place)
      const opened = app && pages.open(now, place, app, { ...tab, session })
      if (!opened) return null
      try {
        const trial = { ...tab, session }
        const caller = pages.serverCaller(opened.keys.token, place, trial)
        return caller && (await deps.backends.scheduled({ caller, place, trial, at }))
      } finally {
        pages.forgetTab(tab.ticket)
      }
    },

    /**
     * The same addresses for an agent that tries the app out in its browser (docs/decisions/17): nobody logs
     * in, because aina itself says which agent the tab belongs to. `session` gives null: it may no longer. A tab is
     * for one of the app's addresses, so the one with the live version opens no preview under it. `gone`: its page
     * is, as when a person's browser breaks a request off.
     */
    async tryOut(
      { session, place, gone, ...tab }: Parameters<AppTabDeps['tryOut']>[0],
      asked: {
        readonly method: string
        readonly path: string
        readonly headers: readonly (readonly [string, string])[]
      },
      body: Buffer,
    ): Promise<{ response: Response; build: Build | null }> {
      const url = URL.parse(`${deps.siteUrl()}${asked.path}`)
      const own = url !== null && isAppAddress(`${deps.siteUrl()}${pathOf(place)}`, url.href)
      const mine = own ? session : () => null
      const { method } = asked
      const request = new Request(url?.href ?? deps.siteUrl(), {
        method,
        signal: gone,
        headers: asked.headers.map(([name, value]): [string, string] => [name, value]),
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: new Uint8Array(body) }),
      })
      return sent(request, deps.siteUrl(), {
        ...{ login: mine, address: null, upgrade: null },
        trial: { ...tab, session: mine },
      })
    },

    /** Whether the page in such a tab may ask that site: by the same list its own header is made of, as it is now. */
    reaches({ session, place }: Parameters<AppTabDeps['reaches']>[0], origin: string): boolean {
      const now = session()
      const app = now && web.at(now, place)
      return !!app && outsideOrigins(app.sites, deps.siteHosts()).includes(origin)
    },

    /** What went wrong before the app was even asked, on its way out under /app/ all the same. */
    sealed(body: Response): Response {
      for (const [name, value] of Object.entries(inertPolicy)) body.headers.set(name, value)
      return body
    },
  }
}
export type AppSite = ReturnType<typeof createAppSite>
