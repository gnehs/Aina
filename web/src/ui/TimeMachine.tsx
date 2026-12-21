import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@ui-sdk/react/drawer'
import { ArrowLeft, Eye, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import { can, canSeeHistory, isReadOnly, type Project, type RestorePoint, type RestorePointId } from '../domain'
import { actorName, notify, reportFailure } from '../state/feedback'
import { useRoute } from '../state/router'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { absoluteTime, pointTitle, relativeTime } from './format'
import { useIsWide } from './hooks'
import { NodeIcon } from './icons'
import { setPanel, usePanel } from './overlays'

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; points: RestorePoint[] }
type PastTree = Output<'timemachine.tree_at'>['tree']
type Viewing = { point: RestorePoint; tree: PastTree | null }

const labelOf = (p: RestorePoint) => text.timeMachine.pointLabel(p.name, absoluteTime(p.at))

export default function TimeMachine() {
  const route = useRoute()
  const projects = useWorkspace((s) => s.projects)
  const project = route.name === 'home' ? undefined : projects.find((p) => p.id === route.projectId)
  return project && canSeeHistory(project) ? <Panel key={project.id} project={project} /> : null
}

function Panel({ project }: { project: Project }) {
  const open = usePanel('timeMachine')
  const wide = useIsWide()
  const revision = useWorkspace((s) => s.revision)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [confirming, setConfirming] = useState<RestorePoint | null>(null)
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [attempt, setAttempt] = useState(0)
  const readOnly = isReadOnly(project)
  const mayCreate = !readOnly && can(project, 'develop')
  const mayRewind = !readOnly && can(project, 'owner')

  useEffect(() => {
    if (!open) return
    let live = true
    void revision
    void attempt
    setLoad((l) => (l.status === 'ready' ? l : { status: 'loading' }))
    api.call('timemachine.list_restore_points', { projectId: project.id }).then(
      (r) => live && setLoad({ status: 'ready', points: r.points }),
      () => live && setLoad({ status: 'failed' }),
    )
    return () => {
      live = false
    }
  }, [open, project.id, revision, attempt])

  const create = async () => {
    setCreating(true)
    const point = await workspace.createRestorePoint(project.id, name)
    setCreating(false)
    if (point) {
      notify(point.name ? text.timeMachine.created(point.name) : text.timeMachine.createdUnnamed, { type: 'success' })
      setName('')
    }
  }

  const view = async (point: RestorePoint) => {
    setViewing({ point, tree: null })
    try {
      const r = await api.call('timemachine.tree_at', { projectId: project.id, pointId: point.id })
      setViewing({ point, tree: r.tree })
    } catch (error) {
      setViewing(null)
      reportFailure(error)
    }
  }

  const rewindTo = async (pointId: RestorePointId, label: string) => {
    const before = await workspace.rewind(project.id, pointId)
    if (!before) return
    notify(text.timeMachine.rewound(label), {
      type: 'success',
      duration: 12000,
      action: {
        label: text.timeMachine.undoRewind,
        onAction: async () => {
          if (await workspace.rewind(project.id, before)) notify(text.timeMachine.undone, { type: 'success' })
        },
      },
    })
  }

  return (
    <>
      <Drawer open={open} onOpenChange={(o) => setPanel('timeMachine', o)} side={wide ? 'right' : 'bottom'}>
        <DrawerBackdrop className="drawer-backdrop" />
        <DrawerContent className="panel time-machine" data-side={wide ? 'right' : 'bottom'}>
          <div className="panel-head">
            <DrawerTitle className="panel-title">
              {text.timeMachine.title}
              <span className="panel-subtitle">{project.name}</span>
            </DrawerTitle>
            <DrawerClose className="icon-button" aria-label={text.timeMachine.close}>
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </DrawerClose>
          </div>
          <div className="panel-body">
            {viewing ? (
              <PastTreeView viewing={viewing} onBack={() => setViewing(null)} />
            ) : (
              <>
                <DrawerDescription className="panel-description">{text.timeMachine.description}</DrawerDescription>
                {mayCreate ? (
                  <form
                    className="point-create"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (!creating) void create()
                    }}
                  >
                    <label className="field-label" htmlFor="point-name">
                      {text.timeMachine.createLabel}
                    </label>
                    <div className="field-row">
                      <input
                        id="point-name"
                        className="input"
                        value={name}
                        maxLength={100}
                        placeholder={text.timeMachine.createPlaceholder}
                        onChange={(e) => setName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
                        }}
                      />
                      <button type="submit" className="button primary" disabled={creating}>
                        {creating ? text.timeMachine.creating : text.timeMachine.create}
                      </button>
                    </div>
                  </form>
                ) : null}

                <h3 className="block-title">{text.timeMachine.list}</h3>
                {load.status === 'loading' ? (
                  <p className="muted">{text.timeMachine.loading}</p>
                ) : load.status === 'failed' ? (
                  <p className="muted">
                    {text.timeMachine.loadFailed}{' '}
                    <button type="button" className="link-button" onClick={() => setAttempt((a) => a + 1)}>
                      {text.timeMachine.retry}
                    </button>
                  </p>
                ) : load.points.length === 0 ? (
                  <p className="muted">{text.timeMachine.empty}</p>
                ) : (
                  <ol className="point-list" aria-label={text.timeMachine.list}>
                    {load.points.map((p) => (
                      <li key={p.id} className="point">
                        <span className="point-badge" data-trigger={p.kind}>
                          {p.kind === 'manual' ? text.timeMachine.manual : text.timeMachine.auto}
                        </span>
                        <span className="point-text">
                          <span className="point-title">{pointTitle(p)}</span>
                          {p.name && p.kind === 'auto' ? (
                            <span className="point-summary">{text.timeMachine.cause[p.cause]}</span>
                          ) : null}
                          <span className="point-meta">
                            {actorName(p.by)} · <time dateTime={p.at}>{relativeTime(p.at)}</time>
                            <span className="point-abs">（{absoluteTime(p.at)}）</span>
                          </span>
                        </span>
                        <span className="point-actions">
                          <button
                            type="button"
                            className="button small ghost"
                            aria-label={`${text.timeMachine.view}：${pointTitle(p)}`}
                            onClick={() => void view(p)}
                          >
                            <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
                            {text.timeMachine.view}
                          </button>
                          {mayRewind ? (
                            <button
                              type="button"
                              className="button small"
                              aria-label={`${text.timeMachine.rewind}：${pointTitle(p)}`}
                              onClick={() => setConfirming(p)}
                            >
                              <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                              {text.timeMachine.rewind}
                            </button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </div>
        </DrawerContent>
      </Drawer>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(o, details) => {
          if (!o) {
            const point = confirming
            setConfirming(null)
            if (details.returnValue === 'confirm' && point) void rewindTo(point.id, labelOf(point))
          }
        }}
      >
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="dialog confirm">
          <AlertDialogTitle className="dialog-title">
            {confirming ? text.timeMachine.confirmTitle(labelOf(confirming)) : ''}
          </AlertDialogTitle>
          <AlertDialogDescription className="dialog-description">
            {text.timeMachine.confirmBody}
            <span className="dialog-reassure">{text.timeMachine.confirmUndo}</span>
          </AlertDialogDescription>
          <div className="dialog-actions">
            <AlertDialogClose className="button" autoFocus>
              {text.timeMachine.confirmCancel}
            </AlertDialogClose>
            <AlertDialogClose className="button primary" value="confirm">
              {text.timeMachine.confirmOk}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function PastTreeView({ viewing, onBack }: { viewing: Viewing; onBack: () => void }) {
  const { point, tree } = viewing
  const rows: { id: string; depth: number; title: string; kind: string }[] = []
  if (tree) {
    const walk = (parent: string | null, depth: number) => {
      for (const n of tree.filter((x) => x.parentId === parent)) {
        rows.push({ id: n.id, depth, title: n.title, kind: n.kind })
        walk(n.id, depth + 1)
      }
    }
    walk(null, 0)
  }
  return (
    <section aria-labelledby="past-title">
      <button type="button" className="button ghost small" onClick={onBack}>
        <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
        {text.timeMachine.back}
      </button>
      <h3 id="past-title" className="block-title past-title">
        {text.timeMachine.viewTitle(labelOf(point))}
      </h3>
      <p className="muted">{text.timeMachine.viewReadOnly}</p>
      {tree === null ? (
        <p className="muted">{text.timeMachine.loading}</p>
      ) : rows.length === 0 ? (
        <p className="muted">{text.timeMachine.viewEmpty}</p>
      ) : (
        <ul className="past-tree" aria-label={text.timeMachine.viewTitle(labelOf(point))}>
          {rows.map((r) => (
            <li key={r.id} style={{ paddingInlineStart: `${r.depth * 18}px` }}>
              <NodeIcon kind={r.kind} icon={null} size={14} />
              <span>{r.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
