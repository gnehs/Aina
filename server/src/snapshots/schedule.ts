import type { ActorSnapshot } from '../core/actor'
import type { ProjectId } from '../core/ids'
import type { ProjectStore } from '../store/project-store'
import type { Snapshots } from './engine'
import { retentionDrops } from './retention'

const hour = 60 * 60 * 1000
const scheduler: ActorSnapshot = { kind: 'automation', source: 'restore_point_schedule', authorizedBy: 'platform' }

/** The calendar day of `d` in the server's time zone, which is what "one point a day" counts. */
export const localDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

/**
 * Automatic restore points (spec 8.1): at most one an hour while a project changes, then the
 * retention rule, then the sweep. Everything it decides from is in log.db and data.db, so a restart
 * carries on where it left off. `tick` is cheap when nothing changed; main.ts calls it on a timer.
 */
export function createPointSchedule(deps: {
  snapshots: Snapshots
  projects: () => readonly ProjectId[]
  store: (id: ProjectId) => ProjectStore
  now: () => Date
  dayOf?: (d: Date) => string
  /** Points kept beyond one a day: what an app can still be gone back from. */
  keep?: (store: ProjectStore, now: Date) => ReadonlySet<string>
}) {
  const { platform } = deps.snapshots

  function tickProject(store: ProjectStore, now: Date): { created: boolean; dropped: number } {
    const points = platform.list(store)
    const clock = store.clock().clock
    const changed = clock > (points[0]?.clock ?? 0)
    const lastHourly = points.find((p) => p.cause === 'hourly')
    const due = !lastHourly || now.getTime() - new Date(lastHourly.at).getTime() >= hour
    if (changed && due) platform.create(store, { kind: 'auto', cause: 'hourly', by: scheduler })
    const drop = retentionDrops(platform.list(store), now, deps.dayOf ?? localDay, deps.keep?.(store, now))
    platform.remove(store, drop)
    return { created: changed && due, dropped: drop.length }
  }

  return {
    /** One project failing does not stop the others; its error comes back for the server log. */
    tick(): { created: ProjectId[]; dropped: number; failed: { id: ProjectId; error: unknown }[] } {
      const now = deps.now()
      const created: ProjectId[] = []
      const failed: { id: ProjectId; error: unknown }[] = []
      let dropped = 0
      for (const id of deps.projects()) {
        try {
          const r = tickProject(deps.store(id), now)
          if (r.created) created.push(id)
          dropped += r.dropped
        } catch (error) {
          failed.push({ id, error })
        }
      }
      return { created, dropped, failed }
    },
  }
}

export type PointSchedule = ReturnType<typeof createPointSchedule>
