import { requestIn } from '../../../../../server/src/core/notices'
import type { App } from './store'

export { requestIn }

/** The newest build failed because the app has to be moved to the new look first, which a person is told simply. */
export const needsLook = (app: Pick<App, 'latest'>): boolean =>
  app.latest?.issues.some((i) => i.code === 'no_look') ?? false

/** All that stopped the newest build is that npm could not be reached, so nobody has anything to fix. */
export const isOffline = (app: Pick<App, 'latest'>): boolean =>
  !!app.latest?.issues.length && app.latest.issues.every((i) => i.code === 'offline')

/** Why there is no app on screen. A build that failed or runs beside a live version is not here: that one shows. */
export type Standing = 'closed' | 'notLive' | 'takenDown' | 'building' | 'failed' | 'empty' | 'template' | 'ready'

type Facts = Pick<App, 'live' | 'building' | 'untouched'> & {
  readonly latest: Pick<NonNullable<App['latest']>, 'ok'> | null
  readonly access: Pick<App['access'], 'level'>
  readonly versions: readonly Pick<App['versions'][number], 'published'>[]
}

/** null: the app is live and shown. */
export function standingOf(app: Facts, developer: boolean): Standing | null {
  if (app.live) return null
  if (!developer && app.access.level === 'private') return 'closed'
  if (app.versions.some((v) => v.published)) return 'takenDown'
  if (!developer) return 'notLive'
  if (app.building) return 'building'
  if (!app.latest) return 'empty'
  if (!app.latest.ok) return 'failed'
  return app.untouched ? 'template' : 'ready'
}

type Waited = Pick<App['versions'][number], 'number' | 'requested' | 'published' | 'live'>

/**
 * The versions that wait to go live, newest first: the newest one built since what is live that never was, and the
 * one an agent asks for. With nothing live, "since" is since the newest one that was.
 */
export function waitingIn<V extends Waited>(app: {
  readonly live: { readonly number: number | null } | null
  readonly versions: readonly V[]
}): V[] {
  const floor = app.live?.number ?? app.versions.find((v) => v.published)?.number ?? 0
  const newer = app.versions.find((v) => !v.published && !v.live && (v.number ?? 0) > floor)
  const asked = requestIn(app)
  return app.versions.filter((v) => v === newer || v === asked)
}

type Numbered = Pick<App['versions'][number], 'number' | 'requested' | 'published'>

/**
 * What has become of the request a handed-out address names, for this person. null: it still waits for
 * them, and the question above the app says so itself. A project's apps do not say who may not see them,
 * so someone who is not the owner is told only that.
 */
export type Linked =
  | { readonly state: 'archived' }
  | { readonly state: 'live' | 'notOwner' | 'wasLive' | 'gone' }
  | { readonly state: 'replaced' | 'passed'; readonly by: number }
  /** No such version is here: the number may never have been one. `by`: the one waiting instead. */
  | { readonly state: 'unknown'; readonly by: number | null }

export function linkedRequest(
  app: { readonly live: { readonly number: number | null } | null; readonly versions: readonly Numbered[] },
  asked: number,
  may: { readonly archived: boolean; readonly owner: boolean },
): Linked | null {
  const live = app.live?.number ?? null
  if (may.archived) return { state: 'archived' }
  if (live === asked) return { state: 'live' }
  if (!may.owner) return { state: 'notOwner' }
  const waiting = requestIn(app)?.number
  if (waiting === asked) return null
  const named = app.versions.find((v) => v.number === asked)
  if (!named) return { state: 'unknown', by: waiting ?? null }
  if (waiting != null) return { state: 'replaced', by: waiting }
  if (live !== null && live > asked) return { state: 'passed', by: live }
  return { state: named.published ? 'wasLive' : 'gone' }
}
