import { AinaIcon, Button } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
/** One row with all its columns, for the views that show only a part of it. */
import { isComposing } from '@ui-sdk/core'
import { DialogBackdrop, DialogClose, DialogTitle } from '@ui-sdk/react/dialog'
import { type RefObject, useRef } from 'react'
import type { CellValue, Column, TableRow } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import type { CellActions } from './CellPanel'
import type { OpenEditor } from './editing'
import { titleOf } from './laid'
import { RowFields, useShutField } from './RowFields'

const t = text.database
const BodyIcon = iconOfKind('doc')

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
  body,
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
  /** The way to the row's document, or to making one. */
  body?: { readonly label: string; readonly busy: boolean; open(): void } | undefined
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
  const shut = useShutField(list, editor, onField)
  return (
    <SheetDialog
      open={open !== null && row !== null}
      onOpenChange={(o) => {
        if (o) return
        editor.current?.close()
        onClose()
      }}
    >
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent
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
            <RowFields
              {...{ projectId, row, columns, field, editable, editor, actionsFor, onField, onEdit, onRefused }}
              list={list}
              onShut={shut}
            />
            {body ? (
              <Button className="db-start" variant="ghost" disabled={body.busy} onClick={body.open}>
                <BodyIcon size={16} />
                {body.label}
              </Button>
            ) : null}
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
      </SheetContent>
    </SheetDialog>
  )
}
