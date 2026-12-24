import { AinaIcon, Button, Loading } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { shownAgent } from '../../../../server/src/core/actor'
import { api } from '../../api/client'
import type { ActionError, Input } from '../../api/contract'
import { type Change, isReadOnly, type NodeId, type Project } from '../../domain'
import '../../styles/history.css'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { hrefOf, navigate } from '../../state/router'
import { nodeById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, dayOf, relativeTime, timeInDay } from '../format'
import { ProjectIcon } from '../icons'
import { setPanel } from '../overlays'
import { ActorAvatar } from '../parts'
import { atMark } from '../slot'
import { changesIn, type Entry, entriesOf, groupsOf, plainBlock } from './changes'
import {
  describe,
  describeAutomation,
  describeEntry,
  describeTerminal,
  isDocChange,
  nodeOf,
  type Reading,
  reachOf,
  titleOf,
  wordsOf,
} from './describeChange'

type UndoConflict = Extract<ActionError, { code: 'undo_conflict' }>['conflicts'][number]
type Target = Omit<Input<'history.undo'>, 'projectId' | 'resolutions'>
type RowChange = Change['rows'][number]

/** A group of more than this many changes is called out as large before it can be undone. */
const WIDE_GROUP = 5
/** The most the server returns for one list; a group this long may continue past what is shown. */
const GROUP_LIMIT = 500
const LATEST = 100
/** How many blocks or cells of a change are spelled out before one asks for the rest. */
const FIRST = 3

/** What is live changes only by publishing, and git history only grows: the server undoes neither. */
const isAppChange = (c: Change) => c.action === 'apps.push' || c.action === 'apps.publish'

/** The first few of a change's parts, and the others once asked for. */
function Parts<T>({
  of,
  total = of.length,
  more,
  keyOf,
  children,
}: {
  of: readonly T[]
  /** With those the server did not send. */
  total?: number
  more: (n: number) => string
  keyOf: (part: T) => string
  children: (part: T) => ReactNode
}) {
  const [all, setAll] = useState(false)
  if (!of.length) return null
  const shown = all ? of : of.slice(0, FIRST)
  const left = total - shown.length
  return (
    <>
      <ul className="change-blocks">
        {shown.map((part) => (
          <li key={keyOf(part)} className="change-block">
            {children(part)}
          </li>
        ))}
      </ul>
      {left <= 0 ? null : shown.length < of.length ? (
        <button type="button" className="change-more" onClick={() => setAll(true)}>
          {more(left)}
        </button>
      ) : (
        <span className="change-more">{more(left)}</span>
      )}
    </>
  )
}

/** A block drawn as it stands in the document: a box before a task, a dot before an item. */
function Block({ row }: { row: RowChange['after'] }) {
  const block = plainBlock(row)
  const words = wordsOf(row)
  return (
    <span className="change-words" data-mark={block?.mark ?? undefined}>
      {words || <span className="muted">{text.history.blockEmpty}</span>}
    </span>
  )
}

function Was({
  as: As = 'span',
  label,
  children,
}: {
  as?: 'ins' | 'del' | 'span'
  label: string
  children: ReactNode
}) {
  return (
    <As className="change-was">
      <span className="change-block-label">{label}</span>
      {children}
    </As>
  )
}

function DocRows({ change }: { change: Change }) {
  const t = text.history
  const rows = change.rows.filter((r) => r.table === '_aina_doc_blocks' && r.before?.md !== r.after?.md)
  const same = (r: RowChange) => JSON.stringify(plainBlock(r.before)) === JSON.stringify(plainBlock(r.after))
  return (
    <Parts of={rows} more={t.moreBlocks} keyOf={(r) => JSON.stringify(r.key)}>
      {(r) =>
        !r.before ? (
          <Was as="ins" label={t.blockAdded}>
            <Block row={r.after} />
          </Was>
        ) : !r.after ? (
          <Was as="del" label={t.blockRemoved}>
            <Block row={r.before} />
          </Was>
        ) : same(r) ? (
          <Was label={t.blockStyled}>
            <Block row={r.after} />
          </Was>
        ) : (
          <>
            <Was as="del" label={t.blockBefore}>
              <Block row={r.before} />
            </Was>
            <Was as="ins" label={t.blockAfter}>
              <Block row={r.after} />
            </Was>
          </>
        )
      }
    </Parts>
  )
}

/** A project's icon before and after it was changed. */
function ProjectIcons({ detail }: { detail: Change['detail'] }) {
  const t = text.history
  if (detail?.change !== 'icon') return null
  const drawn = (icon: string | null) => (
    <span role="img" aria-label={icon ?? t.defaultIcon} title={icon ?? t.defaultIcon}>
      <ProjectIcon project={{ icon }} />
    </span>
  )
  return (
    <span className="change-blocks">
      <Was as="del" label={t.blockBefore}>
        {drawn(detail.from)}
      </Was>
      <Was as="ins" label={t.blockAfter}>
        {drawn(detail.to)}
      </Was>
    </span>
  )
}

/** A database change's cells, each with its value before and after. */
function DatabaseCells({ detail }: { detail: Change['detail'] }) {
  const t = text.history
  const table =
    detail?.change === 'database'
      ? detail
      : detail?.change === 'database_tables' && detail.tableCount === 1 && !detail.structure.length
        ? detail.tables[0]
        : undefined
  if (!table || table.structure.length) return null
  return (
    <Parts of={table.cells} total={table.cellCount} more={t.moreCells} keyOf={(c) => `${c.row}:${c.column}`}>
      {(c) => (
        <>
          <span className="change-cell">{t.cellIn(c.row, c.column)}</span>
          <Was as="del" label={t.blockBefore}>
            {c.before || t.cellEmpty}
          </Was>
          <Was as="ins" label={t.blockAfter}>
            {c.after || t.cellEmpty}
          </Was>
        </>
      )}
    </Parts>
  )
}

/** The page a change was made on, when it was not made in Aina itself. */
const appOf = ({ via }: Change): string | null =>
  via.kind === 'app' ? text.reason.viaApp(nodeById(via.appId)?.title ?? null) : null

/** Who did it, and for an agent whose it is. */
function useWho() {
  const me = useWorkspace((s) => s.me?.id)
  return ({ actor }: Change): string => {
    if (actor.kind === 'human') return actor.name
    if (actor.kind === 'automation') return text.actor.automation(actor.source)
    const { userId, name } = actor.onBehalfOf
    const agent = shownAgent(actor)
    return text.history.agentOf(text.agents.label(agent.name, agent.system), userId === me ? null : name)
  }
}

/**
 * Why, when its author said. An agent's reason is its own claim (spec §8.3), so it stands as what it said, with
 * the model it says it is.
 */
function Reason({ change }: { change: Change }) {
  const { reason, reasonIsClaim, model } = change
  if (!reason) return null
  return (
    <span className="change-reason">
      {reasonIsClaim ? text.reason.claim(reason) : text.reason.human(reason)}
      {model ? <span className="muted"> {text.reason.model(model)}</span> : null}
    </span>
  )
}

/** The line, with the page it names as the way there. */
function Line({ entry, reading }: { entry: Entry; reading: Reading }) {
  const node = entry.kind === 'one' ? nodeOf(entry.change) : undefined
  const mark = node && node.id !== reading.page ? node.title : undefined
  const [before, title, after] = atMark(describeEntry(entry, { ...reading, mark }))
  if (!node || title === null) return before
  const route = { name: 'node', projectId: node.projectId, nodeId: node.id } as const
  return (
    <>
      {before}
      <a
        href={hrefOf(route)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          setPanel('history', false)
          navigate(route)
        }}
      >
        {title}
      </a>
      {after}
    </>
  )
}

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
        <p className="callout warning" role="note">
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
  const who = useWho()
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
      <li key={c.id} className="change">
        <ActorAvatar actor={c.actor} />
        <div className="change-text">
          <p className="change-title">
            <Line entry={e} reading={reading} />
          </p>
          <p className="change-meta">
            {[who(c), appOf(c)].filter(Boolean).join(' ')} ·{' '}
            <time dateTime={c.at} title={absoluteTime(c.at)}>
              {timeInDay(c.at)}
            </time>
          </p>
          {e.kind === 'one' ? (
            <>
              <Reason change={c} />
              {isDocChange(c) && c.detail?.change !== 'imported' ? <DocRows change={c} /> : null}
              <DatabaseCells detail={c.detail} />
              <ProjectIcons detail={c.detail} />
            </>
          ) : (
            <details className="change-steps">
              <summary>
                <AinaIcon name="alt-arrow-right" />
                {e.kind === 'uploads' ? text.history.uploads : text.history.steps(e.changes.length)}
              </summary>
              <ul>
                {e.changes.map((x) => (
                  <li key={x.id}>
                    <span>{describe(x, reading)}</span>
                    {undo(x)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {groupId ? (
            <button type="button" className="change-more" disabled={busy} onClick={() => void openGroup(groupId)}>
              {text.history.undoGroup}
            </button>
          ) : null}
        </div>
        {e.kind === 'one' ? undo(c) : null}
      </li>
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
