import { createHmac, timingSafeEqual } from 'node:crypto'
import { mintSession, type Session, type Stop } from '../core/actor'
import { type AppPlace, pathOf } from '../core/app-places'
import type { AppScope, ServerCaller, VisitorScope } from '../core/apps'
import type { BuildId, LoginId, NodeId, ProjectId, UserId } from '../core/ids'
import { type AppVisitor, mintVisitor } from '../core/visitor'
import type { AinaDb } from '../store/aina-db'
import { randomSecret, sessionOfLogin } from './logins'

const minute = 60_000
export const pageLimits = {
  /** How long a page's token works before the page has to change it. */
  tokenMs: 15 * minute,
  /** The token before still works this long after a change: requests cross, and answers get lost. */
  graceMs: minute / 2,
  /** A page that asked for nothing for this long loads again instead. */
  idleMs: 12 * 60 * minute,
  /**
   * What a page in development was given ends this long after it was opened, used or not: the project's own
   * programs can read it there. The page loads again and has new ones.
   */
  devMs: 2 * 60 * minute,
  /** The furthest ahead a page may date the address of a file. */
  fileMs: 60 * minute,
  /** Pages and program keys kept for one login, or for one app's link. The oldest go first. */
  perLogin: 200,
  perLink: 2000,
  /** Visitors looking at one app through its link at once: pages that asked for something this recently. */
  visitors: 100,
  presentMs: 2 * minute,
} as const

/** Whose page it is: a login at Aina, one tab of an agent's browser, or whoever came with an app's link, which its `base` holds. */
type Holder =
  | { readonly kind: 'login'; readonly loginId: LoginId; readonly userId: UserId }
  | { readonly kind: 'tab'; readonly ticket: string }
  | { readonly kind: 'link' }
/**
 * A tab in which an agent tries the app out (actions/browser-apps.ts), and the agent as it is whenever that is
 * asked, or null once it may no longer. A request to an app's server takes long enough for it to change.
 * Only aina itself says that a request comes from one, so what a tab's page was given is worth nothing over
 * HTTP, and nothing in another tab.
 */
export type Tab = {
  readonly ticket: string
  readonly session: () => Session | null
  /** False while a person is in control of the tab, or paused it. */
  readonly mayWrite: () => boolean
  /** While a person is in control of it: what its page sends may be what they type, and the answers are theirs. */
  readonly byPerson: () => boolean
}
type Resolved<S = AppScope> = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly build: { readonly id: BuildId }
  /** The outside sites its pages may reach now. */
  readonly sites: readonly string[]
  readonly scope: S
}
/** What the platform knows about the app at a place at this moment. null: nothing they may open. */
export type Resolve<A, V> = {
  at(session: Session, place: AppPlace): A | null
  atLink(place: AppPlace): V | null
}
export type AppVisit<A, V> =
  | { readonly by: 'member'; readonly session: Session; readonly app: A }
  | { readonly by: 'visitor'; readonly visitor: AppVisitor; readonly app: V }

/**
 * `build` null: whatever is there, as at the address of an app in development. `sites`: what the page's
 * headers let it reach. Once one of them is taken back the page is refused, and loads again without it.
 */
type Held = {
  readonly holder: Holder
  readonly base: string
  readonly build: BuildId | null
  readonly sites: readonly string[]
}
const stillReaches = (held: Held, app: { readonly sites: readonly string[] }) =>
  held.sites.every((site) => app.sites.includes(site))
type Page = Held & {
  readonly id: string
  /** Signs the addresses of files. The page has it too, so an address costs no request. */
  readonly fileKey: string
  token: string
  spent: string[]
  changedAt: number
  expiresAt: number
  usedAt: number
  readonly endsAt: number
}

/** What an app's page is given to work with. */
export type PageKeys = {
  readonly page: string
  readonly token: string
  readonly expiresIn: number
  readonly fileKey: string
}

/** An address of one file: who may read it is the page's business, which file and until when is signed. */
export const fileSignature = (fileKey: string, file: string, version: number, until: number) =>
  createHmac('sha256', fileKey).update(`${file}/${version}/${until}`).digest('base64url')
/** The address of one map the version declares, by its name there. */
export const mapSignature = (fileKey: string, name: string, until: number) =>
  createHmac('sha256', fileKey).update(`map ${name}/${until}`).digest('base64url')
/** The address of one GET of the app's server: which path and query, and until when (sdk/src/host.ts). */
export const apiSignature = (fileKey: string, path: string, until: number) =>
  createHmac('sha256', fileKey).update(`api ${path}/${until}`).digest('base64url')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * How a person's login at Aina, or an app's link, becomes what an app's page can do. The page has no
 * origin, so no cookie is its own: opening it gives it a token that is good for this login or link, this
 * address and this build, for a short while. Nothing is written down, so a restart ends them all and the pages load again.
 *
 * Every use asks everything again: whether the login or the link stands, whether they may still open
 * the app, and whether this build is still the one at this address.
 */
export function createAppPages(aina: AinaDb, now: () => Date) {
  const time = () => now().getTime()
  const pages = new Map<string, Page>()
  const byToken = new Map<string, Page>()
  const programs = new Map<string, Held>()

  function theSame({ holder: a, base }: Held, { holder: b, base: other }: Held): boolean {
    if (a.kind === 'login') return b.kind === 'login' && a.loginId === b.loginId
    if (a.kind === 'tab') return b.kind === 'tab' && a.ticket === b.ticket
    return b.kind === 'link' && base === other
  }

  const drop = (page: Page) => {
    pages.delete(page.id)
    for (const t of [page.token, ...page.spent]) byToken.delete(t)
  }
  /** Maps keep the order things were put in, so the first ones are the oldest. */
  function tidy(held: Held) {
    const most = held.holder.kind === 'link' ? pageLimits.perLink : pageLimits.perLogin
    const mine: Page[] = []
    for (const p of pages.values()) {
      if (time() - p.usedAt > pageLimits.idleMs) drop(p)
      else if (theSame(held, p)) mine.push(p)
    }
    for (const p of mine.slice(0, Math.max(0, mine.length - most + 1))) drop(p)
    const keys = [...programs].filter(([, p]) => theSame(held, p)).map(([key]) => key)
    for (const key of keys.slice(0, Math.max(0, keys.length - most))) programs.delete(key)
  }

  /** null: the login ended, or this is asked from somewhere else than where the keys were given. */
  function memberOf(holder: Exclude<Holder, { kind: 'link' }>, tab: Tab | null): Session | null {
    if (holder.kind === 'tab') return tab?.ticket === holder.ticket ? tab.session() : null
    const login = tab ? undefined : aina.loginsOf(holder.userId).find((l) => l.id === holder.loginId)
    return login ? sessionOfLogin(aina, login, { kind: 'web' }, now()) : null
  }

  /** What has come of the session of `holder` since. */
  const stopOf = (holder: Exclude<Holder, { kind: 'link' }>, tab: Tab | null): Stop | null =>
    memberOf(holder, tab) === null ? 'ended' : tab?.mayWrite() === false ? 'held' : null

  function visit<A extends Resolved, V extends Resolved<VisitorScope>>(
    held: Held,
    place: AppPlace,
    resolve: Resolve<A, V>,
    tab: Tab | null,
  ): AppVisit<A, V> | null {
    if (held.base !== pathOf(place)) return null
    if (held.holder.kind === 'link') {
      const app = place.at.kind === 'link' && !tab ? resolve.atLink(place) : null
      if (!app || place.at.kind !== 'link' || app.build.id !== held.build || !stillReaches(held, app)) return null
      const { projectId: project, nodeId, scope } = app
      const visitor = mintVisitor<AppVisitor>({ kind: 'app', project, nodeId, link: place.at.link, scope })
      return { by: 'visitor', visitor, app }
    }
    const { holder } = held
    const who = memberOf(holder, tab)
    const app = who && resolve.at(who, place)
    if (!who || !app || (held.build !== null && app.build.id !== held.build) || !stillReaches(held, app)) return null
    // What a person began before they logged out is still done, as in Aina itself.
    const stopped = tab ? () => stopOf(holder, tab) : undefined
    const session = mintSession(who.actor, { kind: 'app', appId: app.nodeId }, app.scope, stopped)
    return { by: 'member', session, app }
  }

  /** The app as this person opens it, for one thing asked of Aina about it, with no page of the app's. */
  function once<A extends Resolved>(
    person: Session,
    place: AppPlace,
    at: (who: Session, place: AppPlace) => A | null,
  ): Session | null {
    const app = at(person, place)
    return app && mintSession(person.actor, { kind: 'app', appId: app.nodeId }, app.scope)
  }

  function caller(page: Page, place: AppPlace, tab: Tab | null): ServerCaller | null {
    const { holder, build, base } = page
    // A page in development was made of no version: actions/backends.ts says which program there is now.
    if (holder.kind === 'link' || (build === null && place.at.kind !== 'dev') || base !== pathOf(place)) return null
    if (!memberOf(holder, tab)) return null
    page.usedAt = time()
    return {
      build: build ?? ('' as BuildId),
      from: holder.kind === 'login' ? `login ${holder.loginId}` : `tab ${holder.ticket}`,
      enter(resolve, broken) {
        const who = memberOf(holder, tab)
        const app = who && resolve(who)
        if (!who || !app) return null
        const stopped = () => broken?.() ?? stopOf(holder, tab)
        return { app, session: mintSession(who.actor, { kind: 'app', appId: app.nodeId }, app.scope, stopped) }
      },
    }
  }

  /** Whoever's page made an address that is signed with its key, if it still holds. */
  function signed<A extends Resolved, V extends Resolved<VisitorScope>>(
    at: { page: string; until: number; mac: string },
    signs: (fileKey: string) => string,
    place: AppPlace,
    resolve: Resolve<A, V>,
    tab: Tab | null,
  ): AppVisit<A, V> | null {
    const page = pages.get(at.page)
    if (!page || time() >= at.until || at.until > time() + pageLimits.fileMs) return null
    if (!same(at.mac, signs(page.fileKey))) return null
    if (time() - page.usedAt > pageLimits.idleMs || time() >= page.endsAt) return null
    return visit(page, place, resolve, tab)
  }

  function hold(held: Held, lastsMs = Number.POSITIVE_INFINITY): { keys: PageKeys; program: string } {
    tidy(held)
    const page: Page = {
      ...held,
      id: randomSecret(),
      fileKey: randomSecret(),
      token: randomSecret(),
      spent: [],
      changedAt: time(),
      expiresAt: time() + pageLimits.tokenMs,
      usedAt: time(),
      endsAt: time() + lastsMs,
    }
    pages.set(page.id, page)
    byToken.set(page.token, page)
    // The same key every time, so a browser that has the files does not load them again.
    const had = [...programs].find(
      ([, p]) =>
        theSame(held, p) && p.base === held.base && p.build === held.build && String(p.sites) === String(held.sites),
    )
    const program = had?.[0] ?? randomSecret()
    programs.set(program, held)
    return { keys: keysOf(page), program }
  }

  const current = (page: Page, token: string) =>
    page.token === token || (page.spent.at(-1) === token && time() - page.changedAt < pageLimits.graceMs)
  const keysOf = (p: Page): PageKeys => ({
    page: p.id,
    token: p.token,
    expiresIn: p.expiresAt - time(),
    fileKey: p.fileKey,
  })

  return {
    now: time,
    once,

    /** A page of the app is about to be sent to them. null: only a person's own login opens apps, or an agent's tab. */
    open(
      { actor, via }: Session,
      place: AppPlace,
      app: Pick<Resolved, 'build' | 'sites'>,
      tab: Tab | null,
    ): { keys: PageKeys; program: string } | null {
      const base = pathOf(place)
      const build = place.at.kind === 'dev' ? null : app.build.id
      const { sites } = app
      if (tab) return hold({ holder: { kind: 'tab', ticket: tab.ticket }, base, build, sites })
      if (actor.kind !== 'human' || via.kind !== 'web') return null
      const holder = { kind: 'login', loginId: actor.loginId, userId: actor.userId } as const
      return hold({ holder, base, build, sites }, place.at.kind === 'dev' ? pageLimits.devMs : undefined)
    },

    /** The same for whoever has the link. null: as many as there may be are looking already. */
    openLink(place: AppPlace, app: Pick<Resolved, 'build' | 'sites'>): { keys: PageKeys; program: string } | null {
      const held: Held = { holder: { kind: 'link' }, base: pathOf(place), build: app.build.id, sites: app.sites }
      let present = 0
      for (const p of pages.values()) if (theSame(held, p) && time() - p.usedAt < pageLimits.presentMs) present++
      return present < pageLimits.visitors ? hold(held) : null
    },

    /** Ends the pages of a tab that is gone for good. */
    forgetTab(ticket: string): void {
      const theirs = (p: Held) => p.holder.kind === 'tab' && p.holder.ticket === ticket
      for (const page of pages.values()) if (theirs(page)) drop(page)
      for (const [key, held] of programs) if (theirs(held)) programs.delete(key)
    },

    /** A request to the app's server with the page's token. null: no such page, or not a person's or an agent's. */
    serverCaller(token: string, place: AppPlace, tab: Tab | null): ServerCaller | null {
      const page = byToken.get(token)
      if (!page || !current(page, token) || time() >= Math.min(page.expiresAt, page.endsAt)) return null
      return caller(page, place, tab)
    },

    /** The same by the signed address of a GET, which is what a picture can use. */
    signedCaller(
      at: { page: string; until: number; mac: string; path: string },
      place: AppPlace,
      tab: Tab | null,
    ): ServerCaller | null {
      const page = pages.get(at.page)
      if (!page || time() >= at.until || at.until > time() + pageLimits.fileMs) return null
      if (!same(at.mac, apiSignature(page.fileKey, at.path, at.until))) return null
      if (time() - page.usedAt > pageLimits.idleMs || time() >= page.endsAt) return null
      return caller(page, place, tab)
    },

    /** The token a page sends with a request → their Session narrowed to this app, or a visitor. */
    read<A extends Resolved, V extends Resolved<VisitorScope>>(
      token: string,
      place: AppPlace,
      resolve: Resolve<A, V>,
      tab: Tab | null,
    ): AppVisit<A, V> | null {
      const page = byToken.get(token)
      if (!page || !current(page, token) || time() >= Math.min(page.expiresAt, page.endsAt)) return null
      const found = visit(page, place, resolve, tab)
      if (found) page.usedAt = time()
      return found
    },

    /**
     * A new token for the page's present one, which may have run out while the computer slept. One that was
     * changed before is in someone else's hands or was, and nobody can tell which: the page ends.
     */
    renew<A extends Resolved, V extends Resolved<VisitorScope>>(
      token: string,
      place: AppPlace,
      resolve: Resolve<A, V>,
      tab: Tab | null,
    ): PageKeys | null {
      const page = byToken.get(token)
      if (!page) return null
      if (!current(page, token) || time() - page.usedAt > pageLimits.idleMs || time() >= page.endsAt) {
        drop(page)
        return null
      }
      if (!visit(page, place, resolve, tab)) return null
      if (page.token !== token) return keysOf(page)
      page.spent.push(page.token)
      for (const old of page.spent.splice(0, Math.max(0, page.spent.length - 20))) byToken.delete(old)
      page.token = randomSecret()
      page.changedAt = page.usedAt = time()
      page.expiresAt = time() + pageLimits.tokenMs
      byToken.set(page.token, page)
      return keysOf(page)
    },

    /** The key in the address of the app's own files. */
    program<A extends Resolved, V extends Resolved<VisitorScope>>(
      key: string,
      place: AppPlace,
      resolve: Resolve<A, V>,
      tab: Tab | null,
    ): AppVisit<A, V> | null {
      const held = programs.get(key)
      return held ? visit(held, place, resolve, tab) : null
    },

    /** The signed address of one version of one file in the library. */
    file<A extends Resolved, V extends Resolved<VisitorScope>>(
      at: { page: string; until: number; mac: string; file: string; version: number },
      place: AppPlace,
      resolve: Resolve<A, V>,
      tab: Tab | null,
    ): AppVisit<A, V> | null {
      const signs = (fileKey: string) => fileSignature(fileKey, at.file, at.version, at.until)
      return signed(at, signs, place, resolve, tab)
    },

    /** The same for a map, by its name. */
    map<A extends Resolved, V extends Resolved<VisitorScope>>(
      at: { page: string; until: number; mac: string; name: string },
      place: AppPlace,
      resolve: Resolve<A, V>,
      tab: Tab | null,
    ): AppVisit<A, V> | null {
      return signed(at, (fileKey) => mapSignature(fileKey, at.name, at.until), place, resolve, tab)
    },
  }
}
export type AppPages = ReturnType<typeof createAppPages>
