/**
 * The last newer version of an app that went live, while the project can still be gone back to before it
 * (docs/decisions/71). What the screens offer and what retention keeps are both read from here.
 */
import type { ActorSnapshot } from '../core/actor'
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

/** As many changes as are counted. */
export const writesCounted = 1000

export type Writer = {
  /** Written by the app itself, through whoever had it open or what runs it. */
  readonly app: boolean
  /** Who, as last written down. Says nothing where `app` does. */
  readonly actor: ActorSnapshot
  readonly count: number
}

/** The changes to the content after the clock `rev`, by who made them. Choosing what is live is not one. */
export function writesSince(store: ProjectStore, nodeId: NodeId, rev: number) {
  // The history is moved over after each write; one stopped in between is still in data.db.
  store.drain()
  const groups = store.log.all<{ app: number; actor: string; count: number }>(
    `SELECT own AS app, actor, count(*) AS count, max(rev) FROM (
       SELECT rev, actor, actor_key, json_extract(via, '$.appId') IS ? AS own FROM changes
       WHERE rev > ? AND kind = 'content' AND json_extract(detail, '$.change') IS NOT 'app_published'
       ORDER BY rev LIMIT ?
     )
     GROUP BY own, iif(own, '', actor_key), iif(own, '', json_extract(actor, '$.persona.id'))
     ORDER BY own DESC, count DESC`,
    [nodeId, rev, writesCounted + 1],
  )
  const total = groups.reduce((sum, g) => sum + g.count, 0)
  const writers: Writer[] = groups.map((g) => ({
    app: g.app === 1,
    actor: JSON.parse(g.actor) as ActorSnapshot,
    count: g.count,
  }))
  return { total: Math.min(total, writesCounted), more: total > writesCounted, writers }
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
