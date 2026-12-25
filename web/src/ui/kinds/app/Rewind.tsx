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
import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { actorName, notify, takeBack } from '../../../state/feedback'
import { text } from '../../../text'
import { absoluteTime } from '../../format'
import { iconOfKind } from '../../icons'
import { ActorAvatar } from '../../parts'
import { rewindTo } from '../../rewind'
import { appNoticeId } from '../../share/AppNotices'
import { type AppStore, type Rewind, useAppState } from './store'

const t = text.app.rewind
const AppIcon = iconOfKind('app')

export function RewindDialog({ store }: { store: AppStore }) {
  const { app, rewinding } = useAppState(store)
  const offered = app?.rewind ?? null
  /** As last read. It is what the question says and what pressing the button sends, also while it closes. */
  const [asked, setAsked] = useState<Rewind | null>(null)
  if (rewinding && offered?.point === rewinding.point && offered !== asked) setAsked(offered)
  const open = rewinding !== null && asked?.point === rewinding.point
  useEffect(() => {
    if (rewinding) void store.load()
  }, [store, rewinding])

  // Another version is offered now, or none: what they were about to agree to is not there to be had.
  const live = app?.live?.number ?? 0
  const gone = rewinding !== null && app !== null && offered?.point !== rewinding.point
  useEffect(() => {
    const was = store.get().rewinding
    if (!gone || !was) return
    store.say({ rewinding: null })
    notify(live > was.number ? t.overtaken(live) : t.gone, { type: 'warning' })
  }, [store, gone, live])

  const go = async ({ point, name, at, number }: Rewind) => {
    const { projectId, nodeId } = store
    if (!(await rewindTo(projectId, point, text.timeMachine.pointLabel(name, absoluteTime(at))))) return
    store.show(null)
    // They have answered what was said of this version as well.
    takeBack(appNoticeId(nodeId))
    await api.call('apps.dismiss_notice', { projectId, nodeId, number }).catch(() => {})
    await store.load()
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && store.say({ rewinding: null })}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        {asked ? (
          <>
            <AlertDialogTitle className="aina-dialog-title">{t.title(asked.number)}</AlertDialogTitle>
            <AlertDialogDescription render={<div className="aina-dialog-description app-rewind" />}>
              <Losses asked={asked} title={app?.title ?? ''} />
            </AlertDialogDescription>
            <div className="aina-inline" data-end="">
              <AlertDialogClose className="aina-button" autoFocus>
                {text.timeMachine.confirmCancel}
              </AlertDialogClose>
              <AlertDialogClose className="aina-button" data-variant="primary" onClick={() => void go(asked)}>
                {t.confirm}
              </AlertDialogClose>
            </div>
          </>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function Losses({ asked, title }: { asked: Rewind; title: string }) {
  const { at, more, total, amount, writers, others, before } = asked
  return (
    <>
      <p>{(more ? t.leadMore : t.lead)(absoluteTime(at), t.changed(total, more, amount))}</p>
      <ul>
        {writers.map((w) => {
          // Past what is counted, only who is in it is said.
          const changed = more ? null : t.changed(w.count, false, w.amount)
          const { actor } = w
          return (
            <li key={w.app ? 'app' : JSON.stringify(actor)}>
              {w.app ? <AppIcon size={20} /> : <ActorAvatar actor={actor} size={actor.kind === 'agent' ? 16 : 20} />}
              <span>
                {w.app
                  ? t.byApp(title, changed)
                  : actor.kind === 'automation'
                    ? t.byAutomation(changed)
                    : t.bySomeone(actorName(actor), changed)}
              </span>
            </li>
          )
        })}
      </ul>
      {others.length ? (
        <>
          <p>{t.version(before)}</p>
          <ul>
            {others.map((o) => (
              <li key={o.nodeId}>
                <AppIcon size={20} />
                <span>{t.other(o.title, o.to)}</span>
              </li>
            ))}
          </ul>
          <p>{t.rest}</p>
        </>
      ) : (
        <p>{text.joins.passage([t.version(before), t.rest])}</p>
      )}
      <p className="dialog-reassure">{t.undo}</p>
    </>
  )
}
