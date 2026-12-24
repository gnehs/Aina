/**
 * `call_app` (docs/decisions/28): an agent asks the server of an app it is writing, with no browser. It goes
 * the way a page of the app goes (adapters/apps.ts), as the agent, and only to a preview or to development.
 * `scheduled` runs the handler by that name once, under the same rules (actions/backends.ts).
 */
import { randomBytes } from 'node:crypto'
import type { Apps } from '../apps/service'
import { type Grantee, granteeOf, type Session } from '../core/actor'
import type { AppPlace } from '../core/app-places'
import { fail, notFound } from '../core/errors'
import type { NodeId } from '../core/ids'
import { text } from '../core/text'
import type { Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'

const t = text.apps.backend
/** How much of an answer is read, and how much of it an agent is given. */
const read = { most: 4 * 1024 * 1024, shown: 64 * 1024 } as const
const timeoutMs = 90_000
const words = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded)|[^;]+\+(json|xml))/i

export type CallSite = (
  tab: {
    readonly ticket: string
    readonly session: () => Session | null
    readonly mayWrite: () => boolean
    readonly byPerson: () => boolean
    readonly place: AppPlace
    readonly gone: AbortSignal
  },
  ask: {
    readonly method: string
    /** Under the app's own address, `api/…`. */
    readonly path: string
    readonly headers: readonly (readonly [string, string])[]
    readonly body: string | null
  },
  /** Reads the answer while the page it was asked from still counts. */
  take: (response: Response) => Promise<Answer>,
) => Promise<Answer | null>
/** The same for `scheduled()`. */
export type TickSite = (
  tab: Parameters<CallSite>[0],
  at: { readonly cron: string; readonly scheduledTime: number },
) => Promise<{ readonly ok: true } | { readonly ok: false; readonly why: string; readonly detail: string } | null>

type Answer = {
  status: number
  contentType: string
  /** Aina's own word for why there is no answer of the program's. */
  error?: string
  bytes: number
  body?: string
  truncated?: boolean
}

export type CallAsk = {
  readonly nodeId: NodeId
  readonly version: 'preview' | 'dev'
  readonly method: string
  readonly path: string
  readonly contentType?: string | undefined
  readonly body?: string | undefined
}
export type TickAsk = Pick<CallAsk, 'nodeId' | 'version'> & { readonly cron: string }

async function answerOf(response: Response): Promise<Answer> {
  const pieces: Uint8Array[] = []
  let bytes = 0
  let cut = false
  for await (const piece of response.body ?? []) {
    pieces.push(piece)
    bytes += piece.length
    if (bytes > read.most) {
      cut = true
      break
    }
  }
  const contentType = response.headers.get('content-type') ?? ''
  const all = words.test(contentType) ? Buffer.concat(pieces) : null
  const error = response.headers.get('x-aina-error')
  return {
    status: response.status,
    contentType,
    ...(error && { error }),
    bytes,
    ...(all && { body: all.subarray(0, read.shown).toString('utf8') }),
    ...((cut || (all && all.length > read.shown)) && { truncated: true }),
  }
}

export function createAppCalls(deps: {
  aina: AinaDb
  apps: Pick<Apps['project'], 'toTry'>
  resume: (grantee: Grantee) => Session | null
  site: CallSite
  tick: TickSite
}) {
  /** The page an agent asks from: its own, of a preview or of development, gone after one run. */
  async function from(h: Handle, nodeId: NodeId, version: CallAsk['version']) {
    const { actor } = h.session
    const grantee = granteeOf(h.session)
    // People open the app itself.
    if (actor.kind !== 'agent' || !grantee) return fail.notFound()
    // The same words that stop its tabs: a person has taken over, or paused it.
    const on = () => deps.aina.browserState(actor.agentId, h.project.id) === 'on'
    if (!on()) return fail.notAllowed(t.agentHeld)
    const found = await deps.apps.toTry(h, nodeId, 'preview')
    const place: AppPlace = version === 'dev' ? { label: found.place.label, at: { kind: 'dev' } } : found.place
    const tab = {
      ticket: `call ${randomBytes(18).toString('base64url')}`,
      place,
      session: () => deps.resume(grantee),
      mayWrite: on,
      // The answer is the agent's, whoever has its tabs by then.
      byPerson: () => false,
      gone: AbortSignal.timeout(timeoutMs),
    }
    const said = {
      version: version === 'dev' ? ('dev' as const) : found.build.number,
      ...(version === 'preview' && found.behind && { behind: true }),
    }
    return { tab, said }
  }

  return {
    async call(h: Handle, ask: CallAsk) {
      // The url is checked as it will be read, so that nothing in it leads elsewhere.
      const url = URL.parse(ask.path, 'http://app.invalid/')
      if (url?.host !== 'app.invalid' || !/^\/api(\/|$)/.test(url.pathname)) {
        return fail.invalid([{ path: 'path', message: t.callPath }])
      }
      const { tab, said } = await from(h, ask.nodeId, ask.version)
      const bodiless = ask.method === 'GET' || ask.method === 'HEAD'
      const answer = await deps.site(
        tab,
        {
          method: ask.method,
          path: `${url.pathname.slice(1)}${url.search}`,
          headers: ask.contentType ? [['content-type', ask.contentType]] : [],
          body: bodiless ? null : (ask.body ?? null),
        },
        (response) =>
          answerOf(response).catch((e) => {
            // A person took over before all of it was there.
            if (!tab.mayWrite()) return fail.notAllowed(t.agentHeld)
            throw e
          }),
      )
      if (!answer) return fail.notAllowed(notFound.message)
      return { ...said, ...answer }
    },

    /** Its `scheduled()` once, as the agent: it reads, and nothing it does is kept or sent. */
    async tick(h: Handle, ask: TickAsk) {
      const { tab, said } = await from(h, ask.nodeId, ask.version)
      const done = await deps.tick(tab, { cron: ask.cron, scheduledTime: Date.now() })
      if (!done) return fail.notAllowed(notFound.message)
      return { ...said, ...(done.ok ? { ran: true } : { ran: false, error: done.why, detail: done.detail }) }
    },
  }
}
export type AppCalls = ReturnType<typeof createAppCalls>
