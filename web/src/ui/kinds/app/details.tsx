import { AinaIcon, Button } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from '@ui-sdk/react/menu'
import { type ReactNode, type RefObject, useRef, useState } from 'react'
import './app.css'
import { text } from '../../../text'
import { relativeTime } from '../../format'
import { useDetails } from '../../main/Details'
import { chunk } from '../../OnDemand'
import { OnOpen } from '../../OnOpen'
import { ActorAvatar, Fold } from '../../parts'
import { CopyField } from '../../share/parts'
import { AccessSection } from './AccessSection'
import { useAccess } from './access'
import { addressOf, startOf } from './address'
import { InstallApp } from './InstallApp'
import type { LogsProps } from './Logs'
import { OpenLink, useChoosing } from './parts'
import { ReachSection } from './ReachSection'
import { requestIn, waitingIn } from './standing'
import { type AppStore, type Opened, useAppState, useOpened, type Version } from './store'

const t = text.app
/** Versions shown before the rest are folded away. */
const RECENT = 3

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
  const [installing, setInstalling] = useState(false)
  const liveMore = useRef<HTMLButtonElement>(null)
  if (!app) return null
  const { live, latest, versions, building } = app
  const asked = requestIn(app)
  const waiting = developer ? waitingIn(app) : []
  const rest = versions.filter((v) => !v.live && !waiting.includes(v))
  /** The live one among the versions, which only those who may see versions are told of. */
  const liveVersion = developer ? versions.find((v) => v.live) : undefined

  const look = (v: Version) => {
    store.show(v.buildId)
    // A drawer lies over the frame it just changed.
    if (!details.beside) details.setOpen(false)
  }
  /** Back to before this version went live, the data with it (Rewind.tsx). */
  const rewindItem = (n: number) =>
    owner && app.rewind?.number === n ? (
      <Item
        value="rewind"
        icon="history"
        disabled={choosing.busy}
        onSelect={() => {
          // A drawer lies over the question.
          if (!details.beside) details.setOpen(false)
          store.say({ rewinding: app.rewind })
        }}
      >
        {t.rewind.press}
      </Item>
    ) : null
  const previewItems = (v: Version, named: boolean) =>
    developer && v.previewUrl ? (
      <>
        <Item value="preview" icon="eye" onSelect={() => look(v)}>
          {named ? t.previewOf(v.number ?? 0) : t.preview}
        </Item>
        <Item value="preview-tab" icon="arrow-right-up" href={v.previewUrl}>
          {t.openPreview}
        </Item>
      </>
    ) : null
  /** `quiet`: the one that is live is the one to see at a glance. */
  const heading = (id: string, n: number, state: string, previewed: boolean, quiet = false) => (
    <h3 id={id} className="app-version-name">
      {t.version(n)} <span className={quiet ? 'badge muted' : 'badge'}>{state}</span>
      {previewed ? <span className="badge">{t.previewingNow}</span> : null}
    </h3>
  )
  const message = (v: { message: string }) => <p className="app-version-message">{v.message.split('\n')[0]}</p>
  const by = (v: Pick<Version, 'actor' | 'by' | 'at'>) => (
    <p className="app-version-meta app-version-by">
      {v.actor ? <ActorAvatar actor={v.actor} /> : null}
      <span>{t.meta(v.by, relativeTime(v.at))}</span>
    </p>
  )

  const waits = (v: Version) => {
    const n = v.number ?? 0
    const id = `app-waiting-${v.buildId}`
    const previewed = preview?.buildId === v.buildId
    return (
      <section key={v.buildId} className="app-version" data-version={n} aria-labelledby={id}>
        {heading(id, n, t.waiting, previewed, true)}
        {message(v)}
        {by(v)}
        {v.requested && v.buildId === asked?.buildId ? (
          <div className="app-version-asked">
            <p>{(owner ? t.asks : t.asksOwner)(v.requested.by, n)}</p>
            <p>{text.joins.quoted(v.requested.note)}</p>
          </div>
        ) : null}
        {owner ? null : <p className="app-hint">{t.ownerPublishes(app.autoPublish)}</p>}
        <div className="app-actions">
          {v.previewUrl ? (
            <Button small aria-label={t.previewOf(n)} aria-pressed={previewed} onClick={() => look(v)}>
              {t.preview}
            </Button>
          ) : null}
          {owner ? (
            <Button small disabled={choosing.busy} aria-label={t.publishOf(n)} onClick={() => choosing.publish(v)}>
              {t.publish}
            </Button>
          ) : null}
          {v.previewUrl ? (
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
      </section>
    )
  }

  const rows = (list: readonly Version[]) => (
    <ul className="app-versions">
      {list.map((v) => {
        const n = v.number ?? 0
        const line = v.message.split('\n')[0]
        return (
          <li key={v.buildId} className="app-version" data-version={n}>
            <div className="app-version-said">
              <p>
                <span className="app-version-number">{t.version(n)}</span>
                <span className="app-version-meta">{` · ${t.meta(v.by, relativeTime(v.at))}`}</span>
                {preview?.buildId === v.buildId ? <span className="badge">{t.previewingNow}</span> : null}
              </p>
              <p className="app-version-line" title={v.message}>
                {line}
              </p>
            </div>
            {owner || (developer && v.previewUrl) ? (
              <More label={t.versionActions(n)}>
                {previewItems(v, false)}
                {owner ? (
                  <Item
                    value="publish"
                    icon={v.published ? 'undo-left-round' : 'upload'}
                    disabled={choosing.busy}
                    onSelect={() => choosing.publish(v)}
                  >
                    {v.published ? t.goBack : t.publish}
                  </Item>
                ) : null}
                {rewindItem(n)}
              </More>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
  const listed = (list: readonly Version[]) => (
    <>
      {rows(list.slice(0, RECENT))}
      {list.length > RECENT ? <Fold title={t.older(list.length - RECENT)}>{rows(list.slice(RECENT))}</Fold> : null}
    </>
  )

  const n = live?.number ?? 0
  const address = addressOf(app, null) ?? ''
  return (
    <div className="app-details">
      {live ? (
        <section className="app-version" data-version={n} aria-labelledby="app-live">
          {heading('app-live', n, t.live, developer && preview?.buildId === live.buildId)}
          {developer ? message(live) : null}
          {by(live)}
          <div className="app-actions">
            <OpenLink href={startOf(address)}>{t.openInTab}</OpenLink>
            <More label={t.versionActions(n)} trigger={liveMore}>
              <Item value="install" icon="smartphone" onSelect={() => setInstalling(true)}>
                {t.install.press}
              </Item>
              {liveVersion ? previewItems(liveVersion, true) : null}
              {rewindItem(n)}
              {owner ? (
                <Item value="take-down" icon="forbidden-circle" disabled={choosing.busy} onSelect={choosing.takeDown}>
                  {t.takeDown}
                </Item>
              ) : null}
            </More>
          </div>
          <InstallApp
            address={address}
            link={app.access.link}
            open={installing}
            onClose={() => setInstalling(false)}
            onClosed={() => liveMore.current?.focus()}
          />
        </section>
      ) : (
        <section aria-labelledby="app-live">
          <h3 id="app-live" className="block-title">
            {t.liveTitle}
          </h3>
          <p className="app-version-meta">
            {developer || access?.access.level !== 'private' ? t.notLive : t.standing.closed}
          </p>
        </section>
      )}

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
          {waiting.map(waits)}
        </>
      ) : null}

      {access ? <AccessSection control={access} owner={owner} store={store} /> : null}
      <ReachSection store={store} owner={owner} />

      {developer && versions.some((v) => v.server) ? <BackendLogs key={store.nodeId} store={store} /> : null}

      {developer ? (
        <>
          {!versions.length ? (
            <section aria-labelledby="app-versions">
              <h3 id="app-versions" className="block-title">
                {t.versions}
              </h3>
              <p className="app-version-meta">{t.standing.empty}</p>
            </section>
          ) : !rest.length ? null : waiting.length ? (
            <section className="app-earlier">
              <Fold title={t.earlier(rest.length)}>{rows(rest)}</Fold>
            </section>
          ) : (
            <section aria-labelledby="app-versions">
              <h3 id="app-versions" className="block-title">
                {live ? t.earlierTitle : t.versions}
              </h3>
              {listed(rest)}
            </section>
          )}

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

const logsDialog = chunk<LogsProps>(() => import('./Logs'))

/** The way to what the app's server did. Nothing of it is read before it is asked for. */
function BackendLogs({ store }: { store: AppStore }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <section className="app-logs-line">
      <Button small onClick={() => setOpen(true)}>
        {t.logs.title}
      </Button>
      <OnOpen
        of={logsDialog}
        open={open}
        props={{ projectId: store.projectId, nodeId: store.nodeId, open, onClose: close }}
        onClose={close}
      />
    </section>
  )
}

/** The ⋯ beside a version: what there is no button for. */
function More({
  label,
  trigger,
  children,
}: {
  label: string
  trigger?: RefObject<HTMLButtonElement | null>
  children: ReactNode
}) {
  return (
    <Menu>
      <MenuTrigger ref={trigger} className="aina-icon-button app-more" aria-label={label} title={label}>
        <AinaIcon name="menu-dots" />
      </MenuTrigger>
      <MenuContent className="aina-menu" align="end" sideOffset={4} aria-label={label}>
        {children}
      </MenuContent>
    </Menu>
  )
}

/** `href`: it opens in a tab of its own, as a link. */
function Item({
  value,
  icon,
  href,
  disabled,
  onSelect,
  children,
}: {
  value: string
  icon: string
  href?: string
  disabled?: boolean
  onSelect?: () => void
  children: ReactNode
}) {
  return (
    <MenuItem
      value={value}
      className="aina-menu-item"
      disabled={disabled}
      onSelect={onSelect}
      // biome-ignore lint/a11y/useAnchorContent: the menu item puts its words in the link
      render={href ? <a href={href} target="_blank" rel="noopener noreferrer" /> : undefined}
    >
      <MenuItemIcon className="aina-menu-icon">
        <AinaIcon name={icon} />
      </MenuItemIcon>
      {children}
    </MenuItem>
  )
}
