/**
 * The last newer version of an app that went live, while the project can still be gone back to before it
 * (docs/decisions/71). What the screens offer and what retention keeps are both read from here. All of it is
 * read from log.db: `store.drain()` comes first.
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

/** A moment in the project's history. */
export type When = { readonly rev: number; readonly at: string }
export const never: When = { rev: 0, at: '' }

/** Read from the journal, which is short where the history is not. */
export const lastRewind = (store: ProjectStore): When =>
  store.log.get<When>(
    "SELECT new_clock AS rev, at FROM restore_journal WHERE state = 'done' ORDER BY new_clock DESC LIMIT 1",
  ) ?? never

/** `number`: null for taking the app down. `before`: null when none was live. */
export type Choice = When & {
  readonly byPerson: boolean
  readonly number: number | null
  readonly before: number | null
  readonly point: RestorePointId | null
}

/** Every time what is live of this app was chosen since the clock `rev`, newest first. */
export const choicesOf = (store: ProjectStore, nodeId: NodeId, rev = 0): Choice[] =>
  store.log
    .all<Omit<Choice, 'byPerson'> & { actor: string }>(
      `SELECT c.rev, c.at, c.actor, json_extract(c.detail, '$.number') AS number,
         json_extract(c.detail, '$.before') AS before, json_extract(c.detail, '$.point') AS point
       FROM change_rows r JOIN changes c ON c.id = r.change_id
       WHERE r.tbl = ? AND r.row_key = ? AND r.rev > ? AND json_extract(c.detail, '$.change') = 'app_published'
       ORDER BY r.rev DESC`,
      [appsTable.name, JSON.stringify([nodeId]), rev],
    )
    .map(({ actor, ...c }) => ({ ...c, byPerson: (JSON.parse(actor) as ActorSnapshot).kind !== 'agent' }))

/**
 * Whether this is a version its people did not have yet, and not a way back. After the app was taken down that
 * is asked of the version that was live until then. `earlier`: the choices before this one, since the rewind.
 */
const newer = (number: number, before: number | null, earlier: readonly Choice[]) =>
  number > (before ?? earlier.find((c) => c.number === null)?.before ?? 0)

/** The same, of a version about to go live. */
export const isNewer = (store: ProjectStore, nodeId: NodeId, number: number, before: number | null) =>
  newer(number, before, choicesOf(store, nodeId, lastRewind(store).rev))

/** null: there was none, the project has been rewound since, or its restore point is not there any more. */
export function upgradeOf(store: ProjectStore, nodeId: NodeId): Upgrade | null {
  // A rewind sets the clock above every one there was.
  const choices = choicesOf(store, nodeId, lastRewind(store).rev)
  // Going back to an older version is not one, so the version it left stays on offer.
  for (const [i, { rev, at, number, before, point }] of choices.entries()) {
    if (number === null || !newer(number, before, choices.slice(i + 1))) continue
    const made =
      point &&
      store.log.get<{ at: string }>('SELECT at FROM restore_points WHERE id = ? AND deleted_at IS NULL', [point])
    return made ? { rev, at, number, before, point, pointAt: made.at } : null
  }
  return null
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
  store.drain()
  const { view } = createView(store.db, { hideAgentHidden: false, app: null, link: null })
  const upgrades = view.list(appsTable).map((app) => upgradeOf(store, app.node_id as NodeId))
  return new Set(upgrades.flatMap((u) => (u && now.getTime() - Date.parse(u.at) <= 30 * day ? [u.point] : [])))
}
