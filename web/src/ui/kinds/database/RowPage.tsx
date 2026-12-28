import { Button, Loading } from '@aina/ui'
/**
 * The columns of the row whose document is on the page, above it. They are the database's own: the same session,
 * fields and clashes as its page and the row's window.
 */
import './database.css'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { cellText, titleHolds } from '../../../../../server/src/kinds/database/model'
import type { NodeId, ProjectId } from '../../../domain'
import { text } from '../../../text'
import { RowDocs } from './body'
import { CellClashCard, RefusedCard, RowClashCard } from './clashes'
import type { OpenEditor } from './editing'
import { RowFields, useShutField } from './RowFields'
import { CellFiles, useCalledOffDeletes, useRowWork } from './rows'
import { Status } from './Status'
import { clashKey } from './session'
import { pageLook } from './sessions'
import { type TableInfo, useTables } from './tables'
import { useAccess, useFollow } from './useFollow'
import { InProject } from './values'

const t = text.database

type Props = {
  projectId: ProjectId
  databaseId: NodeId
  id: string
  tableId: string
  onTitleShut: (shut: boolean) => void
}

export default function RowPage({ projectId, databaseId, id, tableId, onTitleShut }: Props) {
  const tables = useTables(projectId, databaseId)
  const table = tables.status === 'ready' ? tables.list.find((x) => x.id === tableId) : undefined
  if (!table) return null
  return (
    <InProject value={projectId}>
      <RowDocs projectId={projectId} nodeId={databaseId} at={null}>
        <Fields key={table.id} {...{ projectId, databaseId, table, rowId: id, onTitleShut }} />
      </RowDocs>
    </InProject>
  )
}

function Fields({
  projectId,
  databaseId,
  table,
  rowId,
  onTitleShut,
}: {
  projectId: ProjectId
  databaseId: NodeId
  table: TableInfo
  rowId: string
  onTitleShut: (shut: boolean) => void
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a table renamed is the same table
  const look = useMemo(() => pageLook(projectId, databaseId, table), [projectId, databaseId, table.id])
  const { session } = look
  const state = useSyncExternalStore(look.subscribe, look.snapshot)
  const row = useSyncExternalStore(session.subscribe, () => session.row(rowId))
  const access = useAccess(projectId, null)
  useFollow(session, projectId, { wanted: true, access, past: false })
  const editable = access === 'edit'
  const list = useRef<HTMLDivElement>(null)
  const editor = useRef<OpenEditor | null>(null)
  useEffect(() => {
    look.takeOpen = () => editor.current?.save() ?? true
    return () => {
      look.takeOpen = () => true
    }
  }, [look])
  const { columns, config } = state
  const work = useRowWork({ projectId, look, columns, config, initial: { rowId, field: null } })
  useCalledOffDeletes(state.clashes)
  const field = work.opened?.field ?? null
  const onField = (columnId: string | null) => work.openRow(rowId, columnId ?? undefined)
  const shut = useShutField(list, editor, onField)
  // The page's name is the first column, where that is something a name can be typed into and says it all.
  const [first] = columns
  const nameable = first && (first.type === 'text' || first.type === 'url') ? first : undefined
  const titleShut = !!row && !!first && !(nameable && titleHolds(cellText(row.cells[nameable.id], nameable)))
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new function at every draw of the page
  useEffect(() => onTitleShut(titleShut), [titleShut])

  if (state.phase === 'loading') return <Loading of="text">{text.main.loading}</Loading>
  if (state.phase === 'failed')
    return (
      <p className="muted">
        {t.loadFailed}{' '}
        <Button small onClick={() => void session.load()}>
          {t.save.retry}
        </Button>
      </p>
    )
  if (!row) return null
  // A name the page cannot be typed over has its field here, to be changed in.
  const shown = nameable && !titleShut ? columns.slice(1) : columns
  return (
    <section className="db-row-page" aria-label={t.row.fields}>
      <div className="db-row-page-status">
        <Status state={state} editable={editable} onRetry={() => session.again()} quiet />
      </div>
      {state.clashes.length || state.refused.length ? (
        <ul className="db-clashes" aria-live="polite">
          {state.refused.map((r) => (
            <RefusedCard key={r.step.n} refusal={r} look={look} />
          ))}
          {state.clashes.map((c) =>
            c.kind === 'cell' ? (
              <CellClashCard key={clashKey(c)} clash={c} look={look} />
            ) : (
              <RowClashCard
                key={clashKey(c)}
                clash={c}
                onKeep={() => session.settle(c)}
                onDelete={() => work.removeRow(c.rowId)}
              />
            ),
          )}
        </ul>
      ) : null}
      {shown.length ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: it only hears the keys of the editors inside it
        <div
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !field || e.nativeEvent.isComposing) return
            e.preventDefault()
            editor.current?.drop()
            shut(field.column.id)
          }}
        >
          <RowFields
            {...{ projectId, row, field, editable, editor, list, onField }}
            columns={shown}
            actionsFor={work.actionsFor}
            onShut={shut}
            onEdit={(id, column, value, seen) => look.edit(id, column, value, seen)}
            onRefused={work.refused}
          />
        </div>
      ) : null}
      <CellFiles projectId={projectId} open={work.previewing} onStep={work.setPreviewing} />
    </section>
  )
}
