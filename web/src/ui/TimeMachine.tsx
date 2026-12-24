import { AinaIcon, Button, Loading } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import '../styles/history.css'
import {
  can,
  isReadOnly,
  isRestorable,
  type NodeId,
  type Project,
  type ProjectId,
  type RestorePoint,
  type RestorePointId,
  type TreeNode,
} from '../domain'
import { actorName, notify, reportFailure } from '../state/feedback'
import { hrefOf, navigate } from '../state/router'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { absoluteTime, dayOf, pointTitle, timeInDay } from './format'
import { NodeIcon } from './icons'
import { setPanel } from './overlays'
import { ActorAvatar } from './parts'

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; points: RestorePoint[] }
type PastTree = Output<'timemachine.tree_at'>['tree']
type Viewing = { point: RestorePoint; tree: PastTree | null }

const labelOf = (p: RestorePoint) => text.timeMachine.pointLabel(p.name, absoluteTime(p.at))

/**
 * A project's restore points: make one, look at the tree it remembers, rewind to it. With `node`, opened
 * from that node, only what concerns it: how it was at each. A rewind there would take the whole project
 * along with someone who came for one document.
 */
export function TimeMachine({
  project,
  node,
  onBack,
}: {
  project: Project
  node: TreeNode | null
  onBack: () => void
}) {
  const revision = useWorkspace((s) => s.revision)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [confirming, setConfirming] = useState<RestorePoint | null>(null)
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [attempt, setAttempt] = useState(0)
  const readOnly = isReadOnly(project)
  const mayCreate = !node && !readOnly && can(project, 'develop')
  const mayRewind = !node && !readOnly && can(project, 'owner')

  useEffect(() => {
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
  }, [project.id, revision, attempt])

  const days: { day: string; points: RestorePoint[] }[] = []
  for (const p of load.status === 'ready' ? load.points : []) {
    const day = dayOf(p.at)
    if (days.at(-1)?.day !== day) days.push({ day, points: [] })
    days.at(-1)?.points.push(p)
  }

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
      {viewing ? (
        <PastTreeView project={project} viewing={viewing} onBack={() => setViewing(null)} />
      ) : (
        <>
          <Button className="panel-step" variant="ghost" small onClick={onBack}>
            <AinaIcon name="alt-arrow-left" />
            {text.history.back}
          </Button>
          <p className="panel-description">{node ? text.timeMachine.ofNode : text.timeMachine.description}</p>
          {mayCreate ? (
            <form
              className="point-create"
              onSubmit={(e) => {
                e.preventDefault()
                if (!creating) void create()
              }}
            >
              <label className="aina-label" htmlFor="point-name">
                {text.timeMachine.createLabel}
              </label>
              <div className="field-row">
                <input
                  id="point-name"
                  className="aina-input"
                  value={name}
                  maxLength={100}
                  placeholder={text.timeMachine.createPlaceholder}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
                  }}
                />
                <Button type="submit" busy={creating}>
                  {text.timeMachine.create}
                </Button>
              </div>
            </form>
          ) : null}

          {load.status === 'loading' ? (
            <Loading of="list" count={4}>
              {text.main.loading}
            </Loading>
          ) : load.status === 'failed' ? (
            <div className="history-failed">
              <p className="muted">{text.timeMachine.loadFailed}</p>
              <Button small onClick={() => setAttempt((a) => a + 1)}>
                {text.timeMachine.retry}
              </Button>
            </div>
          ) : load.points.length === 0 ? (
            <p className="muted">{text.timeMachine.empty}</p>
          ) : (
            days.map(({ day, points }) => (
              <section key={day} className="change-day" aria-label={day}>
                <h3>{day}</h3>
                <ol className="change-list" aria-label={text.timeMachine.list}>
                  {points.map((p) => (
                    <li key={p.id} className="change point">
                      <ActorAvatar actor={p.by} />
                      <div className="change-text">
                        <p className="change-title">{pointTitle(p)}</p>
                        <p className="change-meta">
                          {p.by.kind === 'automation' ? null : `${actorName(p.by)} · `}
                          <time dateTime={p.at} title={absoluteTime(p.at)}>
                            {timeInDay(p.at)}
                          </time>
                          {p.name && p.kind === 'auto' ? ` · ${text.timeMachine.cause[p.cause]}` : null}
                        </p>
                      </div>
                      <div className="point-actions">
                        <Button
                          small
                          variant="ghost"
                          aria-label={text.joins.labelled(
                            node ? text.timeMachine.viewContent : text.timeMachine.view,
                            pointTitle(p),
                          )}
                          onClick={() => (node ? openPast(project.id, node.id, p.id) : void view(p))}
                        >
                          {node ? text.timeMachine.viewContent : text.timeMachine.view}
                        </Button>
                        {mayRewind ? (
                          <Button
                            small
                            variant="ghost"
                            aria-label={text.joins.labelled(text.timeMachine.rewind, pointTitle(p))}
                            onClick={() => setConfirming(p)}
                          >
                            {text.timeMachine.confirmOk}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))
          )}
        </>
      )}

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
        <AlertDialogBackdrop className="aina-backdrop" />
        <AlertDialogContent className="aina-dialog">
          <AlertDialogTitle className="aina-dialog-title">
            {confirming ? text.timeMachine.confirmTitle(labelOf(confirming)) : ''}
          </AlertDialogTitle>
          <AlertDialogDescription className="aina-dialog-description">
            {text.timeMachine.confirmBody}
            <span className="dialog-reassure">{text.timeMachine.confirmUndo}</span>
          </AlertDialogDescription>
          <div className="aina-inline" data-end="">
            <AlertDialogClose className="aina-button" autoFocus>
              {text.timeMachine.confirmCancel}
            </AlertDialogClose>
            <AlertDialogClose className="aina-button" data-variant="primary" value="confirm">
              {text.timeMachine.confirmOk}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** The content itself needs the room of the page, so the panel makes way for it. */
function openPast(projectId: ProjectId, nodeId: NodeId, at: RestorePointId) {
  setPanel('history', false)
  navigate({ name: 'node', projectId, nodeId, at })
}

function PastTreeView({ project, viewing, onBack }: { project: Project; viewing: Viewing; onBack: () => void }) {
  const { point, tree } = viewing
  const rows: { id: NodeId; depth: number; title: string; kind: string }[] = []
  if (tree) {
    const walk = (parent: string | null, depth: number) => {
      for (const n of tree.filter((x) => x.parentId === parent)) {
        rows.push({ id: n.id as NodeId, depth, title: n.title, kind: n.kind })
        walk(n.id, depth + 1)
      }
    }
    walk(null, 0)
  }
  return (
    <section aria-labelledby="past-title">
      <Button className="panel-step" variant="ghost" small onClick={onBack}>
        <AinaIcon name="alt-arrow-left" />
        {text.timeMachine.back}
      </Button>
      <h3 id="past-title" className="past-title">
        {text.timeMachine.viewTitle(labelOf(point))}
      </h3>
      <p className="panel-description">{text.timeMachine.viewReadOnly}</p>
      {tree === null ? (
        <Loading of="list" count={4}>
          {text.main.loading}
        </Loading>
      ) : rows.length === 0 ? (
        <p className="muted">{text.timeMachine.viewEmpty}</p>
      ) : (
        <ul className="past-tree" aria-label={text.timeMachine.viewTitle(labelOf(point))}>
          {rows.map((r) => (
            <li key={r.id} style={{ paddingInlineStart: `${r.depth * 18}px` }}>
              {isRestorable(r.kind) ? (
                <a
                  className="past-node"
                  href={hrefOf({ name: 'node', projectId: project.id, nodeId: r.id, at: point.id })}
                  onClick={(e) => {
                    e.preventDefault()
                    openPast(project.id, r.id, point.id)
                  }}
                >
                  <NodeIcon kind={r.kind} icon={null} size={14} />
                  <span>{r.title}</span>
                </a>
              ) : (
                <span className="past-node">
                  <NodeIcon kind={r.kind} icon={null} size={14} />
                  <span>{r.title}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
