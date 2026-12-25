import { AinaIcon, Button } from '@aina/ui'
import './app.css'
import { text } from '../../../text'
import { relativeTime } from '../../format'
import { useDetails } from '../../main/Details'
import { ActorAvatar, Fold } from '../../parts'
import { CopyField } from '../../share/parts'
import { AccessSection } from './AccessSection'
import { useAccess } from './access'
import { addressOf, startOf } from './address'
import { InstallApp } from './InstallApp'
import { OpenLink, useChoosing } from './parts'
import { ReachSection } from './ReachSection'
import { requestIn } from './standing'
import { type Opened, useAppState, useOpened, type Version } from './store'

const t = text.app
/** Versions shown before the rest are folded away. */
const RECENT = 5

/** What an app adds to the details column: what is live, its versions, and where its code goes. */
export default function Details() {
  const opened = useOpened()
  return opened ? <Body key={opened.store.nodeId} {...opened} /> : null
}

function Body({ store, developer, owner }: Opened) {
  const { app, preview } = useAppState(store)
  const choosing = useChoosing(store)
  const access = useAccess(store)
  const details = useDetails()
  if (!app) return null
  const { live, latest, versions, building } = app
  const newest = versions[0]
  const asked = requestIn(app)
  const waiting = live && newest && !newest.published ? newest : undefined

  const look = (v: Version) => {
    store.show(v.buildId)
    // A drawer lies over the frame it just changed.
    if (!details.beside) details.setOpen(false)
  }
  const previewButton = (v: Version) =>
    developer && v.previewUrl ? (
      <Button
        small
        aria-label={t.previewOf(v.number ?? 0)}
        aria-pressed={preview?.buildId === v.buildId}
        onClick={() => look(v)}
      >
        {t.preview}
      </Button>
    ) : null
  const publishButton = (v: Version) =>
    owner && !v.live ? (
      <Button
        small
        disabled={choosing.busy}
        aria-label={v.published ? t.goBackOf(v.number ?? 0) : t.publishOf(v.number ?? 0)}
        onClick={() => choosing.publish(v)}
      >
        {v.published ? t.goBack : t.publish}
      </Button>
    ) : null

  const rows = (list: readonly Version[]) => (
    <ul className="app-versions">
      {list.map((v) => {
        const n = v.number ?? 0
        return (
          <li key={v.buildId} className="app-version" data-version={n}>
            <p className="app-version-name">
              {t.version(n)}
              {v.live ? <span className="badge">{t.live}</span> : null}
              {!v.live && v.published ? <span className="app-version-was">{t.wasLive}</span> : null}
            </p>
            <p className="app-version-message">{v.message.split('\n')[0]}</p>
            <p className="app-version-meta">
              {v.actor ? <ActorAvatar actor={v.actor} /> : null} {t.meta(v.by, relativeTime(v.at))}
            </p>
            {v.requested && v.buildId === asked?.buildId ? (
              <div className="app-version-asked">
                <p>{(owner ? t.asks : t.asksOwner)(v.requested.by, n)}</p>
                <p>{text.joins.quoted(v.requested.note)}</p>
              </div>
            ) : null}
            <div className="app-actions">
              {previewButton(v)}
              {publishButton(v)}
              {owner && app.rewind?.number === n ? (
                <Button
                  small
                  disabled={choosing.busy}
                  onClick={() => {
                    // A drawer lies over the question.
                    if (!details.beside) details.setOpen(false)
                    store.say({ rewinding: app.rewind })
                  }}
                >
                  {t.rewind.press}
                </Button>
              ) : null}
              {developer && v.previewUrl ? (
                <a
                  className="aina-icon-button app-newtab"
                  href={v.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${t.previewOf(n)}${t.newTab}`}
                  title={t.openInTab}
                >
                  <AinaIcon name="arrow-right-up" />
                </a>
              ) : null}
            </div>
          </li>
        )
      })}
    </ul>
  )

  return (
    <div className="app-details">
      <section aria-labelledby="app-live">
        <h3 id="app-live" className="block-title">
          {live ? text.joins.labelled(t.liveTitle, t.version(live.number ?? 0)) : t.liveTitle}
        </h3>
        <p className="app-version-meta">
          {live?.actor ? <ActorAvatar actor={live.actor} /> : null}{' '}
          {live
            ? t.meta(live.by, relativeTime(live.at))
            : developer || access?.access.level !== 'private'
              ? t.notLive
              : t.standing.closed}
        </p>
        {waiting ? <p>{t.ready(waiting.number ?? 0)}</p> : null}
        {live ? (
          <div className="app-actions">
            <OpenLink href={startOf(addressOf(app, null) ?? '')}>{t.openInTab}</OpenLink>
            <InstallApp address={addressOf(app, null) ?? ''} link={app.access.link} />
            {owner ? (
              <Button small variant="ghost" disabled={choosing.busy} onClick={choosing.takeDown}>
                {t.takeDown}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
      {access ? <AccessSection control={access} owner={owner} store={store} /> : null}
      <ReachSection store={store} owner={owner} />

      {developer ? (
        <>
          {building ? (
            <p className="app-building">
              <progress aria-label={t.standing.building} />
              {t.standing.building}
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
              <p className="app-version-meta">{t.failedBody}</p>
            </div>
          ) : null}

          <section aria-labelledby="app-versions">
            <h3 id="app-versions" className="block-title">
              {t.versions}
            </h3>
            {versions.length ? (
              <>
                {rows(versions.slice(0, RECENT))}
                {versions.length > RECENT ? (
                  <Fold title={t.older(versions.length - RECENT)}>{rows(versions.slice(RECENT))}</Fold>
                ) : null}
                <p className="app-hint">{owner ? t.previewHint : t.ownerPublishes(app.autoPublish)}</p>
              </>
            ) : (
              <p className="app-version-meta">{t.standing.empty}</p>
            )}
          </section>

          {app.devUrl ? (
            <section aria-labelledby="app-dev">
              <h3 id="app-dev" className="block-title">
                {t.dev}
              </h3>
              <p className="app-version-meta">{t.devLead}</p>
              <CopyField label={t.devCommand} value={`cd ~/app/${app.folder} && aina-dev`} copyLabel={t.copy} />
              <div className="app-actions">
                <OpenLink href={app.devUrl}>{t.devOpen}</OpenLink>
              </div>
            </section>
          ) : null}

          {app.runtimeErrors.length ? (
            <Fold title={t.errors} count={app.runtimeErrors.length}>
              <ul className="app-errors">
                {app.runtimeErrors.map((e) => (
                  <li key={`${e.buildId}${e.message}${e.lastAt}`}>
                    <p>{e.message}</p>
                    <p className="app-version-meta">{t.errorMeta(e.number, e.count, relativeTime(e.lastAt))}</p>
                    {e.stack ? <pre>{e.stack}</pre> : null}
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}

          <Fold title={t.agentTitle} open={versions.length <= 1}>
            <p className="app-version-meta">{t.agentLead}</p>
            <CopyField label={t.repo} value={app.repo} copyLabel={t.copy} />
            <CopyField label={t.folder} value={app.folder} copyLabel={t.copy} />
          </Fold>
        </>
      ) : null}
      {choosing.dialogs}
    </div>
  )
}
