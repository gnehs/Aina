import './app/app.css'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { can, isReadOnly, type NodeId, type ProjectId } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { relativeTime } from '../format'
import { iconOfKind } from '../icons'
import { Confirm, CopyField } from '../share/parts'

const t = text.app
const POLL_MS = 4000
const BUILDING_POLL_MS = 1000
/** Versions shown before the rest are folded away. */
const RECENT = 5

type App = Output<'apps.get'>
type Version = App['versions'][number]
type Used = Version['read'][number]

/** The app as it is now, asked again every few seconds while the page is visible, and sooner while it builds. */
function useApp(projectId: ProjectId, nodeId: NodeId) {
  const revision = useWorkspace((s) => s.revision)
  const [app, setApp] = useState<App | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const load = useCallback(async () => {
    const mine = ++latest.current
    try {
      const got = await api.call('apps.get', { projectId, nodeId })
      if (mine !== latest.current) return
      setApp(got)
      setFailed(false)
    } catch {
      if (mine === latest.current) setFailed(true)
    }
  }, [projectId, nodeId])
  useEffect(() => {
    void revision
    void load()
  }, [load, revision])
  const wait = app?.building ? BUILDING_POLL_MS : POLL_MS
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const timer = setInterval(tick, wait)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [load, wait])
  return { app, failed, load }
}

/** Opens in its own tab: it is another site, and this page stays to come back to. */
function OpenLink({
  href,
  label,
  primary,
  children,
}: {
  href: string
  label?: string
  primary?: boolean
  children: string
}) {
  return (
    <a
      className={primary ? 'button primary' : 'button small'}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label && `${label}${t.newTab}`}
    >
      {children}
      <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
      {label ? null : <span className="visually-hidden">{t.newTab}</span>}
    </a>
  )
}

/** What a version said it would read and write. `than` is the live version: what that one lacks is marked. */
function Uses({ version, than }: { version: Version; than: Version | undefined }) {
  const has = (list: readonly Used[] | undefined, u: Used) => !!list?.some((x) => x.nodeId === u.nodeId)
  const rows = [
    ...version.read.map((u) => ({ ...u, how: t.reads, fresh: !has(than?.read, u) && !has(than?.write, u) })),
    ...version.write.map((u) => ({ ...u, how: t.writes, fresh: !has(than?.write, u) })),
  ]
  if (!rows.length && !version.files) return <p className="app-uses-none">{t.asksForNothing}</p>
  return (
    <>
      <p className="field-label">{t.asksFor}</p>
      <ul className="app-uses">
        {rows.map((u) => {
          const Icon = iconOfKind(u.kind ?? '')
          return (
            <li key={`${u.how}${u.nodeId}`}>
              <Icon size={15} aria-hidden="true" />
              <span className="app-uses-name">{u.title ?? t.gone}</span>
              <span className="muted">{u.how}</span>
              {than && u.fresh ? <span className="badge">{t.isNew}</span> : null}
            </li>
          )
        })}
        {version.files ? (
          <li>
            <span className="app-uses-name">{t.files}</span>
            <span className="muted">{t.reads}</span>
            {than && !than.files ? <span className="badge">{t.isNew}</span> : null}
          </li>
        ) : null}
      </ul>
    </>
  )
}

function VersionRow({
  version,
  developer,
  onPublish,
  busy,
}: {
  version: Version
  developer: boolean
  onPublish: (() => void) | null
  busy: boolean
}) {
  const n = version.number ?? 0
  const again = version.published
  return (
    <li className="app-version" data-version={n}>
      <div className="app-version-text">
        <p className="app-version-name">
          {t.version(n)}
          {version.live ? <span className="badge">{t.live}</span> : null}
          {!version.live && again ? <span className="app-version-was">{t.wasLive}</span> : null}
        </p>
        <p className="app-version-message">{version.message.split('\n')[0]}</p>
        <p className="app-version-meta">{t.meta(version.by, relativeTime(version.at))}</p>
      </div>
      <div className="app-actions">
        {developer && version.previewUrl ? (
          <OpenLink href={version.previewUrl} label={t.previewOf(n)}>
            {t.preview}
          </OpenLink>
        ) : null}
        {onPublish ? (
          <button
            type="button"
            className="button small"
            disabled={busy}
            aria-label={again ? t.goBackOf(n) : t.publishOf(n)}
            onClick={onPublish}
          >
            {again ? t.goBack : t.publish}
          </button>
        ) : null}
      </div>
    </li>
  )
}

export default function AppView() {
  const route = useRoute()
  const id = route.name === 'node' ? route : null
  const project = useWorkspace((s) => s.projects.find((p) => p.id === id?.projectId))
  if (!id || !project) return null
  return (
    <AppPage
      key={id.nodeId}
      projectId={id.projectId}
      nodeId={id.nodeId}
      developer={can(project, 'develop')}
      owner={can(project, 'owner') && !isReadOnly(project)}
    />
  )
}

function AppPage(p: { projectId: ProjectId; nodeId: NodeId; developer: boolean; owner: boolean }) {
  const { projectId, nodeId, developer, owner } = p
  const { app, failed, load } = useApp(projectId, nodeId)
  const [asking, setAsking] = useState<Version | null>(null)
  const [takingDown, setTakingDown] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!app) {
    return failed ? (
      <p className="muted">
        {t.loadFailed}{' '}
        <button type="button" className="link-button" onClick={() => void load()}>
          {t.retry}
        </button>
      </p>
    ) : (
      <p className="muted late">{t.loading}</p>
    )
  }

  const { live, latest, versions, building } = app
  const running = versions.find((v) => v.live)

  /** Someone else may have written since this was read. The choice is still theirs to make: ask for the clock again. */
  const choose = async (version: Version | null) => {
    setBusy(true)
    const buildId = version?.buildId ?? null
    const send = (basis: number) => api.commit('apps.publish', { projectId, nodeId, basis, buildId })
    try {
      await send(app.basis).catch(async (e) => {
        if (failureOf(e).code !== 'conflict') throw e
        const now = await api.call('apps.get', { projectId, nodeId })
        // Only when nobody else chose in the meantime.
        if (now.live?.buildId !== app.live?.buildId) throw e
        return send(now.basis)
      })
      notify(version ? t.published(version.number ?? 0) : t.tookDown, { type: 'success' })
    } catch (e) {
      reportFailure(e)
    }
    await load()
    setBusy(false)
    setAsking(null)
    setTakingDown(false)
  }
  /** A version that was live once was agreed to then, so going back is one press. */
  const publisher = (v: Version) => (owner && !v.live ? () => (v.published ? void choose(v) : setAsking(v)) : null)
  const request = versions.find((v) => v.requested && !v.live && !v.published)
  const rows = (list: readonly Version[]) => (
    <ul className="app-versions">
      {list.map((v) => (
        <VersionRow key={v.buildId} version={v} developer={developer} onPublish={publisher(v)} busy={busy} />
      ))}
    </ul>
  )

  return (
    <div className="app-page">
      <section className="app-live" aria-labelledby="app-live">
        <div>
          <h2 id="app-live" className="app-heading">
            {live ? `${t.liveTitle}：${t.version(live.number ?? 0)}` : t.liveTitle}
          </h2>
          <p className="muted">
            {live ? t.meta(live.by, relativeTime(live.at)) : developer ? t.notLive : t.notLiveReader}
          </p>
        </div>
        <div className="app-actions">
          {live && owner ? (
            <button type="button" className="button ghost" disabled={busy} onClick={() => setTakingDown(true)}>
              {t.takeDown}
            </button>
          ) : null}
          {live?.url ? (
            <OpenLink href={live.url} primary>
              {t.open}
            </OpenLink>
          ) : null}
        </div>
      </section>
      {app.openable ? null : <p className="callout warning">{t.noAddress}</p>}

      {developer ? (
        <>
          {request?.requested ? (
            <section className="app-request" aria-label={t.asks(request.requested.by, request.number ?? 0)}>
              <p className="app-request-title">{t.asks(request.requested.by, request.number ?? 0)}</p>
              <p className="app-request-note">{request.requested.note}</p>
              <div className="app-actions">
                {request.previewUrl ? (
                  <OpenLink href={request.previewUrl} label={t.previewOf(request.number ?? 0)}>
                    {t.preview}
                  </OpenLink>
                ) : null}
                {owner ? (
                  <button
                    type="button"
                    className="button small primary"
                    disabled={busy}
                    aria-label={t.publishOf(request.number ?? 0)}
                    onClick={() => setAsking(request)}
                  >
                    {t.publish}
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          {building ? (
            <p className="app-building">
              <progress aria-label={t.building} />
              {t.building}
            </p>
          ) : null}
          {/* Says how a build went, not that one is running: the bar above does that. */}
          <div role="status">
            {!building && latest && !latest.ok ? (
              <p className="app-failed-title">{t.failed(latest.issues.length)}</p>
            ) : !building && latest?.number ? (
              <span className="visually-hidden">{t.built(latest.number)}</span>
            ) : null}
          </div>
          {!building && latest && !latest.ok ? (
            <div className="app-failed">
              <ul>
                {latest.issues.map((i) => (
                  <li key={i.text}>
                    {i.file ? <code>{t.place(i.file, i.line ?? null)}</code> : null}
                    <span>{i.message}</span>
                  </li>
                ))}
              </ul>
              <p className="muted">{t.failedBody}</p>
            </div>
          ) : null}

          <section aria-labelledby="app-versions">
            <h2 id="app-versions" className="app-heading">
              {t.versions}
            </h2>
            {versions.length ? (
              <>
                {rows(versions.slice(0, RECENT))}
                {versions.length > RECENT ? (
                  <details className="app-more">
                    <summary>{t.older(versions.length - RECENT)}</summary>
                    {rows(versions.slice(RECENT))}
                  </details>
                ) : null}
                <p className="app-hint">{owner ? t.previewHint : t.ownerPublishes}</p>
              </>
            ) : (
              <p className="muted">{t.noVersions}</p>
            )}
          </section>

          {app.runtimeErrors.length ? (
            <details className="app-more">
              <summary>{t.errors(app.runtimeErrors.length)}</summary>
              <ul className="app-errors">
                {app.runtimeErrors.map((e) => (
                  <li key={`${e.buildId}${e.message}${e.lastAt}`}>
                    <p>{e.message}</p>
                    <p className="app-version-meta">{t.errorMeta(e.number, e.count, relativeTime(e.lastAt))}</p>
                    {e.stack ? <pre>{e.stack}</pre> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <details className="app-more" open={versions.length <= 1}>
            <summary>{t.agentTitle}</summary>
            <p className="muted">{t.agentLead}</p>
            <CopyField label={t.repo} value={app.repo} copyLabel={t.copy} />
            <CopyField label={t.folder} value={app.folder} copyLabel={t.copy} />
          </details>
        </>
      ) : null}

      <AlertDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="dialog confirm">
          {asking ? (
            <>
              <AlertDialogTitle className="dialog-title">{t.publishTitle(asking.number ?? 0)}</AlertDialogTitle>
              <AlertDialogDescription className="dialog-description">{t.publishBody}</AlertDialogDescription>
              <Uses version={asking} than={running} />
              <div className="dialog-actions">
                <AlertDialogClose className="button">{t.cancel}</AlertDialogClose>
                <button type="button" className="button primary" disabled={busy} onClick={() => void choose(asking)}>
                  {t.publish}
                </button>
              </div>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
      <Confirm
        open={takingDown}
        title={t.takeDownTitle}
        body={t.takeDownBody}
        confirm={t.takeDown}
        onConfirm={() => void choose(null)}
        onClose={() => setTakingDown(false)}
      />
    </div>
  )
}
