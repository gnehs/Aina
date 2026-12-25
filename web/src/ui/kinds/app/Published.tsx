import { Button } from '@aina/ui'
import './app.css'
import { api } from '../../../api/client'
import { reportFailure, takeBack } from '../../../state/feedback'
import { text } from '../../../text'
import { shownAddress } from '../../format'
import { ActorAvatar, Ask } from '../../parts'
import { appNoticeId } from '../../share/AppNotices'
import type { App, AppStore } from './store'

const t = text.app.notice
type Notice = NonNullable<App['notice']>

/** What the owner has not seen yet of what an agent put live, with the way back. Above the app itself. */
export function Published({
  notice,
  store,
  busy,
  onBack,
  onTakeDown,
  rewind,
}: {
  rewind: App['rewind']
  notice: Notice
  store: AppStore
  busy: boolean
  onBack: (version: NonNullable<Notice['before']>) => void
  onTakeDown: () => void
}) {
  const { before, number, opened } = notice
  const seen = async () => {
    takeBack(appNoticeId(store.nodeId))
    const target = { projectId: store.projectId, nodeId: store.nodeId }
    await api.call('apps.dismiss_notice', { ...target, number }).catch(reportFailure)
    await store.load()
  }
  return (
    <Ask
      avatar={notice.actor ? <ActorAvatar actor={notice.actor} size={40} /> : null}
      title={t.title(notice.by, number)}
      actions={
        <>
          {before ? (
            <Button disabled={busy} onClick={() => onBack(before)}>
              {text.app.goBackOf(before.number)}
            </Button>
          ) : (
            <Button disabled={busy} onClick={onTakeDown}>
              {text.app.takeDown}
            </Button>
          )}
          {rewind?.number === number ? (
            <Button disabled={busy} onClick={() => store.say({ rewinding: rewind })}>
              {text.app.rewind.press}
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => void seen()}>
            {t.seen}
          </Button>
        </>
      }
    >
      <p className="app-asked-note">{text.joins.quoted(notice.message.split('\n')[0] ?? '')}</p>
      {opened.length ? (
        <>
          <p>{t.opened}</p>
          <ul className="app-notice-opened">
            {opened.map((address) => (
              <li key={address}>{shownAddress(address)}</li>
            ))}
          </ul>
        </>
      ) : null}
    </Ask>
  )
}
