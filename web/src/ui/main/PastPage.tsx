import { ArrowLeft, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { isNodeKind, isReadOnly, type Project, type RestorePointId } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { type NodeRoute, navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { fillsMain, kindViews } from '../kinds/registry'
import { OnDemand } from '../OnDemand'

const t = text.past
type Past = Output<'timemachine.node_at'>
type Load =
  { status: 'loading' } | { status: 'failed'; message: string; again: boolean } | { status: 'ready'; past: Past }

/**
 * One node as a restore point has it, in its own view and read-only, with the way to put it back. `now` is
 * where the same thing is outside the restore point.
 */
export function PastPage({ project, now, at }: { project: Project; now: NodeRoute; at: RestorePointId }) {
  const { nodeId } = now
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    void attempt
    setLoad({ status: 'loading' })
    api.call('timemachine.node_at', { projectId: project.id, pointId: at, nodeId }).then(
      (past) => live && setLoad({ status: 'ready', past }),
      (error) => {
        const f = failureOf(error)
        if (!live) return
        if (f.code === 'not_found' || f.code === 'forbidden') {
          return setLoad({ status: 'failed', message: t.notThen, again: false })
        }
        const said = f.code === 'not_allowed' || f.code === 'invalid'
        setLoad({ status: 'failed', message: said ? f.message : t.loadFailed, again: !said })
      },
    )
    return () => {
      live = false
    }
  }, [project.id, nodeId, at, attempt])

  if (load.status === 'loading') return <p className="page muted late">{t.loading}</p>
  if (load.status === 'failed') {
    return (
      <div className="page past-failed">
        <p className="muted">{load.message}</p>
        <div className="past-actions">
          {load.again ? (
            <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
              {t.retry}
            </button>
          ) : null}
          <BackToNow now={now} here={true} />
        </div>
      </div>
    )
  }
  const { past } = load
  const fills = fillsMain(past.kind)
  const view = isNodeKind(past.kind) ? kindViews[past.kind] : null
  return (
    <div className="past" data-fills={fills || undefined}>
      <PastBar
        project={project}
        now={now}
        at={at}
        past={past}
        onLookedAgain={(basis) => setLoad({ status: 'ready', past: { ...past, basis } })}
      />
      <article className={fills ? 'page-fill' : 'page'} aria-labelledby="page-title">
        <h1 id="page-title" className={fills ? 'visually-hidden' : 'page-title'}>
          {past.title}
        </h1>
        {view ? <OnDemand key={past.kind} of={view} fallback={<p className="muted late">{t.loading}</p>} /> : null}
      </article>
    </div>
  )
}

function BackToNow({ now, here }: { now: NodeRoute; here: boolean }) {
  return (
    <button
      type="button"
      className="button ghost"
      onClick={() => navigate(here ? now : { name: 'project', projectId: now.projectId })}
    >
      <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
      {here ? t.back : t.backToProject}
    </button>
  )
}

function PastBar({
  project,
  now,
  at,
  past,
  onLookedAgain,
}: {
  project: Project
  now: NodeRoute
  at: RestorePointId
  past: Past
  onLookedAgain: (basis: Past['basis']) => void
}) {
  const { nodeId } = now
  const [busy, setBusy] = useState(false)
  const when = absoluteTime(past.point.at)

  const restore = async () => {
    setBusy(true)
    const r = await workspace.restoreFrom(project.id, { pointId: at, nodeId, basis: past.basis })
    if (!r.ok) {
      setBusy(false)
      if (failureOf(r.error).code !== 'conflict') return reportFailure(r.error)
      // Said once: what they do next, they do knowing it.
      notify(t.changedSince, { type: 'warning', description: t.changedSinceBody, duration: 12000 })
      const again = await api
        .call('timemachine.node_at', { projectId: project.id, pointId: at, nodeId })
        .catch(() => null)
      if (again) onLookedAgain(again.basis)
      return
    }
    navigate(now, { replace: true })
    const { changeId } = r
    if (!changeId) return notify(t.same(r.title, when))
    notify(t.restored(r.title, when), {
      type: 'success',
      description: r.placed === 'kept' ? undefined : r.placed === 'top' ? t.placedTop : t.placedBack,
      duration: 12000,
      action: {
        label: text.history.undo,
        onAction: async () => {
          const undone = await workspace.undo(project.id, { changeId })
          if (undone.ok) notify(text.history.undoneToast, { type: 'success' })
          else if (failureOf(undone.error).code === 'undo_conflict') notify(t.undoElsewhere, { type: 'warning' })
          else reportFailure(undone.error)
        },
      },
    })
  }

  return (
    <section className="past-bar" aria-label={t.label}>
      <p className="past-what">
        <time className="past-when" dateTime={past.point.at}>
          {t.contentOf(when)}
        </time>
        <span className="past-note">
          {past.point.name ? `${past.point.name} · ` : null}
          {past.here ? t.readOnly : t.goneNow(past.title)}
        </span>
      </p>
      <div className="past-actions">
        <BackToNow now={now} here={past.here} />
        {isReadOnly(project) ? null : (
          <button type="button" className="button primary" disabled={busy} onClick={() => void restore()}>
            <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
            {busy ? t.restoring : t.restore}
          </button>
        )}
      </div>
    </section>
  )
}
