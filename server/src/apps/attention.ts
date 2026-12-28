/**
 * What the apps of a project have to say to the page of notifications (docs/decisions/76). Read from the
 * project's files, so it is kept until something there was written: the page asks every few seconds.
 */
import { appsTable, type BuildIssue, isReady } from '../core/apps'
import type { NodeId } from '../core/ids'
import { requestIn } from '../core/notices'
import type { ReadView } from '../gate/view'
import type { ProjectStore } from '../store/project-store'
import { builds } from './builds'
import { runLimits } from './runs'

/** The versions of an app as `requestIn` reads them, newest first. */
export const askedOf = (store: ProjectStore, node: NodeId) => ({
  versions: builds.ready(store, node).map((b) => ({ id: b.id, requested: b.requested, published: b.kept })),
})

/** The same thing gone wrong, however many times. */
export type Went = { readonly said: string; readonly count: number; readonly lastAt: string }

export type AppFacts = {
  readonly nodeId: NodeId
  readonly title: string
  readonly icon: string | null
  /** An agent asks to see its newest request live. */
  readonly requested: boolean
  /** Its live or its newest version declares a service it calls. */
  readonly connects: boolean
  /**
   * The newest version could not be built, and nothing tries it again by itself. `needsLook`: for want of a
   * look, which its reader is told in their own words. `live` then: a version of it is still being used.
   */
  readonly buildFailed: (Went & { readonly needsLook?: { readonly live: boolean } }) | null
  /** Of the live version: what went wrong in browsers, and on its server since `runLimits.days` ago. */
  readonly errors: readonly (Went & { readonly hash: string })[]
  readonly failures: readonly (Went & { readonly failure: string })[]
}

const lineOf = (i: BuildIssue | undefined) => (i ? `${i.file ? `${i.file}: ` : ''}${i.message}` : '')

function buildFailed(store: ProjectStore, node: NodeId, live: boolean): AppFacts['buildFailed'] {
  const latest = builds.latest(store, node)
  // An input left out is Aina's own trouble, which is tried again (service.ts).
  if (!latest || isReady(latest) || latest.input === '') return null
  const { count } = store.log.get<{ count: number }>(
    `SELECT count(*) AS count FROM app_builds WHERE node_id = ? AND number IS NULL AND at >
       coalesce((SELECT max(at) FROM app_builds WHERE node_id = ? AND number IS NOT NULL), '')`,
    [node, node],
  ) ?? { count: 1 }
  const needsLook = latest.issues.some((i) => i.code === 'no_look') && { needsLook: { live } }
  return { said: lineOf(latest.issues[0]), count, lastAt: latest.at, ...needsLook }
}

function factsOf(store: ProjectStore, view: ReadView, now: Date): AppFacts[] {
  const since = new Date(now.getTime() - runLimits.days * 86_400_000).toISOString()
  return view.list(appsTable).flatMap((app) => {
    const nodeId = app.node_id as NodeId
    const node = view.findNode(nodeId)
    if (!node) return []
    const ready = builds.ready(store, nodeId)
    const live = app.live ? builds.find(store, app.live) : null
    const errors = store.log.all<{ hash: string; said: string; count: number; lastAt: string }>(
      `SELECT hash, message AS said, count, last_at AS lastAt FROM app_errors
       WHERE node_id = ? AND build_id = ? ORDER BY last_at DESC LIMIT 20`,
      [nodeId, app.live ?? ''],
    )
    // With one max() SQLite takes the other columns from the row that has it. Runs of automations are theirs.
    const failures = store.log.all<{ failure: string; said: string; count: number; lastAt: string }>(
      `SELECT failure, coalesce(places, '') AS said, count(*) AS count, max(at) AS lastAt FROM app_runs
       WHERE node_id = ? AND mode = 'live' AND build = ? AND failure IS NOT NULL AND who NOT LIKE 'trigger %'
         AND at >= ? GROUP BY failure`,
      [nodeId, app.live ?? '', since],
    )
    return [
      {
        nodeId,
        title: node.title,
        icon: node.icon,
        requested: !!requestIn(askedOf(store, nodeId)),
        connects: Boolean((live && isReady(live) && live.manifest.connect) || ready[0]?.manifest.connect),
        buildFailed: buildFailed(store, nodeId, app.live !== null),
        errors,
        failures,
      },
    ]
  })
}

/**
 * Kept for each open project until the tree or the apps changed (the clock), its log was written to
 * (builds, requests and errors touch nothing else) or the day turned (old runs drop out). Only for readers
 * who see every node, which people are: what one of them was told, all may be.
 */
export function createAttention() {
  const kept = new WeakMap<ProjectStore, { readonly mark: string; readonly facts: readonly AppFacts[] }>()
  return (store: ProjectStore, view: ReadView, now: Date): readonly AppFacts[] => {
    const written = store.log.get<{ n: number }>('SELECT total_changes() AS n')?.n ?? 0
    const mark = `${view.basis()} ${written} ${now.toISOString().slice(0, 10)}`
    const have = kept.get(store)
    if (have?.mark === mark) return have.facts
    const facts = factsOf(store, view, now)
    kept.set(store, { mark, facts })
    return facts
  }
}
