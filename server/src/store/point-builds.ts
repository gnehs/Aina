/**
 * Which versions of apps a restore point has live: `restore_points.live_builds` in log.db. snapshots/ writes it,
 * and apps/ goes by it when old versions are cleaned up (docs/decisions/73). A version a point has live has to
 * be there for as long as the point is, or going back to it would leave the app broken.
 */
import { appsTable } from '../core/apps'
import type { ProjectStore } from './project-store'
import type { Db } from './sqlite'

/** What is live in this data.db, the project's own or one taken out of a point. Apps in the trash count. */
export function liveBuildsIn(db: Db): string[] {
  const there = db.get("SELECT 1 AS x FROM sqlite_schema WHERE type = 'table' AND name = ?", [appsTable.name])
  if (!there) return []
  return db.all<{ live: string }>(`SELECT live FROM ${appsTable.name} WHERE live IS NOT NULL`).map((r) => r.live)
}

/** null: not written down, or not readable, which is the same: nobody knows. */
function parsed(column: string | null): string[] | null {
  try {
    const value: unknown = JSON.parse(column ?? 'null')
    return Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : null
  } catch {
    return null
  }
}

const listed = (store: ProjectStore) =>
  store.log
    .all<{ id: string; live_builds: string | null }>(
      'SELECT id, live_builds FROM restore_points WHERE deleted_at IS NULL',
    )
    .map((r) => ({ id: r.id, builds: parsed(r.live_builds) }))

/** The points nobody knows this of yet. */
export const pointsToLearn = (store: ProjectStore): string[] =>
  listed(store).flatMap((p) => (p.builds === null ? [p.id] : []))

export function learned(store: ProjectStore, point: string, builds: readonly string[]): void {
  store.log.run('UPDATE restore_points SET live_builds = ? WHERE id = ?', [JSON.stringify(builds), point])
}

/** Every version some point has live. null: that is not known of all of them. */
export function buildsInPoints(store: ProjectStore): ReadonlySet<string> | null {
  const all = new Set<string>()
  for (const { builds } of listed(store)) {
    if (builds === null) return null
    for (const id of builds) all.add(id)
  }
  return all
}
