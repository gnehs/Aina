/**
 * The last newer version of an app that went live, while the project can still be gone back to before it
 * (docs/decisions/71). What the screens offer and what retention keeps are both read from here. All of it is
 * read from log.db: `store.drain()` comes first.
 */
import type { ActorSnapshot } from '../core/actor'
import { appsTable, libraryTables } from '../core/apps'
import type { NodeId, RestorePointId } from '../core/ids'
import { createView, type ReadView } from '../gate/view'
import type { ProjectStore } from '../store/project-store'
import { builds } from './builds'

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

/** An app that the way back takes along, because it was given another version since. */
export type AlongWith = {
  readonly nodeId: NodeId
  readonly title: string
  /** The version it goes back to. null: it was not live then, or not there. */
  readonly to: number | null
}

/** The other apps whose live version was another one at the clock `rev`, as far as they are still there. */
export function othersBackFrom(store: ProjectStore, view: ReadView, nodeId: NodeId, rev: number): AlongWith[] {
  // Asked of the rows, as undoing a change also gives an app another version.
  const rows = store.log.all<{ row_key: string; before: string | null }>(
    'SELECT row_key, before, min(rev) FROM change_rows WHERE tbl = ? AND rev > ? GROUP BY row_key ORDER BY min(rev)',
    [appsTable.name, rev],
  )
  return rows.flatMap(({ row_key, before }) => {
    const [id] = JSON.parse(row_key) as [NodeId]
    const node = view.findNode(id)
    const was = before === null ? null : (JSON.parse(before) as { live: string | null }).live
    if (id === nodeId || !node || (view.get(appsTable, { node_id: id })?.live ?? null) === was) return []
    return [{ nodeId: id, title: node.title, to: was === null ? null : (builds.find(store, was)?.number ?? null) }]
  })
}

/** As many changes as are counted, and as many rows of them. */
export const writesCounted = 1000
export const rowsCounted = 10_000

/**
 * What is counted as data: one row of the history for each thing somebody would call one. The rest of what a
 * change writes comes along with these or arranges them (a file's version, a table's columns and views, the
 * order and the sizes of a sheet), and would make one file two and one new table five. Pages are left out for
 * the same reason: each is a change of its own already.
 */
const dataTables = {
  /** A row of a database, which people count in rows. */
  rows: '_aina_db_rows',
  /** A cell, a block of a doc and a file. Ten cells may well be one row to whoever filled them in. */
  places: ['_aina_sheet_cells', '_aina_doc_blocks', libraryTables.files],
} as const

export type Amount = {
  readonly count: number
  /** There is more than is counted. */
  readonly more: boolean
  /** `rows`: all of it is rows of databases. */
  readonly unit: 'rows' | 'places'
}

export type Writer = {
  /** Written by the app itself, through whoever had it open or what runs it. */
  readonly app: boolean
  /** Who, as last written down. Says nothing where `app` does. */
  readonly actor: ActorSnapshot
  readonly count: number
  /** How much data that was, where it is more than `count` says. The same row written twice counts twice. */
  readonly amount: Amount | null
}

const amountOf = (count: number, rowsOnly: boolean, changes: number): Amount | null =>
  count > changes
    ? { count: Math.min(count, rowsCounted), more: count > rowsCounted, unit: rowsOnly ? 'rows' : 'places' }
    : null

/**
 * The changes to the content after the clock `rev`, by who made them. Choosing what is live is not one. A push is,
 * as the code goes back too, but by itself it is no data: null when there was nothing else.
 */
export function writesSince(store: ProjectStore, nodeId: NodeId, rev: number) {
  const groups = store.log.all<{ app: number; actor: string; count: number; pushes: number; ids: string }>(
    `SELECT own AS app, actor, count(*) AS count, sum(change IS 'app_pushed') AS pushes, json_group_array(id) AS ids, max(rev) FROM (
       SELECT id, rev, actor, actor_key, json_extract(detail, '$.change') AS change,
         json_extract(via, '$.appId') IS ? AS own
       FROM changes WHERE rev > ? AND kind = 'content' AND change IS NOT 'app_published'
       ORDER BY rev LIMIT ?
     )
     GROUP BY own, iif(own, '', actor_key), iif(own, '', json_extract(actor, '$.persona.id'))
     ORDER BY own DESC, count DESC`,
    [nodeId, rev, writesCounted + 1],
  )
  const changes = groups.reduce((sum, g) => sum + g.count, 0)
  if (groups.every((g) => g.count === g.pushes)) return null
  const more = changes > writesCounted
  // One change can hold a hundred thousand rows, so each writer's are read up to the limit and no further.
  const dataIn = (ids: string) => {
    const { rows, all } = store.log.get<{ rows: number; all: number }>(
      `SELECT count(*) AS "all", count(iif(tbl = ?, 1, NULL)) AS rows FROM (
         SELECT r.tbl FROM json_each(?) AS c CROSS JOIN change_rows AS r ON r.change_id = c.value
         WHERE r.tbl IN (?, ?, ?, ?) LIMIT ?
       )`,
      [dataTables.rows, ids, dataTables.rows, ...dataTables.places, rowsCounted + 1],
    ) ?? { rows: 0, all: 0 }
    return { all, rowsOnly: rows === all }
  }
  // Past what is counted, a writer's part is not known, and neither is how much data that was.
  const data = groups.map((g) => (more ? { all: 0, rowsOnly: true } : dataIn(g.ids)))
  const writers = groups.map((g, i): Writer => {
    const { all, rowsOnly } = data[i] ?? { all: 0, rowsOnly: true }
    const actor = JSON.parse(g.actor) as ActorSnapshot
    return { app: g.app === 1, actor, count: g.count, amount: amountOf(all, rowsOnly, g.count) }
  })
  const amount = amountOf(
    data.reduce((sum, d) => sum + d.all, 0),
    data.every((d) => d.rowsOnly),
    changes,
  )
  return { total: Math.min(changes, writesCounted), more, amount, writers }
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
