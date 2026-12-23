import type { App } from './store'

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
