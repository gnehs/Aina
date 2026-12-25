/**
 * The last newer version of an app that went live, while the project can still be gone back to before it
 * (docs/decisions/71). What the screens offer and what retention keeps are both read from here.
 */
import { appsTable } from '../core/apps'
import type { NodeId, RestorePointId } from '../core/ids'
import { createView } from '../gate/view'
import type { ProjectStore } from '../store/project-store'

export type Upgrade = {
  /** The clock when it went live: what was written since has a greater one. */
  readonly rev: number
  readonly at: string
  readonly number: number
  /** The version that was live until then. null: none. */
  readonly before: number | null
  readonly point: RestorePointId
  /** When the point was made, which is earlier where an older one was used. */
  readonly pointAt: string
}

/** null: there was none, the project has been rewound since, or its restore point is not there any more. */
export function upgradeOf(store: ProjectStore, nodeId: NodeId): Upgrade | null {
  // Going back to an older version is not one, so the version it left stays on offer.
  const last = store.log.get<Omit<Upgrade, 'point' | 'pointAt'> & { point: RestorePointId | null }>(
    `SELECT c.rev, c.at, json_extract(c.detail, '$.number') AS number, json_extract(c.detail, '$.before') AS before,
       json_extract(c.detail, '$.point') AS point
     FROM change_rows r JOIN changes c ON c.id = r.change_id
     WHERE r.tbl = ? AND r.row_key = ? AND json_extract(c.detail, '$.change') = 'app_published'
       AND json_extract(c.detail, '$.number') > coalesce(json_extract(c.detail, '$.before'), 0)
     ORDER BY r.rev DESC LIMIT 1`,
    [appsTable.name, JSON.stringify([nodeId])],
  )
  if (!last?.point) return null
  // A rewind sets the clock above every one there was, and the journal is short where the history is not.
  const rewound = store.log.get<{ rev: number | null }>(
    "SELECT max(new_clock) AS rev FROM restore_journal WHERE state = 'done'",
  )
  if ((rewound?.rev ?? 0) > last.rev) return null
  const point = store.log.get<{ at: string }>('SELECT at FROM restore_points WHERE id = ? AND deleted_at IS NULL', [
    last.point,
  ])
  return point ? { ...last, point: last.point, pointAt: point.at } : null
}

const day = 24 * 60 * 60 * 1000

/**
 * The points that are not thinned out to one a day: for each app that is still there, the one it can be gone
 * back to, for 30 days from when that version went live. An app published on a Friday is still there on Monday.
 */
export function pointsToKeep(store: ProjectStore, now: Date): ReadonlySet<string> {
  const { view } = createView(store.db, { hideAgentHidden: false, app: null, link: null })
  const upgrades = view.list(appsTable).map((app) => upgradeOf(store, app.node_id as NodeId))
  return new Set(upgrades.flatMap((u) => (u && now.getTime() - Date.parse(u.at) <= 30 * day ? [u.point] : [])))
}
