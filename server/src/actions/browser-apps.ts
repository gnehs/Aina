/**
 * Pages agents wrote themselves, tried out in their browser tabs (docs/decisions/17). The browser program
 * hands over what such a page asks of its own address; here is who that is: always the agent the tab was
 * opened by, asked for again with every request, never anybody the request or the page names.
 */
import { randomBytes } from 'node:crypto'
import type { Apps } from '../apps/service'
import type { AppAnswer, AppRequest, AppTicket, SiteWish } from '../browser/app-requests'
import type { ProfileKey, TabId } from '../browser/protocol'
import type { Grantee, Session } from '../core/actor'
import type { AppPlace } from '../core/app-places'
import { appPageAt } from '../core/app-tab'
import type { BrowserState } from '../core/browse'
import { fail } from '../core/errors'
import type { AgentId, BuildId, NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import type { Handle } from '../gate/gate'

const maxAnswerBytes = 32 * 1024 * 1024

export type AppWish = { readonly nodeId: NodeId; readonly version: 'preview' | 'live'; readonly path: string }
/** What a person is told about such a tab. */
export type AppTabInfo = {
  readonly nodeId: NodeId
  readonly title: string
  readonly number: number
  readonly preview: boolean
}

type Build = { readonly id: BuildId; readonly number: number }
type Visit = {
  readonly profile: ProfileKey
  readonly agentId: AgentId
  readonly projectId: ProjectId
  readonly grantee: Grantee
  readonly place: AppPlace
  readonly nodeId: NodeId
  readonly title: string
  /** For a preview the one it was opened with, always. The live one may change while the tab is open. */
  build: Build
  /** The program has named it among its tabs. */
  listed: boolean
  /** Its tab, once it is open. */
  tab: TabId | null
  /** Aborted when the page is gone: nothing it asked for before may do anything more. */
  page: AbortController
}

export type AppTabDeps = {
  /** Who works the agent's tabs, null once it may not use the browser here (browser.ts). */
  readonly browsing: (agentId: AgentId, projectId: ProjectId) => BrowserState | null
  readonly resume: (grantee: Grantee) => Session | null
  readonly apps: Pick<Apps, 'project' | 'web'>
  readonly tryOut: (
    tab: {
      readonly ticket: string
      /** Both as they are when asked: a person may take over, or take access back, while a write is worked out. */
      readonly session: () => Session | null
      readonly mayWrite: () => boolean
      readonly byPerson: () => boolean
      readonly place: AppPlace
      /** Aborted once the page that asks is gone. */
      readonly gone: AbortSignal
      /** For a card (docs/decisions/52), which nobody asked for by opening the app: its server is left alone. */
      readonly picture?: true
    },
    asked: AppRequest,
    body: Buffer,
  ) => Promise<{ response: Response; build: Build | null }>
  /** Whether the version the tab shows may reach that site, now that it asks. */
  readonly reaches: (
    tab: { readonly session: () => Session | null; readonly place: AppPlace },
    origin: SiteWish['origin'],
  ) => boolean
  /** Pages went away, or tabs changed hands: ends what still runs for them and may not go on. */
  readonly settle: () => void
}

/** null when it is longer than that. */
export async function bytesOf(response: Response, max: number): Promise<Buffer | null> {
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of response.body ?? []) {
    size += piece.length
    if (size > max) return null
    pieces.push(piece)
  }
  return Buffer.concat(pieces)
}

export function createAppTabs(deps: AppTabDeps) {
  const { apps } = deps
  const visits = new Map<string, Visit>()

  /**
   * The one way a page goes, however its tab went: what it has under way is refused from now on, and whatever
   * runs for it ends. `back`: the tab is only asleep, and loads the page again with the same ticket.
   */
  function leave(which: (v: Visit, ticket: string) => boolean, back = false) {
    let any = false
    for (const [ticket, v] of visits) {
      if (!which(v, ticket)) continue
      any = true
      const { page } = v
      if (back) v.page = new AbortController()
      else visits.delete(ticket)
      page.abort()
    }
    if (any) deps.settle()
  }

  return {
    async open(h: Handle, by: { profile: ProfileKey; agentId: AgentId; grantee: Grantee | null }, wish: AppWish) {
      const { grantee, ...who } = by
      if (!grantee) return fail.notFound()
      const found = await apps.project.toTry(h, wish.nodeId, wish.version)
      const url = appPageAt(found.base, wish.path)
      if (url === null) return fail.invalid([{ path: 'app.path', message: text.browser.rules.appPath }])
      const ticket = randomBytes(18).toString('base64url')
      const { place, base, title, build } = found
      const facts = { place, title, build, nodeId: wish.nodeId, projectId: h.project.id }
      visits.set(ticket, { ...who, ...facts, grantee, listed: false, tab: null, page: new AbortController() })
      return {
        app: { base, ticket, readOnly: place.at.kind === 'preview' } satisfies AppTicket,
        url,
        title,
        build,
        behind: found.behind,
      }
    },

    info(ticket: string | null): AppTabInfo | null {
      const v = ticket === null ? undefined : visits.get(ticket)
      return v
        ? { nodeId: v.nodeId, title: v.title, number: v.build.number, preview: v.place.at.kind === 'preview' }
        : null
    },

    /** The same words with places in the build turned into places in the source. */
    places(session: Session, ticket: string | null, said: string): string {
      const v = ticket === null ? undefined : visits.get(ticket)
      return v ? apps.web.places(session, { projectId: v.projectId, buildId: v.build.id }, said) : said
    },

    async answer(
      profile: ProfileKey,
      ticket: string,
      asked: AppRequest,
      body: Buffer,
    ): Promise<{ head: AppAnswer; body: Buffer } | null> {
      const v = visits.get(ticket)
      if (!v || v.profile !== profile || v.page.signal.aborted) return null
      const gone = v.page.signal
      const state = () => (gone.aborted ? null : deps.browsing(v.agentId, v.projectId))
      const { response, build } = await deps.tryOut(
        {
          ticket,
          place: v.place,
          gone,
          session: () => (state() === null ? null : deps.resume(v.grantee)),
          // While the person is in control nothing may be written in the agent's name, and a paused agent rests.
          mayWrite: () => state() === 'on',
          byPerson: () => state() === 'human',
        },
        asked,
        body,
      )
      if (build) v.build = build
      const content = await bytesOf(response, maxAnswerBytes).catch((e) => {
        if (gone.aborted) return null
        throw e
      })
      return content && { head: { status: response.status, headers: [...response.headers] }, body: content }
    },

    /**
     * Only while the agent works the tab: what a person types while they have it must not leave with a page the
     * agent wrote, and a paused agent rests. A preview changes nothing anywhere, so its buttons need nobody's yes.
     */
    maySend(profile: ProfileKey, ticket: string, { origin, means }: SiteWish): boolean {
      const v = visits.get(ticket)
      if (!v || v.profile !== profile || v.page.signal.aborted) return false
      if (deps.browsing(v.agentId, v.projectId) !== 'on') return false
      if (v.place.at.kind === 'preview' && means !== 'GET' && means !== 'HEAD') return false
      return deps.reaches({ session: () => deps.resume(v.grantee), place: v.place }, origin)
    },

    opened(ticket: string, tab: TabId) {
      const v = visits.get(ticket)
      if (v) v.tab = tab
    },
    /** What the program says there is. One just opened is not on the list yet. */
    listed(profile: ProfileKey, tickets: ReadonlySet<string>, running: boolean) {
      for (const [ticket, v] of visits) if (v.profile === profile && tickets.has(ticket)) v.listed = true
      leave((v, ticket) => v.profile === profile && v.listed && !tickets.has(ticket))
      if (!running) leave((v) => v.profile === profile, true)
    },
    /**
     * Closes a tab. Its page is refused before the browser program is asked, which can take long to answer or
     * never do so, and may ask again only if the tab could not be closed. `by`: whose tab it has to be.
     */
    async closing(at: { profile: ProfileKey; tab: TabId; by: AgentId | null }, close: () => Promise<unknown>) {
      const those = [...visits.values()].filter(
        (v) => v.profile === at.profile && v.tab === at.tab && (at.by === null || v.agentId === at.by),
      )
      for (const v of those) v.page.abort()
      if (those.length) deps.settle()
      try {
        await close()
      } catch (e) {
        for (const v of those) if (v.page.signal.aborted) v.page = new AbortController()
        throw e
      }
      leave((v) => those.includes(v))
    },
    forget: (ticket: string) => leave((_, t) => t === ticket),
    forgetAgent: (profile: ProfileKey, agentId: AgentId) =>
      leave((v) => v.profile === profile && v.agentId === agentId),
    /** The browser program is gone, and it keeps no such tab for when it is back. */
    forgetAll: () => leave(() => true),
  }
}
