/**
 * `call_app` (docs/decisions/28): an agent asks the server of an app it is writing, with no browser. It goes
 * the way a page of the app goes (adapters/apps.ts), as the agent, and only to a preview or to development.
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
}) {
  return {
    async call(h: Handle, ask: CallAsk) {
      const { actor } = h.session
      const grantee = granteeOf(h.session)
      // People open the app itself.
      if (actor.kind !== 'agent' || !grantee) return fail.notFound()
      // The same words that stop its tabs: a person has taken over, or paused it.
      const on = () => deps.aina.browserState(actor.agentId, h.project.id) === 'on'
      if (!on()) return fail.notAllowed(t.agentHeld)
      // The url is checked as it will be read, so that nothing in it leads elsewhere.
      const url = URL.parse(ask.path, 'http://app.invalid/')
      if (url?.host !== 'app.invalid' || !/^\/api(\/|$)/.test(url.pathname)) {
        return fail.invalid([{ path: 'path', message: t.callPath }])
      }
      const found = await deps.apps.toTry(h, ask.nodeId, 'preview')
      const place: AppPlace = ask.version === 'dev' ? { label: found.place.label, at: { kind: 'dev' } } : found.place
      const bodiless = ask.method === 'GET' || ask.method === 'HEAD'
      const answer = await deps.site(
        {
          ticket: `call ${randomBytes(18).toString('base64url')}`,
          place,
          session: () => deps.resume(grantee),
          mayWrite: on,
          gone: AbortSignal.timeout(timeoutMs),
        },
        {
          method: ask.method,
          path: `${url.pathname.slice(1)}${url.search}`,
          headers: ask.contentType ? [['content-type', ask.contentType]] : [],
          body: bodiless ? null : (ask.body ?? null),
        },
        answerOf,
      )
      if (!answer) return fail.notAllowed(notFound.message)
      return {
        version: ask.version === 'dev' ? ('dev' as const) : found.build.number,
        ...(ask.version === 'preview' && found.behind && { behind: true }),
        ...answer,
      }
    },
  }
}
export type AppCalls = ReturnType<typeof createAppCalls>
