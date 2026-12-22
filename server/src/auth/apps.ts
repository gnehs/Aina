import { createHmac, timingSafeEqual } from 'node:crypto'
import { mintSession, type Session } from '../core/actor'
import { type AppPlace, type AppScope, pathOf } from '../core/apps'
import type { BuildId, LoginId, NodeId, UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { randomSecret, sessionOfLogin } from './logins'

const minute = 60_000
export const appPolicy = {
  /** How long a page's token works before the page has to change it. */
  tokenMs: 15 * minute,
  /** The token before still works this long after a change: requests cross, and answers get lost. */
  graceMs: minute / 2,
  /** A page that asked for nothing for this long loads again instead. */
  idleMs: 12 * 60 * minute,
  /** The furthest ahead a page may date the address of a file. */
  fileMs: 60 * minute,
  /** Pages and program keys kept for one login. The oldest go first. */
  perLogin: 200,
} as const

/** Who is at the page: a person by their login, or the agent one tab of its browser belongs to. */
type Visitor =
  | { readonly kind: 'login'; readonly loginId: LoginId; readonly userId: UserId }
  | { readonly kind: 'tab'; readonly ticket: string }
/**
 * A tab in which an agent tries the app out (actions/browser-apps.ts), and the agent as it is right now, or
 * null when it may no longer.
 * Only aina itself says that a request comes from one, so what a tab's page was given is worth nothing over
 * HTTP, and nothing in another tab.
 */
export type Tab = { readonly ticket: string; readonly session: Session | null }
type Resolved = { readonly nodeId: NodeId; readonly build: { readonly id: BuildId }; readonly scope: AppScope }
/** What the platform knows about the app at a place, for one person at this moment. null: nothing they may open. */
export type ResolveApp<A> = (session: Session, place: AppPlace) => A | null
export type AppVisit<A> = { readonly session: Session; readonly app: A }

type Page = {
  readonly id: string
  readonly visitor: Visitor
  readonly base: string
  readonly build: BuildId
  /** Signs the addresses of files. The page has it too, so an address costs no request. */
  readonly fileKey: string
  token: string
  spent: string[]
  changedAt: number
  expiresAt: number
  usedAt: number
}
type Program = { readonly visitor: Visitor; readonly base: string; readonly build: BuildId }

const sameVisitor = (a: Visitor, b: Visitor) =>
  a.kind === 'tab' ? b.kind === 'tab' && a.ticket === b.ticket : b.kind === 'login' && a.loginId === b.loginId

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
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * How a person's login at Aina becomes what an app's page can do. The page has no origin, so no cookie
 * is its own: opening it gives it a token that is good for this login, this address and this build, for
 * a short while. Nothing is written down, so a restart ends them all and the pages load again.
 *
 * Every use asks everything again: whether the login stands, whether they may still open the project,
 * and whether this build is still the one at this address.
 */
export function createAppPages(aina: AinaDb, now: () => Date) {
  const time = () => now().getTime()
  const pages = new Map<string, Page>()
  const byToken = new Map<string, Page>()
  const programs = new Map<string, Program>()

  const drop = (page: Page) => {
    pages.delete(page.id)
    for (const t of [page.token, ...page.spent]) byToken.delete(t)
  }
  /** Maps keep the order things were put in, so the first ones are the oldest. */
  function tidy(visitor: Visitor) {
    const mine: Page[] = []
    for (const p of pages.values()) {
      if (time() - p.usedAt > appPolicy.idleMs) drop(p)
      else if (sameVisitor(p.visitor, visitor)) mine.push(p)
    }
    for (const p of mine.slice(0, Math.max(0, mine.length - appPolicy.perLogin + 1))) drop(p)
    const keys = [...programs].filter(([, p]) => sameVisitor(p.visitor, visitor)).map(([key]) => key)
    for (const key of keys.slice(0, Math.max(0, keys.length - appPolicy.perLogin))) programs.delete(key)
  }

  /** null: the login ended, or this is asked from somewhere else than where the keys were given. */
  function holderOf(visitor: Visitor, tab: Tab | null): Session | null {
    if (visitor.kind === 'tab') return tab?.ticket === visitor.ticket ? tab.session : null
    const login = tab ? undefined : aina.loginsOf(visitor.userId).find((l) => l.id === visitor.loginId)
    return login ? sessionOfLogin(aina, login, { kind: 'web' }, now()) : null
  }
  function visitorOf({ actor, via }: Session, tab: Tab | null): Visitor | null {
    if (tab) return { kind: 'tab', ticket: tab.ticket }
    return actor.kind === 'human' && via.kind === 'web'
      ? { kind: 'login', loginId: actor.loginId, userId: actor.userId }
      : null
  }

  function visit<A extends Resolved>(
    held: { visitor: Visitor; base: string; build: BuildId },
    place: AppPlace,
    resolve: ResolveApp<A>,
    tab: Tab | null,
  ): AppVisit<A> | null {
    if (held.base !== pathOf(place)) return null
    const who = holderOf(held.visitor, tab)
    const app = who && resolve(who, place)
    if (!who || !app || app.build.id !== held.build) return null
    return { session: mintSession(who.actor, { kind: 'app', appId: app.nodeId }, app.scope), app }
  }

  const current = (page: Page, token: string) =>
    page.token === token || (page.spent.at(-1) === token && time() - page.changedAt < appPolicy.graceMs)
  const keysOf = (p: Page): PageKeys => ({
    page: p.id,
    token: p.token,
    expiresIn: p.expiresAt - time(),
    fileKey: p.fileKey,
  })

  return {
    now: time,

    /** A page of the app is about to be sent to them. null: only a person's own login opens apps, or an agent's tab. */
    open(
      session: Session,
      place: AppPlace,
      build: BuildId,
      tab: Tab | null,
    ): { keys: PageKeys; program: string } | null {
      const visitor = visitorOf(session, tab)
      if (!visitor) return null
      tidy(visitor)
      const base = pathOf(place)
      const page: Page = {
        id: randomSecret(),
        visitor,
        base,
        build,
        fileKey: randomSecret(),
        token: randomSecret(),
        spent: [],
        changedAt: time(),
        expiresAt: time() + appPolicy.tokenMs,
        usedAt: time(),
      }
      pages.set(page.id, page)
      byToken.set(page.token, page)
      // The same key every time, so a browser that has the files does not load them again.
      const had = [...programs].find(([, p]) => sameVisitor(p.visitor, visitor) && p.base === base && p.build === build)
      const program = had?.[0] ?? randomSecret()
      programs.set(program, { visitor, base, build })
      return { keys: keysOf(page), program }
    },

    /** The token a page sends with a request → the person's Session, narrowed to this app. */
    read<A extends Resolved>(
      token: string,
      place: AppPlace,
      resolve: ResolveApp<A>,
      tab: Tab | null,
    ): AppVisit<A> | null {
      const page = byToken.get(token)
      if (!page || !current(page, token) || time() >= page.expiresAt) return null
      const found = visit(page, place, resolve, tab)
      if (found) page.usedAt = time()
      return found
    },

    /**
     * A new token for the page's present one, which may have run out while the computer slept. One that was
     * changed before is in someone else's hands or was, and nobody can tell which: the page ends.
     */
    renew<A extends Resolved>(
      token: string,
      place: AppPlace,
      resolve: ResolveApp<A>,
      tab: Tab | null,
    ): PageKeys | null {
      const page = byToken.get(token)
      if (!page) return null
      if (!current(page, token) || time() - page.usedAt > appPolicy.idleMs) {
        drop(page)
        return null
      }
      if (!visit(page, place, resolve, tab)) return null
      if (page.token !== token) return keysOf(page)
      page.spent.push(page.token)
      for (const old of page.spent.splice(0, Math.max(0, page.spent.length - 20))) byToken.delete(old)
      page.token = randomSecret()
      page.changedAt = page.usedAt = time()
      page.expiresAt = time() + appPolicy.tokenMs
      byToken.set(page.token, page)
      return keysOf(page)
    },

    /** The key in the address of the app's own files. */
    program<A extends Resolved>(
      key: string,
      place: AppPlace,
      resolve: ResolveApp<A>,
      tab: Tab | null,
    ): AppVisit<A> | null {
      const held = programs.get(key)
      return held ? visit(held, place, resolve, tab) : null
    },

    /** The signed address of one version of one file in the library. */
    file<A extends Resolved>(
      at: { page: string; until: number; mac: string; file: string; version: number },
      place: AppPlace,
      resolve: ResolveApp<A>,
      tab: Tab | null,
    ): AppVisit<A> | null {
      const page = pages.get(at.page)
      if (!page || time() >= at.until || at.until > time() + appPolicy.fileMs) return null
      if (!same(at.mac, fileSignature(page.fileKey, at.file, at.version, at.until))) return null
      if (time() - page.usedAt > appPolicy.idleMs) return null
      return visit(page, place, resolve, tab)
    },
  }
}
export type AppPages = ReturnType<typeof createAppPages>
