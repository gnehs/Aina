import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import type { ActionError, Input } from '../../api/contract'
import { type Change, isReadOnly, type NodeId, type Project } from '../../domain'
import { actorName, failureOf, notify, reportFailure } from '../../state/feedback'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'

type UndoConflict = Extract<ActionError, { code: 'undo_conflict' }>['conflicts'][number]
type Target = Omit<Input<'history.undo'>, 'projectId' | 'resolutions'>
type Row = Change['rows'][number]['after']

const titleOf = (row: Row) => (row && typeof row.title === 'string' ? row.title : null)

/** One line per change, in words a person reads; built from the rows' before and after values. */
export function describe(c: Change): string {
  const d = text.history.describe
  const first = c.rows[0]
  const title = titleOf(first?.after ?? null) ?? titleOf(first?.before ?? null) ?? text.history.untitledRow
  switch (c.action) {
    case 'tree.create_node':
      return d.create(title)
    case 'tree.rename_node':
      return d.rename(titleOf(first?.before ?? null) ?? title, title)
    case 'tree.move_node':
      return d.move(title)
    case 'tree.delete_node':
      return d.delete(title)
    case 'tree.restore_node':
      return d.restore(title)
    case 'tree.set_icon':
      return d.icon(title)
    case 'history.undo':
      return d.undo(c.undoes.length)
    default:
      return d.rows(c.rows.length)
  }
}

type Dialog =
  | { kind: 'group'; target: Target; changes: Change[] | null }
  | { kind: 'conflict'; target: Target; conflicts: readonly UndoConflict[]; choices: ('revert' | 'keep')[] }

/**
 * The project's (or one node's) latest changes, each undoable. A group is listed in full before it
 * is undone. When later edits stand in the way, the person picks per row: put it back or keep it.
 */
export function RecentChanges({ project, nodeId }: { project: Project; nodeId?: NodeId }) {
  const revision = useWorkspace((s) => s.revision)
  const [changes, setChanges] = useState<Change[] | null | 'failed'>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const readOnly = isReadOnly(project)

  useEffect(() => {
    let live = true
    void revision
    api.call('history.list_changes', { projectId: project.id, limit: 30 }).then(
      (r) => live && setChanges(r.changes),
      () => live && setChanges('failed'),
    )
    return () => {
      live = false
    }
  }, [project.id, revision])

  const { shown, undone, groupSize } = useMemo(() => {
    const list = Array.isArray(changes) ? changes : []
    const undone = new Set(list.flatMap((c) => c.undoes))
    const groupSize = new Map<string, number>()
    for (const c of list) if (c.kind === 'content') groupSize.set(c.groupId, (groupSize.get(c.groupId) ?? 0) + 1)
    const shown = list
      .filter((c) => c.kind === 'content')
      .filter((c) => !nodeId || c.rows.some((r) => r.node === nodeId))
      .slice(0, 8)
    return { shown, undone, groupSize }
  }, [changes, nodeId])

  const run = async (target: Target, resolutions?: Input<'history.undo'>['resolutions']) => {
    setBusy(true)
    const r = await workspace.undo(project.id, resolutions ? { ...target, resolutions } : target)
    setBusy(false)
    if (r.ok) {
      setDialog(null)
      notify(text.history.undoneToast, { type: 'success' })
      return
    }
    const f = failureOf(r.error)
    if (f.code === 'undo_conflict') {
      setDialog({ kind: 'conflict', target, conflicts: f.conflicts, choices: f.conflicts.map(() => 'keep') })
    } else {
      setDialog(null)
      reportFailure(r.error)
    }
  }

  const openGroup = async (groupId: string) => {
    const target = { groupId }
    setDialog({ kind: 'group', target, changes: null })
    try {
      const r = await api.call('history.list_changes', { projectId: project.id, groupId, limit: 100 })
      setDialog({ kind: 'group', target, changes: r.changes.filter((c) => c.kind === 'content') })
    } catch (error) {
      setDialog(null)
      reportFailure(error)
    }
  }

  return (
    <section className="block" aria-labelledby={`sec-changes-${nodeId ?? 'project'}`}>
      <h2 id={`sec-changes-${nodeId ?? 'project'}`} className="block-title">
        {nodeId ? text.history.nodeTitle : text.history.title}
      </h2>
      {changes === null ? (
        <p className="muted">{text.history.loading}</p>
      ) : changes === 'failed' ? (
        <p className="muted">{text.history.loadFailed}</p>
      ) : shown.length === 0 ? (
        <p className="muted">{text.history.empty}</p>
      ) : (
        <ul className="change-list">
          {shown.map((c, i) => {
            const size = groupSize.get(c.groupId) ?? 1
            const firstOfGroup = shown.findIndex((x) => x.groupId === c.groupId) === i
            return (
              <li key={c.id} className="change">
                <span className="change-text">
                  <span className="change-title">{describe(c)}</span>
                  <span className="change-meta">
                    {text.history.by(actorName(c.actor), relativeTime(c.at))}
                    <span className="muted">（{absoluteTime(c.at)}）</span>
                  </span>
                </span>
                {readOnly ? null : undone.has(c.id) ? (
                  <span className="change-undone">{text.history.undone}</span>
                ) : (
                  <span className="change-actions">
                    <button
                      type="button"
                      className="button small"
                      disabled={busy}
                      aria-label={`${text.history.undo}：${describe(c)}`}
                      onClick={() => void run({ changeId: c.id })}
                    >
                      <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
                      {text.history.undo}
                    </button>
                    {size > 1 && firstOfGroup ? (
                      <button
                        type="button"
                        className="button small ghost"
                        disabled={busy}
                        onClick={() => void openGroup(c.groupId)}
                      >
                        {text.history.undoGroup(size)}
                      </button>
                    ) : null}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <AlertDialog
        open={dialog !== null}
        onOpenChange={(o) => {
          if (!o) setDialog(null)
        }}
      >
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="dialog confirm">
          {dialog?.kind === 'group' ? (
            <>
              <AlertDialogTitle className="dialog-title">{text.history.groupTitle}</AlertDialogTitle>
              <AlertDialogDescription className="dialog-description">
                {dialog.changes ? text.history.groupBody(dialog.changes.length) : text.history.groupLoading}
              </AlertDialogDescription>
              {dialog.changes ? (
                <ol className="undo-preview">
                  {dialog.changes.map((c, i) => (
                    <li key={c.id}>
                      <span className="undo-index">{i + 1}</span>
                      <span>
                        {describe(c)}
                        <span className="muted"> · {relativeTime(c.at)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : null}
              <div className="dialog-actions">
                <AlertDialogClose className="button">{text.history.cancel}</AlertDialogClose>
                <button
                  type="button"
                  className="button primary"
                  disabled={!dialog.changes || busy}
                  onClick={() => void run(dialog.target)}
                >
                  {text.history.confirm}
                </button>
              </div>
            </>
          ) : dialog?.kind === 'conflict' ? (
            <>
              <AlertDialogTitle className="dialog-title">{text.history.conflictTitle}</AlertDialogTitle>
              <AlertDialogDescription className="dialog-description">
                {text.history.conflictBody}
              </AlertDialogDescription>
              <ul className="undo-conflicts">
                {dialog.conflicts.map((c, i) => {
                  const now = titleOf(c.current)
                  const was = titleOf(c.expected) ?? now ?? text.history.untitledRow
                  const choice = dialog.choices[i]
                  const setChoice = (v: 'revert' | 'keep') =>
                    setDialog({ ...dialog, choices: dialog.choices.map((x, j) => (j === i ? v : x)) })
                  return (
                    <li key={`${c.table}:${JSON.stringify(c.key)}`}>
                      <fieldset className="undo-conflict">
                        <legend>
                          「{was}」 · {now === null ? text.history.conflictGone : text.history.conflictNow(now)}
                        </legend>
                        {c.rule ? <p className="field-error">{text.history.conflictRule(c.rule)}</p> : null}
                        <label>
                          <input
                            type="radio"
                            name={`undo-${i}`}
                            checked={choice === 'revert'}
                            disabled={!!c.rule}
                            onChange={() => setChoice('revert')}
                          />
                          {text.history.choiceRevert}
                        </label>
                        <label>
                          <input
                            type="radio"
                            name={`undo-${i}`}
                            checked={choice === 'keep'}
                            onChange={() => setChoice('keep')}
                          />
                          {text.history.choiceKeep}
                        </label>
                      </fieldset>
                    </li>
                  )
                })}
              </ul>
              <div className="dialog-actions">
                <AlertDialogClose className="button">{text.history.cancel}</AlertDialogClose>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      dialog.target,
                      dialog.conflicts.map((c, i) => ({
                        table: c.table,
                        key: c.key as (string | number | null)[],
                        choice: dialog.choices[i] ?? 'keep',
                      })),
                    )
                  }
                >
                  {text.history.conflictSubmit}
                </button>
              </div>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
