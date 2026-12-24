/** What a schedule or webhook does when it runs an app: which version, as whom, and what came of it. */

import type { Unattended } from '../apps/service'
import type { Session } from '../core/actor'
import type { ServerCaller } from '../core/apps'
import type { AppStanding, RunProblem } from '../core/automation'
import type { BuildId, NodeId, ProjectId, TriggerId, UserId } from '../core/ids'
import type { Run, Trigger } from '../store/automation'
import type { Backends, Served } from './backends'

/** What came of one try. `again`: doing it once more does no harm, and may end otherwise. */
export type Came = {
  readonly problem: RunProblem | null
  readonly status: number | null
  readonly response: string | null
  readonly again: boolean
}
type Duty = {
  readonly triggerId: TriggerId
  readonly projectId: ProjectId
  readonly source: 'cron' | 'webhook'
  readonly person: UserId
}
export type AppRunDeps = {
  readonly unattended: (session: Session, projectId: ProjectId, nodeId: NodeId) => Unattended
  readonly backends: Pick<Backends, 'serve' | 'scheduled' | 'problem'>
  /** From auth/, the only place that makes a session. */
  readonly session: (duty: Duty) => Session
  readonly caller: (duty: Duty, build: BuildId, stands: () => boolean) => ServerCaller
}

/** Text enough for whoever looks into it, read to its end so that the program gets to finish. */
async function beginning(body: ReadableStream<Uint8Array>, most: number): Promise<string> {
  const decoder = new TextDecoder()
  let read = ''
  for await (const chunk of body) if (read.length < most) read += decoder.decode(chunk, { stream: true })
  return read.slice(0, most)
}

export function createAppRuns(deps: AppRunDeps, answerKept: number) {
  const dutyOf = (t: Trigger): Duty => ({
    ...{ triggerId: t.id, projectId: t.projectId, source: t.on.source, person: t.principal },
  })
  const find = (t: Trigger, nodeId: NodeId) => deps.unattended(deps.session(dutyOf(t)), t.projectId, nodeId)

  function cameOf(no: Extract<Served, { ok: false }>): Came {
    const came = (problem: RunProblem, again = false): Came => ({
      ...{ problem, again, status: null },
      // What the program said, for those who may develop the app, which is everyone who sees runs.
      response: no.detail.slice(0, answerKept) || null,
    })
    switch (no.why) {
      case 'busy':
        return no.began ? came('app_interrupted') : came('app_busy', true)
      case 'not_found':
      case 'updated':
      case 'held':
        return came('app_ended')
      case 'timeout':
        return came('app_timeout')
      case 'crashed':
        return came('app_crashed')
      case 'threw':
        return came('app_threw')
      case 'unavailable':
        return came('app_unavailable', true)
      // Only an app in development is not built yet, and nothing starts one of those by itself.
      case 'build':
        return came('app_unavailable')
    }
  }

  return {
    standing(t: Trigger, nodeId: NodeId): AppStanding | null {
      const found = find(t, nodeId)
      return found.ok ? null : found.why
    },
    /** Why no app runs here at all, in words for anyone. */
    problem: () => deps.backends.problem(),

    /** `stands`: whether it may still go on, asked for everything the program asks for. */
    async run(
      t: Trigger,
      run: Run,
      asked: { content: Uint8Array | null; stop: AbortSignal; stands: () => boolean },
    ): Promise<Came> {
      const { action } = t
      if (action.kind !== 'app') throw new Error(`${t.id} runs no app`)
      const found = find(t, action.nodeId)
      if (!found.ok) return { problem: found.why, status: null, response: null, again: false }
      const { place, build } = found
      const whose = { caller: deps.caller(dutyOf(t), build, asked.stands), place, trial: null }
      if (t.on.source === 'cron') {
        const scheduledTime = Date.parse(run.scheduledFor ?? run.createdAt)
        const did = await deps.backends.scheduled({ ...whose, at: { cron: t.on.cron, scheduledTime } })
        return did.ok ? { problem: null, status: null, response: null, again: false } : cameOf(did)
      }
      const served = await deps.backends.serve({
        ...whose,
        request: {
          method: 'POST',
          path: `/api/hooks/${action.hook ?? ''}`,
          headers: [
            ...(run.contentType ? [['content-type', run.contentType] as const] : []),
            // The same for a replay, so that a program that keeps track does nothing twice.
            ['idempotency-key', run.eventId ?? run.id],
          ],
          body: asked.content,
          signal: asked.stop,
        },
      })
      if (!served.ok) return cameOf(served)
      const { status, body } = served.answer
      try {
        const response = await beginning(body, answerKept)
        const good = status >= 200 && status < 300
        return { problem: good ? null : 'app_refused', status, response, again: false }
      } catch {
        return { problem: asked.stands() ? 'app_crashed' : 'app_ended', status, response: null, again: false }
      }
    },
  }
}
