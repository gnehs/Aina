/**
 * Working on one row: its window, changing its cells, putting files in them, making one and deleting one.
 * The database's page and a doc that shows one do all of it through here.
 */
import { type RefObject, useEffect, useRef, useState } from 'react'
import { familyOf } from '../../../../../server/src/core/filetype'
import {
  type Column,
  cellText,
  idsOf,
  limits,
  type Option,
  type Ref,
  type ViewConfig,
} from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { notify, takeBack } from '../../../state/feedback'
import { addUploads, whenUploaded } from '../../../state/uploads'
import { text } from '../../../text'
import { Preview as FilePreview, type Previewed } from '../../files/Preview'
import { useBodyButton } from './body'
import type { CellActions } from './CellPanel'
import type { OpenEditor } from './editing'
import { refOfFile } from './linked'
import type { TableLook } from './look'
import { type OpenRow, RowDialog } from './RowDialog'
import type { TableState } from './session'
import type { Step } from './steps'

const t = text.database

export const deletedNotice = (rowId: string) => `deleted ${rowId}`

/** A deletion that someone else's change called off has nothing left to undo. */
export function useCalledOffDeletes(clashes: TableState['clashes']) {
  useEffect(() => {
    for (const c of clashes) if (c.kind === 'row') takeBack(deletedNotice(c.rowId))
  }, [clashes])
}

export function useRowWork({
  projectId,
  look,
  columns,
  config,
  initial = null,
  onClose,
}: {
  projectId: ProjectId
  look: TableLook
  columns: readonly Column[]
  config: ViewConfig
  initial?: OpenRow | null
  /** The row's window has been closed, or its row deleted. */
  onClose?: () => void
}) {
  const { session } = look
  const [opened, setOpened] = useState<OpenRow | null>(initial)
  const openRow = (rowId: string, columnId?: string) => {
    const column = columns.find((c) => c.id === columnId)
    const value = columnId ? (session.row(rowId)?.cells[columnId] ?? null) : null
    setOpened({ rowId, field: column ? { column, value } : null })
  }
  const closeRow = () => {
    setOpened(null)
    onClose?.()
  }

  /**
   * A new row starts with the options every row on screen has, or the filter would leave it out as soon as it is
   * drawn again. Only what a filter names exactly is filled in; a comparison leaves too much to guess.
   */
  const create = (after: string | null | undefined, step: Step) => {
    const id = look.create(after, step)
    if (config.match === 'any' && config.filters.length > 1) return id
    for (const f of config.filters) {
      const column = columns.find((c) => c.id === f.column)
      if (f.op !== 'eq' || column?.type !== 'select' || typeof f.value !== 'string') continue
      look.edit(id, column, f.value, null, step)
    }
    return id
  }
  /** Where a view goes by dates, a new row gets one, or it would not show. */
  const createDated = (dateColumn: Column | undefined, day: string, step: Step) => {
    const id = create(undefined, step)
    if (dateColumn) look.edit(id, dateColumn, day, null, step)
    return id
  }

  const removeRow = (rowId: string) => {
    const [title] = columns
    const row = session.row(rowId)
    const name = title && row ? cellText(row.cells[title.id], title) : ''
    closeRow()
    const undo = look.remove(rowId)
    notify(t.row.deleted(name.slice(0, 40)), {
      id: deletedNotice(rowId),
      duration: 8000,
      action: { label: t.row.undo, onAction: () => void undo() },
    })
  }

  const createOption = async (column: Column, name: string): Promise<Option | null> => {
    const done = await session.change([{ op: 'add_options', column: column.id, options: [name] }], null)
    if (!done) return null
    const now = session.snapshot().columns.find((c) => c.id === column.id)
    return now?.options.find((o) => o.name === name) ?? null
  }
  const alsoPick = (rowId: string, column: Column, id: string) => {
    const now = session.row(rowId)?.cells[column.id] ?? null
    look.edit(rowId, column, column.type === 'multi' ? [...(now === null ? [] : idsOf(now)), id] : id, now)
  }
  const refused = (typed: string, why: string) =>
    notify(t.edit.notKept(typed.length > 40 ? `${typed.slice(0, 40)}…` : typed), { type: 'warning', description: why })

  /** By cell: files on their way there. */
  const uploading = useRef(new Map<string, number>())
  /** Puts files in a cell once they are uploaded; each goes in as soon as it is there. */
  const uploadTo = (rowId: string, column: Column, files: readonly File[]) => {
    const cell = `${rowId} ${column.id}`
    const coming = uploading.current.get(cell) ?? 0
    const has = idsOf(session.row(rowId)?.cells[column.id] ?? []).length + coming
    if (has + files.length > limits.links) {
      const description = t.links.fullUpload(has, files.length)
      return notify(t.links.full, { type: 'warning', description })
    }
    uploading.current.set(cell, coming + files.length)
    for (const id of addUploads(
      projectId,
      files.map((file) => ({ file, folder: '' })),
    )) {
      void whenUploaded(id).then((file) => {
        uploading.current.set(cell, (uploading.current.get(cell) ?? 1) - 1)
        if (!file) return
        const row = session.row(rowId)
        const live = session.snapshot().columns.find((c) => c.id === column.id)
        if (!row || live?.type !== 'file') return notify(t.links.uploadedLate(file.name), { type: 'warning' })
        const now = row.cells[column.id] ?? null
        if (idsOf(now ?? []).length >= limits.links) return notify(t.links.uploadedFull(file.name), { type: 'warning' })
        session.pick(column.id, [refOfFile(file)])
        const named = session.snapshot().columns.find((c) => c.id === column.id) ?? live
        look.edit(rowId, named, [...new Set([...idsOf(now ?? []), file.id])], now)
      })
    }
  }
  const [previewing, setPreviewing] = useState<Previewing | null>(null)

  const actionsFor = (rowId: string, column: Column): CellActions => ({
    onPick: session.pick,
    onUpload: (files) => uploadTo(rowId, column, files),
    onPreview: (files, at) => setPreviewing({ files, at }),
    onCreate: (name) => createOption(column, name),
    onCreatedLate: (id) => alsoPick(rowId, column, id),
  })

  return {
    ...{ opened, setOpened, openRow, closeRow, create, createDated, removeRow },
    ...{ actionsFor, createOption, refused, uploadTo, previewing, setPreviewing },
  }
}

type Previewing = { readonly files: readonly Ref[]; readonly at: string }

/** The row's window, and the file looked at from it or from the table. */
export function RowWindows({
  projectId,
  look,
  columns,
  editable,
  editor,
  work,
  notice,
  source,
  finalFocus,
}: {
  projectId: ProjectId
  look: TableLook
  columns: readonly Column[]
  editable: boolean
  editor: RefObject<OpenEditor | null>
  work: ReturnType<typeof useRowWork>
  /** Said in the row's window, where what is behind it cannot be read. */
  notice?: string | undefined
  source?: Parameters<typeof RowDialog>[0]['source']
  finalFocus?: Parameters<typeof RowDialog>[0]['finalFocus']
}) {
  const { opened } = work
  const body = useBodyButton(opened?.rowId, { look, editable, editor, leave: work.closeRow })
  return (
    <>
      <RowDialog
        projectId={projectId}
        open={opened}
        row={opened && look.session.row(opened.rowId)}
        columns={columns}
        editable={editable}
        editor={editor}
        notice={notice}
        source={source}
        body={body}
        actionsFor={work.actionsFor}
        onField={(columnId) => opened && work.openRow(opened.rowId, columnId ?? undefined)}
        onEdit={(rowId, column, value, seen) => look.edit(rowId, column, value, seen)}
        onRefused={work.refused}
        onDelete={work.removeRow}
        onClose={work.closeRow}
        finalFocus={finalFocus}
      />
      <CellFiles projectId={projectId} open={work.previewing} onStep={work.setPreviewing} />
    </>
  )
}

export function CellFiles({
  projectId,
  open,
  onStep,
}: {
  projectId: ProjectId
  open: Previewing | null
  onStep: (next: Previewing | null) => void
}) {
  const files = open?.files.filter((f) => f.file && !f.file.gone) ?? []
  const i = files.findIndex((f) => f.id === open?.at)
  const { id, name, file } = files[i] ?? {}
  return (
    <FilePreview
      projectId={projectId}
      file={
        id && name !== undefined && file
          ? {
              id: id as Previewed['id'],
              name,
              version: file.version,
              size: file.size,
              mime: file.mime,
              family: familyOf(file.mime),
            }
          : null
      }
      missing={false}
      onStep={
        files.length > 1
          ? (by) => {
              const next = files[(i + by + files.length) % files.length]
              if (open && next) onStep({ files: open.files, at: next.id })
            }
          : null
      }
      onClose={() => onStep(null)}
    />
  )
}
