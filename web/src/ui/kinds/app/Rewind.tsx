/**
 * Back to before the last newer version went live, the data with it (docs/decisions/71). What goes is said
 * first, as it stands: the app is read again when the question opens, and keeps being read while it is open.
 */
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useEffect } from 'react'
import { api } from '../../../api/client'
import { actorName, takeBack } from '../../../state/feedback'
import { text } from '../../../text'
import { absoluteTime } from '../../format'
import { iconOfKind } from '../../icons'
import { ActorAvatar } from '../../parts'
import { rewindTo } from '../../rewind'
import { appNoticeId } from '../../share/AppNotices'
import { type App, type AppStore, useAppState } from './store'

const t = text.app.rewind
const AppIcon = iconOfKind('app')
type Offer = NonNullable<App['rewind']>

export function RewindDialog({ store }: { store: AppStore }) {
  const { app, rewinding } = useAppState(store)
  const offer = app?.rewind ?? null
  const open = rewinding && offer !== null
  useEffect(() => {
    if (rewinding) void store.load()
  }, [store, rewinding])
  // Gone while it was asked about, or before it could be: the question does not come back with a later one.
  const gone = rewinding && app !== null && offer === null
  useEffect(() => {
    if (gone) store.say({ rewinding: false })
  }, [store, gone])

  const go = async ({ point, name, at, number }: Offer) => {
    const { projectId, nodeId } = store
    if (!(await rewindTo(projectId, point, text.timeMachine.pointLabel(name, absoluteTime(at))))) return
    store.show(null)
    // They have answered what was said of this version as well.
    takeBack(appNoticeId(nodeId))
    await api.call('apps.dismiss_notice', { projectId, nodeId, number }).catch(() => {})
    await store.load()
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && store.say({ rewinding: false })}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        {offer ? (
          <>
            <AlertDialogTitle className="aina-dialog-title">{t.title(offer.number)}</AlertDialogTitle>
            <AlertDialogDescription className="aina-dialog-description">
              {(offer.more ? t.leadMore : t.lead)(absoluteTime(offer.at), offer.total)}
            </AlertDialogDescription>
            <ul className="app-uses app-rewind-writes">
              {offer.writers.map((w) => {
                // Past what is counted, only who is in it is said.
                const count = offer.more ? null : w.count
                const who = w.app ? null : w.actor
                return (
                  <li key={who ? JSON.stringify(who) : 'app'}>
                    {who ? <ActorAvatar actor={who} /> : <AppIcon size={20} />}
                    <span className="app-uses-name">
                      {!who
                        ? t.byApp(app?.title ?? '', count)
                        : who.kind === 'automation'
                          ? t.byAutomation(count)
                          : t.bySomeone(actorName(who), count)}
                    </span>
                  </li>
                )
              })}
            </ul>
            <p className="aina-dialog-description">
              {text.joins.passage([t.version(offer.before), t.rest])}
              <span className="dialog-reassure">{t.undo}</span>
            </p>
            <div className="aina-inline" data-end="">
              <AlertDialogClose className="aina-button" autoFocus>
                {text.timeMachine.confirmCancel}
              </AlertDialogClose>
              <AlertDialogClose className="aina-button" data-variant="primary" onClick={() => void go(offer)}>
                {t.confirm}
              </AlertDialogClose>
            </div>
          </>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}
