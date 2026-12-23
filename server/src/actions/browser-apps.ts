/**
 * Pages agents wrote themselves, tried out in their browser tabs (docs/decisions/17). The browser program
 * hands over what such a page asks of its own address; here is who that is: always the agent the tab was
 * opened by, asked for again with every request, never anybody the request or the page names.
 */
import { randomBytes } from 'node:crypto'
import type { Apps } from '../apps/service'
import type { AppAnswer, AppRequest, AppTicket } from '../browser/app-requests'
import type { ProfileKey } from '../browser/protocol'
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
      readonly place: AppPlace
    },
    asked: AppRequest,
    body: Buffer,
  ) => Promise<{ response: Response; build: Build | null }>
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
      visits.set(ticket, { ...who, ...facts, grantee, listed: false })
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
      if (!v || v.profile !== profile) return null
      const state = () => deps.browsing(v.agentId, v.projectId)
      const { response, build } = await deps.tryOut(
        {
          ticket,
          place: v.place,
          session: () => (state() === null ? null : deps.resume(v.grantee)),
          // While the person is in control nothing may be written in the agent's name, and a paused agent rests.
          mayWrite: () => state() === 'on',
        },
        asked,
        body,
      )
      if (build) v.build = build
      const content = await bytesOf(response, maxAnswerBytes)
      return content && { head: { status: response.status, headers: [...response.headers] }, body: content }
    },

    /** Forgets the tabs that are gone. One just opened is not on the list yet. */
    listed(profile: ProfileKey, tickets: ReadonlySet<string>) {
      for (const [ticket, v] of visits) {
        if (v.profile !== profile) continue
        if (tickets.has(ticket)) v.listed = true
        else if (v.listed) visits.delete(ticket)
      }
    },
    forget(ticket: string) {
      visits.delete(ticket)
    },
    forgetAgent(profile: ProfileKey, agentId: AgentId) {
      for (const [ticket, v] of visits) if (v.profile === profile && v.agentId === agentId) visits.delete(ticket)
    },
  }
}
