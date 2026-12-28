/** A row's columns one under another, each edited where it stands: in the row's window and on its document's page. */
import { type RefObject, useCallback, useEffect } from 'react'
import { type CellValue, type Column, isBlank, type TableRow } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { type CellActions, CellPanel } from './CellPanel'
import type { Leave, OpenEditor } from './editing'
import type { OpenRow } from './RowDialog'
import { writable } from './rules'
import { CellContent, TypeIcon } from './values'

const t = text.database

/** Back to reading a field, with the focus where its editor was. */
export function useShutField(
  list: RefObject<HTMLDivElement | null>,
  editor: RefObject<OpenEditor | null>,
  onField: (columnId: string | null) => void,
) {
  return useCallback(
    (columnId: string) => {
      onField(null)
      requestAnimationFrame(() => {
        if (editor.current) return
        list.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(columnId)}"]`)?.focus()
      })
    },
    [list, editor, onField],
  )
}

export function RowFields({
  projectId,
  row,
  columns,
  field,
  editable,
  editor,
  list,
  actionsFor,
  onField,
  onShut,
  onEdit,
  onRefused,
}: {
  projectId: ProjectId
  row: TableRow
  columns: readonly Column[]
  field: OpenRow['field']
  editable: boolean
  editor: RefObject<OpenEditor | null>
  list: RefObject<HTMLDivElement | null>
  actionsFor: (rowId: string, column: Column) => CellActions
  onField: (columnId: string | null) => void
  onShut: (columnId: string) => void
  onEdit: (rowId: string, column: Column, value: CellValue | null, seen: CellValue | null) => void
  onRefused: (typed: string, why: string) => void
}) {
  const editing = field?.column.id
  useEffect(() => {
    if (!editing) return
    list.current?.querySelector<HTMLElement>('[data-open] :is(input:not([type="file"]), textarea, button)')?.focus()
  }, [editing, list])
  const leave = (column: Column, how: Leave) => {
    const own = columns.filter((c) => writable(c) && c.type !== 'bool')
    const next = how === 'stay' ? undefined : own[own.findIndex((c) => c.id === column.id) + (how === 'next' ? 1 : -1)]
    if (next) onField(next.id)
    else onShut(column.id)
  }
  return (
    <div className="db-row-fields" ref={list}>
      {columns.map((column) => {
        const value = row.cells[column.id] ?? null
        const name = (
          <span className="db-row-name">
            <TypeIcon type={column.type} />
            <span>{column.name}</span>
          </span>
        )
        if (field?.column.id === column.id) {
          // As it is now, so an option just added is in it; retyped meanwhile, it stays as it was opened.
          const live = column.type === field.column.type ? column : field.column
          return (
            <div key={column.id} className="db-row-field" data-open="">
              {name}
              <CellPanel
                projectId={projectId}
                editable={editable}
                column={live}
                value={field.value}
                open={editor}
                onCommit={(next, how) => {
                  onEdit(row.id, field.column, next, field.value)
                  leave(column, how)
                }}
                onCancel={() => onShut(column.id)}
                onRefused={onRefused}
                actions={actionsFor(row.id, live)}
              />
            </div>
          )
        }
        const blank = value === null || isBlank(value, column)
        const fixed = column.type === 'bool' ? !editable : blank && !(editable && writable(column))
        return (
          <button
            key={column.id}
            type="button"
            className="db-row-field"
            data-field={column.id}
            disabled={fixed}
            onClick={() => {
              if (column.type === 'bool') return onEdit(row.id, column, value === true ? null : true, value)
              editor.current?.close()
              onField(column.id)
            }}
          >
            {name}
            <span className="db-row-value">
              {blank && column.type !== 'bool' && column.to !== null ? (
                <span className="db-blank">{t.empty}</span>
              ) : (
                <CellContent value={value ?? undefined} column={column} />
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
