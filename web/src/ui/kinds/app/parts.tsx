import { AinaIcon, Button, ButtonLink } from '@aina/ui'
/** What the main area and the details column share: the link to a new tab, and putting a version live. */
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, notify, reportFailure } from '../../../state/feedback'
import { linkAnswered } from '../../../state/router'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import { Confirm } from '../../share/parts'
import { AskedConnections } from './Connections'
import { Packages } from './Packages'
import { notAgreed } from './reach'
import { SiteList } from './Sites'
import type { AppStore, Version } from './store'

const t = text.app

/** Opens in its own tab: this page stays to come back to. */
export function OpenLink({ href, label, children }: { href: string; label?: string; children: string }) {
  return (
    <ButtonLink small href={href} target="_blank" rel="noopener noreferrer" aria-label={label && `${label}${t.newTab}`}>
      {children}
      <AinaIcon name="arrow-right-up" />
      {label ? null : <span className="visually-hidden">{t.newTab}</span>}
    </ButtonLink>
  )
}

type Used = Version['read'][number]

/** What a version said it would read and write. `than` is the live version: what that one lacks is marked. */
function Uses({ version, than }: { version: Version; than: Version | undefined }) {
  const has = (list: readonly Used[] | undefined, u: Used) => !!list?.some((x) => x.nodeId === u.nodeId)
  // What it writes it may read too, and is listed once.
  const rows = [
    ...version.read
      .filter((u) => !has(version.write, u))
      .map((u) => ({ ...u, how: t.reads, fresh: !has(than?.read, u) && !has(than?.write, u) })),
    ...version.write.map((u) => ({ ...u, how: t.writes, fresh: !has(than?.write, u) })),
  ]
  return (
    <>
      <p className="aina-label">{t.asksFor}</p>
      <ul className="app-uses">
        {rows.map((u) => {
          const Icon = iconOfKind(u.kind ?? '')
          return (
            <li key={u.nodeId}>
              <Icon size={16} />
              <span className="app-uses-name">{u.title ?? t.gone}</span>
              <span className="muted">{u.how}</span>
              {than && u.fresh ? <span className="badge">{t.isNew}</span> : null}
            </li>
          )
        })}
        {version.files ? (
          <li>
            <AinaIcon name="folder-with-files" />
            <span className="app-uses-name">{t.files}</span>
            <span className="muted">{t.reads}</span>
            {than && !than.files ? <span className="badge">{t.isNew}</span> : null}
          </li>
        ) : null}
        <li>
          <AinaIcon name="folder-open" />
          <span className="app-uses-name">{t.ownFiles}</span>
          <span className="muted">{t.writes}</span>
        </li>
      </ul>
      {rows.length || version.files ? null : <p className="app-uses-none">{t.asksForNothing}</p>}
    </>
  )
}

/** Putting a version live and taking the app down, with the questions asked before each. */
export function useChoosing(store: AppStore) {
  const [chosen, setAsking] = useState<Version | null>(null)
  const [takingDown, setTakingDown] = useState(false)
  const [busy, setBusy] = useState(false)
  const { app: shown } = store.get()
  const running = shown?.versions.find((v) => v.live)
  const access = shown?.access
  // As it stands now: something may have been agreed to or taken back since the dialog opened.
  const asking = chosen && (shown?.versions.find((v) => v.buildId === chosen.buildId) ?? chosen)
  /** What of it the owner has not agreed to: outside sites for its pages, services for its server side. */
  const missingOf = (v: Version) => ({
    sites: shown ? notAgreed(shown, v) : [],
    connections: v.connects.filter((c) => !c.agreed),
  })
  const asksMore = ({ sites, connections }: ReturnType<typeof missingOf>) => sites.length + connections.length > 0
  const missing = asking ? missingOf(asking) : { sites: [], connections: [] }
  const more = asksMore(missing)

  /** Someone else may have written since this was read. The choice is still theirs to make: ask for the clock again. */
  const choose = async (version: Version | null, agree?: ReturnType<typeof missingOf>) => {
    const { app } = store.get()
    if (!app) return
    const { projectId, nodeId } = store
    setBusy(true)
    const buildId = version?.buildId ?? null
    const isFirst = version !== null && !app.versions.some((v) => v.published)
    const send = (basis: number) => api.commit('apps.publish', { projectId, nodeId, basis, buildId })
    try {
      // Agreed first, so the version is never live for a moment without what its owner just said yes to.
      if (version && agree?.sites.length) {
        await api.call('apps.agree_sites', { projectId, nodeId, buildId: version.buildId, sites: agree.sites })
      }
      for (const { name, detail } of agree?.connections ?? []) {
        await api.call('apps.agree_connection', { projectId, nodeId, name, detail })
      }
      await send(app.basis).catch(async (e) => {
        if (failureOf(e).code !== 'conflict') throw e
        const now = await api.call('apps.get', { projectId, nodeId })
        // Only when nobody else chose in the meantime.
        if (now.live?.buildId !== app.live?.buildId) throw e
        return send(now.basis)
      })
      store.show(null)
      linkAnswered()
      // Who can open it now is said above the app, with the way to let others in.
      if (isFirst && app.access.level === 'private') store.say({ firstLive: true })
      else notify(version ? t.published(version.number ?? 0) : t.tookDown, { type: 'success' })
    } catch (e) {
      reportFailure(e)
    }
    await store.load()
    setBusy(false)
    setAsking(null)
    setTakingDown(false)
  }

  /** The version stays in the list and can still go live, so this asks nothing first. */
  const ignore = async ({ buildId }: Version) => {
    const { projectId, nodeId } = store
    setBusy(true)
    try {
      await api.call('apps.ignore_request', { projectId, nodeId, buildId })
      if (store.get().preview === buildId) store.show(null)
      linkAnswered()
    } catch (e) {
      reportFailure(e)
    }
    await store.load()
    setBusy(false)
  }

  return {
    busy,
    ignore,
    /**
     * A version that was live once was agreed to then, so going back is one press, unless it asks to reach
     * something that is not agreed to now.
     */
    publish: (v: Version) => (v.published && !asksMore(missingOf(v)) ? void choose(v) : setAsking(v)),
    takeDown: () => setTakingDown(true),
    dialogs: (
      <>
        <AlertDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
          <AlertDialogBackdrop className="aina-backdrop" />
          <AlertDialogContent className="aina-dialog">
            {asking ? (
              <>
                <AlertDialogTitle className="aina-dialog-title">{t.publishTitle(asking.number ?? 0)}</AlertDialogTitle>
                <AlertDialogDescription className="aina-dialog-description">
                  {access ? t.opensTo(access, !running) : null}
                  {t.publishBody}
                </AlertDialogDescription>
                <Uses version={asking} than={running} />
                <Packages now={asking.packages} live={running?.packages} />
                {asking.sites.length ? (
                  <>
                    <p className="aina-label">{t.sites.asks}</p>
                    <SiteList sites={asking.sites} fresh={missing.sites} />
                  </>
                ) : null}
                {asking.connects.length ? (
                  <>
                    <p className="aina-label">{t.connect.asks}</p>
                    <AskedConnections connections={asking.connects} />
                  </>
                ) : null}
                <div className="aina-inline" data-end="">
                  <AlertDialogClose className="aina-button">{t.cancel}</AlertDialogClose>
                  {more ? (
                    <Button disabled={busy} onClick={() => void choose(asking)}>
                      {t.publishWithout}
                    </Button>
                  ) : null}
                  <Button variant="primary" disabled={busy} onClick={() => void choose(asking, missing)}>
                    {more ? t.agreeAndPublish : t.publish}
                  </Button>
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
      </>
    ),
  }
}
