import { Button, ButtonLink } from '@aina/ui'
/** What the main area and the details column share: the link to a new tab, and putting a version live. */
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { ExternalLink, FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../api/client'
import { failureOf, notify, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import { Confirm } from '../../share/parts'
import { Packages } from './Packages'
import type { AppStore, Version } from './store'

const t = text.app

/** Opens in its own tab: this page stays to come back to. */
export function OpenLink({ href, label, children }: { href: string; label?: string; children: string }) {
  return (
    <ButtonLink small href={href} target="_blank" rel="noopener noreferrer" aria-label={label && `${label}${t.newTab}`}>
      {children}
      <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
      {label ? null : <span className="visually-hidden">{t.newTab}</span>}
    </ButtonLink>
  )
}

type Used = Version['read'][number]

/** What a version said it would read and write. `than` is the live version: what that one lacks is marked. */
function Uses({ version, than }: { version: Version; than: Version | undefined }) {
  const has = (list: readonly Used[] | undefined, u: Used) => !!list?.some((x) => x.nodeId === u.nodeId)
  const rows = [
    ...version.read.map((u) => ({ ...u, how: t.reads, fresh: !has(than?.read, u) && !has(than?.write, u) })),
    ...version.write.map((u) => ({ ...u, how: t.writes, fresh: !has(than?.write, u) })),
  ]
  return (
    <>
      <p className="aina-label">{t.asksFor}</p>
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
        <li>
          <FolderOpen size={15} aria-hidden="true" />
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
  const [asking, setAsking] = useState<Version | null>(null)
  const [takingDown, setTakingDown] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = store.get().app?.versions.find((v) => v.live)

  /** Someone else may have written since this was read. The choice is still theirs to make: ask for the clock again. */
  const choose = async (version: Version | null) => {
    const { app } = store.get()
    if (!app) return
    const { projectId, nodeId } = store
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
      store.show(null)
      notify(version ? t.published(version.number ?? 0) : t.tookDown, { type: 'success' })
    } catch (e) {
      reportFailure(e)
    }
    await store.load()
    setBusy(false)
    setAsking(null)
    setTakingDown(false)
  }

  return {
    busy,
    /** A version that was live once was agreed to then, so going back is one press. */
    publish: (v: Version) => (v.published ? void choose(v) : setAsking(v)),
    takeDown: () => setTakingDown(true),
    dialogs: (
      <>
        <AlertDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
          <AlertDialogBackdrop className="aina-backdrop" />
          <AlertDialogContent className="aina-dialog">
            {asking ? (
              <>
                <AlertDialogTitle className="aina-dialog-title">{t.publishTitle(asking.number ?? 0)}</AlertDialogTitle>
                <AlertDialogDescription className="aina-dialog-description">{t.publishBody}</AlertDialogDescription>
                <Uses version={asking} than={running} />
                <Packages now={asking.packages} live={running?.packages} />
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
