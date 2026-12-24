/**
 * The pictures of apps for the cards on a project's page (docs/decisions/52). Each is one person's: taken as
 * them, of what they may open, kept in memory for them alone, and given only while all that still holds. The
 * page is answered as for an agent that tries an app out (adapters/apps.ts `tryOut`), with nothing written.
 */
import { randomBytes } from 'node:crypto'
import type { Apps } from '../apps/service'
import type { Link } from '../browser/link'
import type { Events } from '../browser/protocol'
import { type Grantee, granteeOf, type Session } from '../core/actor'
import { appPageAt } from '../core/app-tab'
import { Abort, fail } from '../core/errors'
import type { BuildId, NodeId, ProjectId, UserId } from '../core/ids'
import type { Gate, Handle } from '../gate/gate'
import { ProgramFailure } from '../programs/wire'
import { type AppTabDeps, bytesOf } from './browser-apps'
import { createKept } from './kept'

export const appPreviewPolicy = {
  /** After the project's content moved on, this long before a picture is taken again. */
  againMs: 10 * 60_000,
  /** The same for a screen that wants the other colours. */
  recolourMs: 60_000,
  /** After one that failed, and after one that had to wait for people using the browsers. */
  failedMs: 10 * 60_000,
  busyMs: 30_000,
  waiting: 20,
  each: 256 * 1024,
  all: 32 * 1024 * 1024,
  maxAnswerBytes: 8 * 1024 * 1024,
} as const
const policy = appPreviewPolicy

export type AppPreview =
  | { readonly unchanged: true; readonly mark: string; readonly pending: boolean }
  | {
      readonly unchanged: false
      readonly mark: string
      /** A data address. null: there is none yet, or there will be none. */
      readonly picture: string | null
      /** One is on its way: ask again soon. */
      readonly pending: boolean
    }

export type AppPreviewDeps = {
  readonly gate: Gate
  readonly apps: Pick<Apps, 'project'>
  readonly tryOut: AppTabDeps['tryOut']
  readonly resume: (grantee: Grantee) => Session | null
  readonly clockOf: (projectId: ProjectId) => number
  readonly ready: () => Promise<boolean>
  readonly link: () => Link | null
  readonly log: (message: string) => void
}

type Of = { readonly userId: UserId; readonly projectId: ProjectId; readonly nodeId: NodeId; readonly grantee: Grantee }
/** What a picture was taken as. Any change of it and the picture is nobody's to see. */
type As = { readonly buildId: BuildId; readonly role: string }
type Shot = Of & As & { readonly dark: boolean; readonly clock: number; readonly at: number; readonly jpeg: Buffer }
type Job = Of & { readonly dark: boolean }

export function createAppPreviews(deps: AppPreviewDeps) {
  const shots = createKept<Shot>(policy, (s) => s.jpeg.length)
  const waiting = new Map<string, Job>()
  let taking: { readonly key: string; readonly ticket: string; readonly answers: Answerer } | null = null
  /** Not to be tried before then. */
  const resting = new Map<string, { readonly buildId: BuildId; readonly until: number }>()

  /** What this person may open of this app right now. Refuses as `not_found`, whatever is in the way. */
  async function openable(of: Of) {
    const session = deps.resume(of.grantee)
    const h = session && deps.gate.open(session, of.projectId, { mode: 'read', role: 'view' })
    if (!session || !h?.ok) return fail.notFound()
    const found = await deps.apps.project.toTry(h.value, of.nodeId, 'live').catch((e: unknown) => {
      if (e instanceof Abort && e.error.code === 'not_allowed') return fail.notFound()
      throw e
    })
    return { session, found, as: { buildId: found.build.id, role: h.value.role } satisfies As }
  }
  const same = (a: As, b: As) => a.buildId === b.buildId && a.role === b.role
  const keyOf = (of: Of) => `${of.userId}/${of.nodeId}`

  type Answerer = (asked: Events['shot_request'], body: Buffer) => Promise<void>

  async function take(key: string, job: Job) {
    const link = deps.link()
    if (!link) return
    const { found, as } = await openable(job)
    const url = appPageAt(found.base, '/')
    if (!url) return
    const ticket = randomBytes(18).toString('base64url')
    const clock = deps.clockOf(job.projectId)
    /** Aborted with the picture taken: nothing more is done for its page. */
    const page = new AbortController()
    const { signal: gone } = page
    const session = () => (gone.aborted ? null : deps.resume(job.grantee))
    const answers: Answerer = async ({ ask, request }, body) => {
      // Asked again for each: what is taken back stops being answered at once.
      const now = await openable(job).catch(() => null)
      const answer =
        now && same(now.as, as)
          ? await deps.tryOut(
              {
                ticket,
                session,
                place: found.place,
                mayWrite: () => false,
                byPerson: () => false,
                gone,
                picture: true,
              },
              request,
              body,
            )
          : null
      const content = answer && (await bytesOf(answer.response, policy.maxAnswerBytes))
      const head = content ? { status: answer.response.status, headers: [...answer.response.headers] } : null
      await link.ask('shot_answer', { ask, head }, content ?? undefined).catch(() => undefined)
    }
    taking = { key, ticket, answers }
    try {
      const { body } = await link.ask('snapshot', {
        app: { base: found.base, ticket, readOnly: true },
        url,
        dark: job.dark,
      })
      // It took time: what may be seen is asked once more, and another version or role means no picture.
      if (!same((await openable(job)).as, as)) return
      shots.put(key, { ...job, ...as, clock, at: Date.now(), jpeg: Buffer.from(body) })
      resting.delete(key)
    } catch (e) {
      const busy = e instanceof ProgramFailure && e.code === 'busy'
      resting.set(key, { buildId: as.buildId, until: Date.now() + (busy ? policy.busyMs : policy.failedMs) })
    } finally {
      taking = null
      page.abort()
    }
  }

  let working = false
  async function work() {
    if (working) return
    working = true
    for (;;) {
      const next = waiting.entries().next().value
      if (!next) break
      const [key, job] = next
      await take(key, job).catch((e: unknown) => {
        if (!(e instanceof Abort)) deps.log(`app preview: ${e instanceof Error ? e.message : String(e)}`)
      })
      waiting.delete(key)
    }
    working = false
  }

  return {
    async preview(h: Handle, nodeId: NodeId, dark: boolean, have: string | null): Promise<AppPreview> {
      const { actor } = h.session
      const grantee = granteeOf(h.session)
      if (actor.kind !== 'human' || !grantee) return fail.notFound()
      const of: Of = { userId: actor.userId, projectId: h.project.id, nodeId, grantee }
      const key = keyOf(of)
      const { as } = await openable(of).catch((e: unknown) => {
        shots.drop(key)
        throw e
      })
      let shot = shots.get(key)
      if (shot && !same(shot, as)) {
        shots.drop(key)
        shot = null
      }
      const age = shot ? Date.now() - shot.at : 0
      const old =
        !shot ||
        (shot.dark !== dark && age >= policy.recolourMs) ||
        (shot.clock !== deps.clockOf(of.projectId) && age >= policy.againMs)
      const rest = resting.get(key)
      const waits = rest !== undefined && rest.buildId === as.buildId && Date.now() < rest.until
      if (old && !waits && waiting.size < policy.waiting && (await deps.ready())) {
        if (!waiting.has(key)) waiting.set(key, { ...of, dark })
        void work()
      }
      const pending = waiting.has(key)
      const mark = shot ? String(shot.at) : ''
      if (mark && mark === have) return { unchanged: true, mark, pending }
      const picture = shot && `data:image/jpeg;base64,${shot.jpeg.toString('base64')}`
      return { unchanged: false, mark, picture, pending }
    },
    asked(value: Events['shot_request'], body: Buffer) {
      if (taking?.ticket !== value.app) return
      void taking.answers(value, body).catch((e: unknown) => {
        deps.log(`app preview: ${e instanceof Error ? e.message : String(e)}`)
      })
    },
    /** Drops what belongs to people who are no longer in the project. Reading asks again anyway. */
    sweep() {
      for (const [key, shot] of shots.entries()) {
        if (!deps.gate.holds({ kind: 'human', userId: shot.userId }, shot.projectId, 'view')) shots.drop(key)
      }
    },
    forget(projectId: ProjectId) {
      for (const [key, shot] of shots.entries()) if (shot.projectId === projectId) shots.drop(key)
      for (const [key, job] of waiting) if (job.projectId === projectId) waiting.delete(key)
    },
    clear() {
      shots.clear()
      waiting.clear()
      resting.clear()
    },
  }
}
