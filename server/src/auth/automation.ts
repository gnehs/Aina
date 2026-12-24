import { mintSession, type Session } from '../core/actor'
import type { ServerCaller } from '../core/apps'
import type { BuildId, ProjectId, TriggerId, UserId } from '../core/ids'

/** A schedule or webhook, and who answers for it. What it was stored as is its credential. */
export type Duty = {
  readonly triggerId: TriggerId
  readonly projectId: ProjectId
  readonly source: 'cron' | 'webhook'
  readonly person: UserId
}

/**
 * A trigger acting by itself. gate/ gives it what its person has in that one project, asked again on every
 * use, so once they are disabled or out of the project it may do nothing.
 */
export const automationSession = ({ projectId, source, person }: Duty): Session =>
  mintSession(
    { kind: 'automation', source, authorizedBy: person, project: projectId, ceiling: 'develop' },
    { kind: source },
  )

/**
 * The same as the caller of an app's server, narrowed to the app like a person's page of it: 'use' at most, and
 * what its aina.json names. `stands`: whether this run may still go on, asked for every call it makes.
 */
export function automationCaller(duty: Duty, build: BuildId, stands: () => boolean): ServerCaller {
  const ended = () => (stands() ? null : 'ended')
  return {
    build,
    // With the person: what one who took it over runs has nothing to do with the one before.
    from: `trigger ${duty.triggerId} ${duty.person}`,
    enter(resolve, broken) {
      if (!stands()) return null
      const who = automationSession(duty)
      const app = resolve(who)
      if (!app) return null
      const actor = { ...who.actor, ceiling: 'use' as const }
      const session = mintSession(actor, { kind: 'app', appId: app.nodeId }, app.scope, () => broken?.() ?? ended())
      return { app, session }
    },
  }
}
