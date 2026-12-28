/** The 「版本」 page of an APP's details: how the last build went, what waits to go live, and every version. */
import { AinaIcon, Button } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import { text } from '../../../text'
import { relativeTime } from '../../format'
import { useDetails } from '../../main/Details'
import { ActorAvatar, Fold } from '../../parts'
import type { useChoosing } from './parts'
import { needsLook, requestIn, waitingIn } from './standing'
import { type AppStore, useAppState, type Version } from './store'

const t = text.app
/** Versions listed before the rest are folded away. */
const LISTED = 20

/** How the last build went, when it failed. It stands in the live region the details keep (details.tsx). */
export function BuildProblems({ store }: { store: AppStore }) {
  const { app } = useAppState(store)
  const latest = app?.latest
  if (!app || app.building || !latest || latest.ok) return null
  const problems = (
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
  )
  // Said in plain words above (details.tsx). The list is what the agent works from.
  return needsLook(app) ? (
    <Fold title={t.forAgent} count={latest.issues.length}>
      {problems}
    </Fold>
  ) : (
    problems
  )
}

export function VersionsPage({
  store,
  owner,
  choosing,
}: {
  store: AppStore
  owner: boolean
  choosing: ReturnType<typeof useChoosing>
}) {
  const { app, preview } = useAppState(store)
  const details = useDetails()
  if (!app) return null
  const { versions, building } = app
  const asked = requestIn(app)
  const waiting = waitingIn(app)
  const listed = [...versions.filter((v) => v.live), ...versions.filter((v) => !v.live && !waiting.includes(v))]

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

  const waits = (v: Version) => {
    const n = v.number ?? 0
    const id = `app-waiting-${v.buildId}`
    const previewed = preview?.buildId === v.buildId
    return (
      <section key={v.buildId} className="app-version" data-version={n} aria-labelledby={id}>
        <h3 id={id} className="app-version-name">
          {t.version(n)} <span className="badge muted">{t.waiting}</span>
          {previewed ? <span className="badge">{t.previewingNow}</span> : null}
        </h3>
        <p className="app-version-message">{v.message.split('\n')[0]}</p>
        <p className="app-version-meta app-version-by">
          {v.actor ? <ActorAvatar actor={v.actor} /> : null}
          <span>{t.meta(v.by, relativeTime(v.at))}</span>
        </p>
        {v.requested && v.buildId === asked?.buildId ? (
          <div className="app-version-asked">
            <p>{(owner ? t.asks : t.asksOwner)(v.requested.by, n)}</p>
            <p>{text.joins.quoted(v.requested.note)}</p>
          </div>
        ) : null}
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
        return (
          <li key={v.buildId} className="app-version" data-version={n}>
            <div className="app-version-said">
              <p>
                <span className="app-version-number">{t.version(n)}</span>
                {v.live ? <span className="badge">{t.live}</span> : null}
                <span className="app-version-meta">{` · ${t.meta(v.by, relativeTime(v.at))}`}</span>
                {preview?.buildId === v.buildId ? <span className="badge">{t.previewingNow}</span> : null}
              </p>
              <p className="app-version-line" title={v.message}>
                {v.message.split('\n')[0]}
              </p>
            </div>
            {owner || v.previewUrl ? (
              <More label={t.versionActions(n)}>
                {v.previewUrl ? (
                  <>
                    <Item value="preview" icon="eye" onSelect={() => look(v)}>
                      {t.preview}
                    </Item>
                    <Item value="preview-tab" icon="arrow-right-up" href={v.previewUrl}>
                      {t.openPreview}
                    </Item>
                  </>
                ) : null}
                {owner && !v.live ? (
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
                {owner && v.live ? (
                  <Item value="take-down" icon="forbidden-circle" disabled={choosing.busy} onSelect={choosing.takeDown}>
                    {t.takeDown}
                  </Item>
                ) : null}
              </More>
            ) : null}
          </li>
        )
      })}
    </ul>
  )

  return (
    <>
      {building ? (
        <p className="app-building">
          <progress aria-label={t.standing.building} />
          {t.standing.building}
        </p>
      ) : null}
      {owner ? null : <p className="app-hint">{t.ownerPublishes(app.autoPublish)}</p>}
      {waiting.map(waits)}
      {versions.length ? null : <p className="app-version-meta">{t.standing.empty}</p>}
      {listed.length ? (
        <section aria-label={t.page.versions}>
          {rows(listed.slice(0, LISTED))}
          {listed.length > LISTED ? (
            <Fold title={t.older(listed.length - LISTED)}>{rows(listed.slice(LISTED))}</Fold>
          ) : null}
        </section>
      ) : null}
    </>
  )
}

/** The ⋯ beside a version: what there is no button for. */
function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu>
      <MenuTrigger className="aina-icon-button app-more" aria-label={label} title={label}>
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
