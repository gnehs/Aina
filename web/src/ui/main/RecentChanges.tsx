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
import { nodeById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { appOf, ChangeReason } from '../share/ChangeReason'

type UndoConflict = Extract<ActionError, { code: 'undo_conflict' }>['conflicts'][number]
type Target = Omit<Input<'history.undo'>, 'projectId' | 'resolutions'>
type Row = Change['rows'][number]['after']
type TableDetail = Omit<Extract<NonNullable<Change['detail']>, { change: 'database' }>, 'change'>
type SheetDetail = Extract<NonNullable<Change['detail']>, { change: 'sheet' }>

/** A group of more than this many changes is called out as large before it can be undone. */
const WIDE_GROUP = 5
/** The most the server returns for one list; a group this long may continue past what is shown. */
const GROUP_LIMIT = 500

/** A doc block's Markdown, cut to one short line. */
const mdOf = (row: Row) => {
  if (!row || typeof row.md !== 'string') return null
  const embedded = /^!\[\]\(aina:\/\/\w+\/([\w-]+)[^)]*\)$/.exec(row.md)?.[1]
  if (embedded) return text.history.blockEmbed(nodeById(embedded)?.title ?? null)
  const line = row.md.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 60)}…` : line
}
/** A database row by what is readable in it: its words and numbers, without the ids of options. */
const cellsOf = (row: Row) => {
  if (!row || typeof row.cells !== 'string') return null
  const values = Object.values(JSON.parse(row.cells) as Record<string, unknown>)
  const readable = values.filter((v) => typeof v === 'number' || (typeof v === 'string' && !v.startsWith('opt_')))
  return readable.slice(0, 3).join('、').slice(0, 60)
}
const titleOf = (row: Row) => {
  if (row && typeof row.title === 'string') return row.title
  // A database's columns and views go by their name.
  if (row && typeof row.name === 'string') return row.name
  return cellsOf(row) ?? mdOf(row)
}
/** What is live changes only by publishing, and git history only grows: the server undoes neither. */
const isAppChange = (c: Change) => c.action === 'apps.push' || c.action === 'apps.publish'
const isDocChange = (c: Change) => c.rows.some((r) => r.table === '_aina_doc_blocks')

/** Up to three of a doc change's blocks, each with its text before and after. */
function DocRows({ change }: { change: Change }) {
  const rows = change.rows.filter((r) => r.table === '_aina_doc_blocks')
  const shown = rows.filter((r) => mdOf(r.before) !== mdOf(r.after)).slice(0, 3)
  if (!shown.length) return null
  return (
    <ul className="change-blocks">
      {shown.map((r) => {
        const before = r.before ? (mdOf(r.before) ?? '') : null
        const after = r.after ? (mdOf(r.after) ?? '') : null
        return (
          <li key={JSON.stringify(r.key)} className="change-block">
            {before !== null ? (
              <del>
                <span className="change-block-label">{text.history.blockBefore}</span>
                {before || text.history.blockEmpty}
              </del>
            ) : null}
            {after !== null ? (
              <ins>
                <span className="change-block-label">{text.history.blockAfter}</span>
                {after || text.history.blockEmpty}
              </ins>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** Up to three of a database change's cells, each with its value before and after. */
function DatabaseCells({ detail }: { detail: TableDetail }) {
  if (detail.structure.length || !detail.cells.length) return null
  const { blockBefore, blockAfter, cellEmpty, cellIn } = text.history
  return (
    <ul className="change-blocks">
      {detail.cells.slice(0, 3).map((c) => (
        <li key={`${c.row}:${c.column}`} className="change-block">
          <span className="change-block-label">{cellIn(c.row, c.column)}</span>
          <del>
            <span className="change-block-label">{blockBefore}</span>
            {c.before || cellEmpty}
          </del>
          <ins>
            <span className="change-block-label">{blockAfter}</span>
            {c.after || cellEmpty}
          </ins>
        </li>
      ))}
    </ul>
  )
}

function describeTerminal(detail: Change['detail']): string | null {
  const d = text.history.describe.terminal
  switch (detail?.change) {
    case 'terminal_command':
      return d.command(detail)
    case 'terminal_shell':
      return d.shell(detail.open)
    case 'terminal_paused':
      return d.paused(detail.name, detail.paused)
    case 'terminal_reach':
      return d.reach(detail.what, detail.allowed)
    default:
      return null
  }
}

function describeAutomation(detail: Change['detail']): string | null {
  const d = text.history.describe.automation
  switch (detail?.change) {
    case 'trigger':
      return d.trigger(detail.name, detail.did)
    case 'automation_paused':
      return d.paused(detail.paused)
    case 'automation_site':
      return d.site(detail.site, detail.allowed)
    case 'wake_consent':
      return d.consent(detail.name, detail.agent, detail.allowed)
    case 'secret':
      return d.secret(detail.name, detail.did)
    default:
      return null
  }
}

/** One line per change, in words a person reads; built from the rows' before and after values. */
export function describe(c: Change): string {
  const d = text.history.describe
  const ran = describeTerminal(c.detail) ?? describeAutomation(c.detail)
  if (ran !== null) return ran
  if (c.detail?.change === 'app_access') return d.appAccess(c.detail)
  if (c.detail?.change === 'imported') return d.imported(c.detail.name, c.detail.amount, c.detail.kind)
  if (c.detail?.change === 'restored') return d.restoredFrom(c.detail.title, c.detail.name, absoluteTime(c.detail.at))
  if (c.action !== 'history.undo' && isDocChange(c)) {
    const added = c.rows.filter((r) => !r.before && r.after).length
    const removed = c.rows.filter((r) => r.before && !r.after).length
    const changed = c.rows.filter((r) => r.before && r.after && mdOf(r.before) !== mdOf(r.after)).length
    return d.docBlocks(added, changed, removed)
  }
  const first = c.rows[0]
  const title = titleOf(first?.after ?? null) ?? titleOf(first?.before ?? null) ?? text.history.untitledRow
  if (c.action.startsWith('files.')) return describeFiles(c)
  switch (c.action) {
    case 'tree.create_node':
      return d.create(title)
    case 'tree.rename_node':
      return d.rename(titleOf(first?.before ?? null) ?? title, title)
    case 'tree.move_node':
      return d.move(title)
    case 'tree.delete_node':
      return d.delete(title) + (c.detail?.change === 'hidden_along' ? d.hiddenAlong(c.detail.nodes) : '')
    case 'tree.restore_node':
      return d.restore(title)
    case 'tree.set_icon':
      return d.icon(title)
    case 'apps.push':
      return c.detail?.change === 'app_pushed' ? d.appPushed(c.detail.message) : d.rows(c.rows.length)
    case 'apps.publish': {
      const node = c.rows[0]?.node
      const name = (node && nodeById(node)?.title) ?? text.history.untitledRow
      return c.detail?.change === 'app_published' ? d.appPublished(name, c.detail) : d.rows(c.rows.length)
    }
    case 'history.undo':
      return d.undo(c.undoes.length)
    case 'sheet.apply':
    case 'sheet.edit_range':
    case 'sheet.edit_structure':
      return c.detail?.change === 'sheet' ? describeSheet(c.detail) : d.rows(c.rows.length)
    default:
      if (c.detail?.change === 'database') return describeTable(c.detail, databaseOf(c))
      if (c.detail?.change === 'database_tables') {
        const { structure, tables, tableCount } = c.detail
        const more = tableCount > tables.length ? [d.moreTables(tableCount - tables.length)] : []
        return [...structure, ...tables.map((x) => describeTable(x, null)), ...more].join('；')
      }
      return d.rows(c.rows.length)
  }
}

const databaseOf = (c: Change) => {
  const node = c.rows[0]?.node
  return (node && nodeById(node)?.title) ?? null
}

/** A table that goes by the name of its database is not named again. */
function describeTable(change: TableDetail, database: string | null): string {
  const { table, structure, cells, cellCount, added, addedCount, removed, removedCount } = change
  const d = text.history.describe
  const parts = [...structure]
  if (addedCount) parts.push(d.rowsAdded(added, addedCount))
  if (removedCount) parts.push(d.rowsRemoved(removed, removedCount))
  if (cellCount) parts.push(d.cells([...new Set(cells.map((c) => c.row))], cellCount))
  const said = parts.length ? parts.join('；') : d.rowsMoved
  return table && table !== database ? d.inTable(table, said) : said
}

/** A file's versions are rows of their own; what happened is told by the files they belong to. */
function describeFiles(c: Change): string {
  const d = text.history.describe
  const files = c.rows.filter((r) => r.table === '_aina_files')
  const [first] = files
  const name = titleOf(first?.after ?? null) ?? text.history.untitledRow
  const what = files.length === 1 ? d.fileOne(name) : d.fileMany(files.length)
  switch (c.action) {
    case 'files.start_own_upload':
      return d.appFolderMade(String(c.rows[0]?.after?.folder ?? ''))
    case 'files.upload': {
      const version = first?.after?.version
      return typeof version === 'number' && version > 1 ? d.fileVersion(name, version) : d.fileAdded(name)
    }
    case 'files.restore_version':
      return d.fileVersionRestored(name)
    case 'files.rename':
      return d.rename(titleOf(first?.before ?? null) ?? name, name)
    case 'files.move':
      return d.filesMoved(what, String(first?.after?.folder ?? ''))
    case 'files.move_folder':
      return d.folderMoved(files.length)
    case 'files.tag':
      return d.filesTagged(what)
    case 'files.delete':
      return d.filesDeleted(what)
    case 'files.restore':
      return d.filesRestored(what)
    default:
      return d.rows(c.rows.length)
  }
}

/** A sheet write's detail, recorded at write time: structure changes and the A1 addresses of cells. */
function describeSheet({ structure, cells, cellCount }: SheetDetail): string {
  const parts = [...structure]
  // Formula references rewritten by a row insert are not news; name cells only for plain edits.
  if (cells.length && !parts.length) parts.push(text.history.describe.sheetCells(cells, cellCount))
  return parts.length ? parts.join('；') : text.history.describe.sheetOther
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
      <AlertDialogTitle className="dialog-title">{text.history.groupTitle}</AlertDialogTitle>
      <AlertDialogDescription className="dialog-description">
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
      <div className="dialog-actions">
        <AlertDialogClose className="button">{text.history.cancel}</AlertDialogClose>
        <button type="button" className="button primary" disabled={!changes || busy} onClick={onConfirm}>
          {changes ? text.history.confirmGroup(changes.length) : text.history.confirm}
        </button>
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
  row?: NonNullable<Input<'history.list_changes'>['row']> | undefined
  /** What was done with the project's automations and secrets instead of its content. */
  about?: 'automation'
}) {
  const revision = useWorkspace((s) => s.revision)
  const [changes, setChanges] = useState<Change[] | null | 'failed'>(null)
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
    api.call('history.list_changes', { projectId: project.id, limit: 100, kind, row }).then(
      (r) => live && setChanges(r.changes),
      () => live && setChanges('failed'),
    )
    return () => {
      live = false
    }
  }, [project.id, revision, rowKey, kind])

  const { shown, undone, grouped } = useMemo(() => {
    const list = Array.isArray(changes) ? changes : []
    const undone = new Set(list.flatMap((c) => c.undoes))
    const inGroup = new Set<string>()
    const grouped = new Set<string>()
    for (const c of list) {
      if (c.kind !== 'content') continue
      if (inGroup.has(c.groupId)) grouped.add(c.groupId)
      inGroup.add(c.groupId)
    }
    const shown = list
      .filter((c) =>
        about
          ? describeAutomation(c.detail) !== null
          : kind === 'event'
            ? describeTerminal(c.detail) !== null
            : !nodeId || c.rows.some((r) => r.node === nodeId),
      )
      .slice(0, 30)
    return { shown, undone, grouped }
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
      const r = await api.call('history.list_changes', { projectId: project.id, groupId, limit: GROUP_LIMIT })
      setDialog({ kind: 'group', target, changes: r.changes.filter((c) => c.kind === 'content') })
    } catch (error) {
      setDialog(null)
      reportFailure(error)
    }
  }

  return (
    <section aria-label={text.history.title}>
      {changes === null ? (
        <p className="muted">{text.history.loading}</p>
      ) : changes === 'failed' ? (
        <p className="muted">{text.history.loadFailed}</p>
      ) : shown.length === 0 ? (
        <p className="muted">{text.history.empty}</p>
      ) : (
        <ul className="change-list">
          {shown.map((c, i) => {
            const firstOfGroup = shown.findIndex((x) => x.groupId === c.groupId) === i
            return (
              <li key={c.id} className="change">
                <span className="change-text">
                  <span className="change-title">{describe(c)}</span>
                  <span className="change-meta">
                    {text.history.by([actorName(c.actor), appOf(c)].filter(Boolean).join(' '), relativeTime(c.at))}
                    <span className="muted">（{absoluteTime(c.at)}）</span>
                  </span>
                  <ChangeReason change={c} />
                  {isDocChange(c) && c.detail?.change !== 'imported' ? <DocRows change={c} /> : null}
                  {c.detail?.change === 'database' ? <DatabaseCells detail={c.detail} /> : null}
                </span>
                {readOnly || isAppChange(c) || c.kind === 'event' ? null : undone.has(c.id) ? (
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
                    {grouped.has(c.groupId) && firstOfGroup ? (
                      <button
                        type="button"
                        className="button small ghost"
                        disabled={busy}
                        onClick={() => void openGroup(c.groupId)}
                      >
                        {text.history.undoGroup}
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
            <GroupConfirm changes={dialog.changes} busy={busy} onConfirm={() => void run(dialog.target)} />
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
