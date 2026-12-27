import { AinaIcon, Button } from '@aina/ui'
/** One row with all its columns, for the views that show only a part of it. */
import { isComposing } from '@ui-sdk/core'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { type RefObject, useEffect, useRef } from 'react'
import { type CellValue, type Column, isBlank, type TableRow } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { type CellActions, CellPanel } from './CellPanel'
import type { Leave, OpenEditor } from './editing'
import { titleOf } from './laid'
import { writable } from './rules'
import { CellContent, TypeIcon } from './values'

const t = text.database

export type OpenRow = {
  readonly rowId: string
  /** The column being edited, and what was in it when that began. */
  readonly field: { readonly column: Column; readonly value: CellValue | null } | null
}

export function RowDialog({
  projectId,
  open,
  row,
  columns,
  editable,
  editor,
  notice,
  source,
  actionsFor,
  onField,
  onEdit,
  onRefused,
  onDelete,
  onClose,
  finalFocus,
}: {
  projectId: ProjectId
  open: OpenRow | null
  /** Null once it is not there any more. */
  row: TableRow | null
  columns: readonly Column[]
  editable: boolean
  editor: RefObject<OpenEditor | null>
  notice?: string | undefined
  /** The way to the database, from a window opened away from it. */
  source?: { readonly label: string; open(): void } | undefined
  actionsFor: (rowId: string, column: Column) => CellActions
  onField: (columnId: string | null) => void
  onEdit: (rowId: string, column: Column, value: CellValue | null, seen: CellValue | null) => void
  onRefused: (typed: string, why: string) => void
  onDelete: (rowId: string) => void
  onClose: () => void
  /** Where the focus goes once it is closed; without it, to what it was opened from or what is next to that. */
  finalFocus?: (() => HTMLElement | null) | undefined
}) {
  const list = useRef<HTMLDivElement>(null)
  const field = open?.field ?? null
  /** Back to reading the field, with the focus where the editor was. */
  const shut = (columnId: string) => {
    onField(null)
    requestAnimationFrame(() => {
      if (editor.current) return
      list.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(columnId)}"]`)?.focus()
    })
  }
  const editing = field?.column.id
  useEffect(() => {
    if (!editing) return
    list.current?.querySelector<HTMLElement>('[data-open] :is(input:not([type="file"]), textarea, button)')?.focus()
  }, [editing])
  const leave = (column: Column, how: Leave) => {
    const own = columns.filter((c) => writable(c) && c.type !== 'bool')
    const next = how === 'stay' ? undefined : own[own.findIndex((c) => c.id === column.id) + (how === 'next' ? 1 : -1)]
    if (next) onField(next.id)
    else shut(column.id)
  }
  return (
    <Dialog
      presentation="auto"
      open={open !== null && row !== null}
      onOpenChange={(o) => {
        if (o) return
        editor.current?.close()
        onClose()
      }}
    >
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent
        className="aina-dialog db-row-dialog"
        finalFocus={finalFocus}
        onKeyDownCapture={(e) => {
          // The first Escape is about what is being edited; the next one closes the row.
          if (e.key !== 'Escape' || !field || isComposing(e)) return
          e.preventDefault()
          e.stopPropagation()
          editor.current?.drop()
          shut(field.column.id)
        }}
      >
        {open && row ? (
          <>
            <DialogTitle className="aina-dialog-title">{titleOf(row, columns)}</DialogTitle>
            {notice ? (
              <p className="db-row-notice" role="status">
                {notice}
              </p>
            ) : null}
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
                        onCancel={() => shut(column.id)}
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
            {source ? (
              <Button className="db-start" variant="ghost" onClick={source.open}>
                <AinaIcon name="square-arrow-right-up" />
                {source.label}
              </Button>
            ) : null}
            {editable ? (
              <Button className="db-start" variant="ghost" danger onClick={() => onDelete(row.id)}>
                <AinaIcon name="trash-bin-minimalistic" />
                {t.row.delete}
              </Button>
            ) : null}
            <DialogClose className="aina-icon-button aina-dialog-close" aria-label={t.views.close}>
              <AinaIcon name="close" />
            </DialogClose>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
