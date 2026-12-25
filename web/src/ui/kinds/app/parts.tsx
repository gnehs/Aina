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
import { failureOf, notify, reportFailure, takeBack } from '../../../state/feedback'
import { linkAnswered, navigate } from '../../../state/router'
import { text } from '../../../text'
import { shownAddress } from '../../format'
import { iconOfKind } from '../../icons'
import { appNoticeId } from '../../share/AppNotices'
import { Confirm } from '../../share/parts'
import { Packages } from './Packages'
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

/** The addresses that putting this version live opens to the app, with what its server does at each. */
function Opens({ version }: { version: Version }) {
  if (!version.opens.length) return null
  return (
    <>
      <p className="aina-label">{t.opens}</p>
      <ul className="app-uses">
        {version.opens.map((address) => (
          <li key={address}>
            <AinaIcon name="global" />
            <span className="app-uses-name">
              <span>{shownAddress(address)}</span>
              {version.connects
                .filter((c) => c.url === address)
                .map((c) => (
                  <small key={c.name} className="muted">
                    {t.connect.asked(c.name, c.write)}
                  </small>
                ))}
            </span>
          </li>
        ))}
      </ul>
      <p className="app-version-meta">{t.sites.warning}</p>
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
  // As it stands now: what it would open may have changed since the dialog opened.
  const asking = chosen && (shown?.versions.find((v) => v.buildId === chosen.buildId) ?? chosen)

  /** Someone else may have written since this was read. The choice is still theirs to make: ask for the clock again. */
  const choose = async (version: Pick<Version, 'buildId' | 'number'> | null) => {
    const { app } = store.get()
    if (!app) return
    const { projectId, nodeId } = store
    setBusy(true)
    const buildId = version?.buildId ?? null
    const isFirst = version !== null && !app.versions.some((v) => v.published)
    const send = (basis: number) => api.commit('apps.publish', { projectId, nodeId, basis, buildId })
    // An older version: what the newer one wrote is still there, and may be what they want rid of next.
    const back = version !== null && (version.number ?? 0) < (app.live?.number ?? 0)
    try {
      const done = await send(app.basis).catch(async (e) => {
        if (failureOf(e).code !== 'conflict') throw e
        const now = await api.call('apps.get', { projectId, nodeId })
        // Only when nobody else chose in the meantime.
        if (now.live?.buildId !== app.live?.buildId) throw e
        return send(now.basis)
      })
      // Whoever chooses what is live has seen what was put there.
      takeBack(appNoticeId(nodeId))
      store.show(null)
      linkAnswered()
      // Who can open it now is said above the app, with the way to let others in.
      if (isFirst && app.access.level === 'private') store.say({ firstLive: true })
      else if (back && version) await wentBack(version.number ?? 0, done.value.noPoint === true)
      else notify(version ? t.published(version.number ?? 0) : t.tookDown, { type: 'success' })
    } catch (e) {
      reportFailure(e)
    }
    await store.load()
    setBusy(false)
    setAsking(null)
    setTakingDown(false)
  }

  /** Says it went back, with the way to take what was written since with it when there is one. */
  const wentBack = async (number: number, noPoint: boolean) => {
    await store.load()
    if (noPoint) notify(t.rewind.noPoint, { type: 'warning' })
    const offered = store.get().app?.rewind
    notify(t.published(number), {
      type: 'success',
      ...(offered && {
        duration: 12000,
        // They may have gone elsewhere by then, and the question is asked on the app's own page.
        action: {
          label: t.rewind.press,
          onAction: () => {
            navigate({ name: 'node', projectId: store.projectId, nodeId: store.nodeId })
            store.say({ rewinding: offered })
          },
        },
      }),
    })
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
     * Going back to a version that was live is one press, unless going live would open an address to it that
     * is not open now.
     */
    publish: (v: Version) => (v.published && !v.opens.length ? void choose(v) : setAsking(v)),
    /** One press back to what was live before what an agent put there: the notice said all there is to say. */
    goBack: (v: Pick<Version, 'buildId' | 'number'>) => void choose(v),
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
                  {text.joins.passage([...(access ? [t.opensTo(access, !running)] : []), t.publishBody])}
                </AlertDialogDescription>
                <Uses version={asking} than={running} />
                <Packages now={asking.packages} live={running?.packages} />
                <Opens version={asking} />
                <div className="aina-inline" data-end="">
                  <AlertDialogClose className="aina-button">{t.cancel}</AlertDialogClose>
                  <Button variant="primary" disabled={busy} onClick={() => void choose(asking)}>
                    {t.publish}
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
