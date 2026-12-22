import './app/app.css'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useDetails } from '../main/Details'
import { addressOf, frameAllow, frameMessage, frameSandbox } from './app/address'
import { OpenLink, useChoosing } from './app/parts'
import { type App, type Opened, useAppState, useOpened, type Version } from './app/store'

const t = text.app
/** A frame that has said nothing for this long is taken not to be coming. */
const FRAME_TIMEOUT_MS = 15_000

/** The app itself, over all of the main area. Everything about it is in the details column (app/details.tsx). */
export default function View() {
  const opened = useOpened()
  return opened ? <Stage key={opened.store.nodeId} {...opened} /> : null
}

function Stage({ store, developer, owner }: Opened) {
  const { app, failed, preview } = useAppState(store)
  const title = useWorkspace((s) => {
    const tree = s.trees[store.projectId]
    return (tree?.status === 'ready' ? tree.nodes.find((n) => n.id === store.nodeId)?.title : null) ?? app?.title ?? ''
  })
  const revision = useWorkspace((s) => s.revision)
  const choosing = useChoosing(store)
  const details = useDetails()
  useEffect(() => {
    void revision
    void store.load()
  }, [store, revision])

  if (!app) {
    return (
      <div className="app-stage">
        {failed ? (
          <Note title={t.loadFailed}>
            <button type="button" className="button small" onClick={() => void store.load()}>
              {t.retry}
            </button>
          </Note>
        ) : (
          <Note title={t.loading} late />
        )}
      </div>
    )
  }

  const src = addressOf(app, preview)
  const shown = preview?.buildId ?? app.live?.buildId
  const broken = developer && !app.building && app.latest !== null && !app.latest.ok
  const problems = (
    <button type="button" className="button small" onClick={() => details.setOpen(true)}>
      {t.seeProblems}
    </button>
  )

  return (
    <div className="app-stage">
      {preview ? (
        <div className="app-bar" role="status">
          <p>{t.previewing(preview.number ?? 0)}</p>
          <button type="button" className="button small" onClick={() => store.show(null)}>
            {app.live ? t.backToLive : t.endPreview}
          </button>
        </div>
      ) : src && broken ? (
        <div className="app-bar" role="status">
          <p>{t.buildFailed}</p>
          {problems}
        </div>
      ) : null}
      {src ? (
        // A new version and another preview are each a new frame, so nothing of the one before stays.
        <Frame key={`${src} ${shown}`} src={src} title={title} />
      ) : (
        <Nothing
          app={app}
          developer={developer}
          owner={owner}
          busy={choosing.busy}
          onPublish={choosing.publish}
          onPreview={(v) => store.show(v.buildId)}
          onDetails={() => details.setOpen(true)}
          problems={broken ? problems : null}
        />
      )}
      {choosing.dialogs}
    </div>
  )
}

function Frame({ src, title }: { src: string; title: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  /** Where in the app its page is. The frame itself says so, and goes there again when it is put in anew. */
  const [path, setPath] = useState(src)
  const frame = useRef<HTMLIFrameElement>(null)
  const at = useRef(src)
  const again = useCallback(() => {
    setPath(at.current)
    setState('loading')
    setAttempt((n) => n + 1)
  }, [])
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (e.source === null || e.source !== frame.current?.contentWindow) return
      const said = frameMessage(e.data, src, location.href)
      if (!said) return
      at.current = said.path
      if (said.aina === 'load') again()
    }
    window.addEventListener('message', heard)
    return () => window.removeEventListener('message', heard)
  }, [src, again])
  useEffect(() => {
    if (state !== 'loading' || attempt < 0) return
    const timer = setTimeout(() => setState('failed'), FRAME_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [state, attempt])
  return (
    <div className="app-frame">
      <iframe
        key={attempt}
        ref={frame}
        src={path}
        title={title}
        sandbox={frameSandbox}
        allow={frameAllow}
        referrerPolicy="no-referrer"
        onLoad={() => setState('ready')}
      />
      {state === 'loading' ? (
        <div className="app-cover">
          <Note title={t.loading} late />
        </div>
      ) : state === 'failed' ? (
        <div className="app-cover">
          <Note title={t.frameFailed}>
            <button type="button" className="button small" onClick={again}>
              {t.retry}
            </button>
            <OpenLink href={src}>{t.openInTab}</OpenLink>
          </Note>
        </div>
      ) : null}
    </div>
  )
}

/** Why there is no page to show, and what this person can do about it. */
function Nothing(p: {
  app: App
  developer: boolean
  owner: boolean
  busy: boolean
  onPublish: (v: Version) => void
  onPreview: (v: Version) => void
  onDetails: () => void
  problems: ReactNode
}) {
  const { app, developer, owner } = p
  const newest = app.versions[0]
  const takenDown = app.versions.some((v) => v.published)
  if (!developer) {
    const open = app.access.level !== 'private'
    return <Note title={!open ? t.notOpenTitle : takenDown ? t.takenDown : t.notLiveTitle} />
  }
  if (!newest) {
    if (app.building) return <Note title={t.building} />
    return p.problems ? (
      <Note title={t.buildFailed}>{p.problems}</Note>
    ) : (
      <Note title={t.noVersions}>
        <button type="button" className="button small" onClick={p.onDetails}>
          {t.agentTitle}
        </button>
      </Note>
    )
  }
  return (
    <Note title={takenDown ? t.takenDown : t.notLiveTitle} body={p.problems ? t.buildFailed : undefined}>
      {owner ? (
        <button type="button" className="button small primary" disabled={p.busy} onClick={() => p.onPublish(newest)}>
          {t.publishNewest}
        </button>
      ) : null}
      {newest.previewUrl ? (
        <button type="button" className="button small" onClick={() => p.onPreview(newest)}>
          {t.previewNewest}
        </button>
      ) : null}
      {p.problems}
    </Note>
  )
}

function Note({ title, body, late, children }: { title: string; body?: string; late?: boolean; children?: ReactNode }) {
  return (
    <div className={late ? 'app-note late' : 'app-note'}>
      <p className="app-note-title">{title}</p>
      {body ? <p className="muted">{body}</p> : null}
      {children ? <div className="app-actions">{children}</div> : null}
    </div>
  )
}
