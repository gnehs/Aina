import { Button } from '@aina/ui'
import './app.css'
import { text } from '../../../text'
import { ActorAvatar, Ask } from '../../parts'
import type { App, Version } from './store'

const t = text.app

/**
 * An agent asks the owner to put a version live: who, why, and who can open it after. Above the app itself, and
 * among what waits on the project's own page, where `name` says which app it is.
 */
export function Request(p: {
  asked: Version
  app: App
  name?: string
  previewing: boolean
  busy: boolean
  onPublish: () => void
  onPreview: (on: boolean) => void
  onIgnore: () => void
}) {
  const { asked, app, previewing } = p
  const { requested } = asked
  if (!requested) return null
  const n = asked.number ?? 0
  return (
    <Ask
      avatar={requested.actor ? <ActorAvatar actor={requested.actor} size={40} /> : null}
      title={t.asks(requested.by, n, p.name)}
      actions={
        <>
          <Button variant="primary" disabled={p.busy} aria-label={t.publishOf(n)} onClick={p.onPublish}>
            {t.publish}
          </Button>
          {asked.previewUrl ? (
            <Button aria-label={previewing ? undefined : t.previewOf(n)} onClick={() => p.onPreview(!previewing)}>
              {previewing ? t.endPreview : t.preview}
            </Button>
          ) : null}
          <Button variant="ghost" disabled={p.busy} aria-label={t.ignoreOf(n)} onClick={p.onIgnore}>
            {t.ignore}
          </Button>
        </>
      }
    >
      <p className="app-asked-note">{text.joins.quoted(requested.note)}</p>
      <p role="status">{previewing ? t.asksPreviewing : t.opensTo(app.access, !app.live)}</p>
    </Ask>
  )
}
