import { Button, Loading } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import type { ActionError, Input } from '../../api/contract'
import { type Change, isReadOnly, type NodeId, type Project } from '../../domain'
import '../../styles/history.css'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { nodeById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, dayOf, relativeTime } from '../format'
import { ChangeItem } from './ChangeItem'
import { changesIn, type Entry, entriesOf, groupsOf } from './changes'
import { describe, describeAutomation, describeTerminal, reachOf, titleOf } from './describeChange'

type UndoConflict = Extract<ActionError, { code: 'undo_conflict' }>['conflicts'][number]
type Target = Omit<Input<'history.undo'>, 'projectId' | 'resolutions'>

/** A group of more than this many changes is called out as large before it can be undone. */
const WIDE_GROUP = 5
/** The most the server returns for one list; a group this long may continue past what is shown. */
const GROUP_LIMIT = 500
const LATEST = 100
/** What is live changes only by publishing, and git history only grows: the server undoes neither. */
const isAppChange = (c: Change) => c.action === 'apps.push' || c.action === 'apps.publish'

type Dialog =
  | { kind: 'group'; target: Target; changes: Change[] | null }
  | { kind: 'conflict'; target: Target; conflicts: readonly UndoConflict[]; choices: ('revert' | 'keep')[] }

function GroupConfirm({
  changes,
  busy,
  onConfirm,
}: {
  changes: Change[] | null
  busy: boolean
  onConfirm: () => void
}) {
  const nodes = changes ? new Set(changes.flatMap((c) => c.rows.flatMap((r) => (r.node ? [r.node] : [])))).size : 0
  const wide = !!changes && changes.length > WIDE_GROUP
  const oldest = changes?.at(-1)
  const newest = changes?.at(0)
  return (
    <>
      <AlertDialogTitle className="aina-dialog-title">{text.history.groupTitle}</AlertDialogTitle>
      <AlertDialogDescription className="aina-dialog-description">
        {changes ? text.history.groupBody(changes.length, changes.length >= GROUP_LIMIT) : text.history.groupLoading}
      </AlertDialogDescription>
      {changes && wide && oldest && newest ? (
        <p className="aina-notice history-wide" data-tone="warning" role="note">
          {text.history.groupWide(changes.length, nodes, absoluteTime(oldest.at), absoluteTime(newest.at))}
        </p>
      ) : null}
      {changes ? (
        <ol className="undo-preview" aria-label={text.history.groupListLabel}>
          {changes.map((c, i) => (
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
      <div className="aina-inline" data-end="">
        <AlertDialogClose className="aina-button">{text.history.cancel}</AlertDialogClose>
        <Button variant="primary" disabled={!changes || busy} onClick={onConfirm}>
          {changes ? text.history.confirmGroup(changes.length) : text.history.confirm}
        </Button>
      </div>
    </>
  )
}

/**
 * The latest changes of a project, or of one node or row in it, each undoable. A group is listed in full before it
 * is undone. When later edits stand in the way, the person picks per row: put it back or keep it.
 */
export function RecentChanges({
  project,
  nodeId,
  row,
  about,
}: {
  project: Project
  nodeId?: NodeId | undefined
  row?: NonNullable<Input<'history.read_changes'>['row']> | undefined
  /** What was done with the project's automations and secrets instead of its content. */
  about?: 'automation'
}) {
  const revision = useWorkspace((s) => s.revision)
  const [changes, setChanges] = useState<Change[] | null | 'failed'>(null)
  const [attempt, setAttempt] = useState(0)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const readOnly = isReadOnly(project)

  const rowKey = row && JSON.stringify(row)
  // Commands are listed at the terminal, not among the edits: there can be hundreds in between.
  const kind = about || (nodeId && nodeById(nodeId)?.kind === 'terminal') ? 'event' : 'content'

  // biome-ignore lint/correctness/useExhaustiveDependencies: rowKey stands for row, which is a new object each time
  useEffect(() => {
    let live = true
    void revision
    void attempt
    const asked = { projectId: project.id, limit: LATEST }
    const list =
      kind === 'event'
        ? api.call('history.read_changes', { ...asked, kind })
        : api.call('history.recent', { ...asked, row })
    list.then(
      (r) => live && setChanges(r.changes),
      () => live && setChanges((c) => (Array.isArray(c) ? c : 'failed')),
    )
    return () => {
      live = false
    }
  }, [project.id, revision, rowKey, kind, attempt])

  const { days, undone, grouped, reading } = useMemo(() => {
    const list = Array.isArray(changes) ? changes : []
    const undone = new Set(list.flatMap((c) => c.undoes))
    const shown = list.filter((c) =>
      about
        ? describeAutomation(c.detail) !== null
        : kind === 'event'
          ? describeTerminal(c.detail) !== null
          : !nodeId || reachOf(c.detail) === nodeId || c.rows.some((r) => r.node === nodeId),
    )
    const days: { day: string; entries: Entry[] }[] = []
    for (const c of shown) {
      const day = dayOf(c.at)
      if (days.at(-1)?.day !== day) days.push({ day, entries: [] })
      days.at(-1)?.entries.push({ kind: 'one', change: c })
    }
    return {
      days: days.map((d) => ({ ...d, entries: entriesOf(d.entries.flatMap(changesIn)) })),
      undone,
      grouped: groupsOf(list, shown),
      reading: { page: nodeId, byId: new Map(list.map((c) => [c.id, c])) },
    }
  }, [changes, nodeId, kind, about])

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
      const r = await api.call('history.read_changes', { projectId: project.id, groupId, limit: GROUP_LIMIT })
      setDialog({ kind: 'group', target, changes: r.changes.filter((c) => c.kind === 'content') })
    } catch (error) {
      setDialog(null)
      reportFailure(error)
    }
  }

  /** Undoing one change, or that it was undone. */
  const undo = (c: Change) => {
    if (readOnly || isAppChange(c) || c.kind === 'event') return null
    if (undone.has(c.id)) return <span className="change-undone">{text.history.undone}</span>
    return (
      <Button
        small
        variant="ghost"
        disabled={busy}
        aria-label={text.joins.labelled(text.history.undo, describe(c, reading))}
        onClick={() => void run({ changeId: c.id })}
      >
        {text.history.undo}
      </Button>
    )
  }

  const entry = (e: Entry) => {
    const [c] = changesIn(e)
    if (!c) return null
    const groupId = readOnly ? undefined : changesIn(e).flatMap((x) => grouped.get(x.id) ?? [])[0]
    return (
      <ChangeItem
        key={c.id}
        entry={e}
        reading={reading}
        undo={undo}
        below={
          groupId ? (
            <button type="button" className="change-more" disabled={busy} onClick={() => void openGroup(groupId)}>
              {text.history.undoGroup}
            </button>
          ) : null
        }
        end={e.kind === 'one' ? undo(c) : null}
      />
    )
  }

  return (
    <section aria-label={text.history.title}>
      {changes === null ? (
        <Loading of="list" count={5}>
          {text.main.loading}
        </Loading>
      ) : changes === 'failed' ? (
        <div className="history-failed">
          <p className="muted">{text.history.loadFailed}</p>
          <Button small onClick={() => setAttempt((n) => n + 1)}>
            {text.history.retry}
          </Button>
        </div>
      ) : days.length === 0 ? (
        <p className="muted">{text.history.empty}</p>
      ) : (
        <>
          {days.map(({ day, entries }) => (
            <section key={day} className="change-day" aria-label={day}>
              <h3>{day}</h3>
              <ul className="change-list">{entries.map(entry)}</ul>
            </section>
          ))}
          {changes.length >= LATEST ? <p className="change-latest">{text.history.latest(LATEST)}</p> : null}
        </>
      )}

      <AlertDialog
        open={dialog !== null}
        onOpenChange={(o) => {
          if (!o) setDialog(null)
        }}
      >
        <AlertDialogBackdrop className="aina-backdrop" />
        <AlertDialogContent className="aina-dialog">
          {dialog?.kind === 'group' ? (
            <GroupConfirm changes={dialog.changes} busy={busy} onConfirm={() => void run(dialog.target)} />
          ) : dialog?.kind === 'conflict' ? (
            <>
              <AlertDialogTitle className="aina-dialog-title">{text.history.conflictTitle}</AlertDialogTitle>
              <AlertDialogDescription className="aina-dialog-description">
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
                          {text.joins.quoted(was)} ·{' '}
                          {now === null ? text.history.conflictGone : text.history.conflictNow(now)}
                        </legend>
                        {c.rule ? <p className="aina-error">{text.history.conflictRule(c.rule)}</p> : null}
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
              <div className="aina-inline" data-end="">
                <AlertDialogClose className="aina-button">{text.history.cancel}</AlertDialogClose>
                <Button
                  variant="primary"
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
                </Button>
              </div>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
