/** What opens for one cell: the editor its column calls for, or all of what it holds where it cannot be changed. */
import type { Option, Ref } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import type { EditorProps } from './editing'
import { ChoicePanel, DatePanel, FullCell, isTyped, TypedPanel } from './editors'
import { FilePanel, HeldFiles, LinkedRows, RelationPanel } from './linked'
import { writable } from './rules'

export type CellActions = {
  readonly onPick: (columnId: string, refs: readonly Ref[]) => void
  readonly onUpload: (files: readonly File[]) => void
  readonly onPreview: (files: readonly Ref[], at: string) => void
  readonly onCreate: (name: string) => Promise<Option | null>
  /** An option that was made after the editor had closed. */
  readonly onCreatedLate: (optionId: string) => void
}

export function CellPanel({
  projectId,
  editable,
  actions,
  ...editor
}: EditorProps & { projectId: ProjectId; editable: boolean; actions: CellActions }) {
  const { column, value } = editor
  const { onPick, onUpload, onPreview, onCreate, onCreatedLate } = actions
  if (column.type === 'relation') {
    return editable && writable(column) ? (
      <RelationPanel {...editor} projectId={projectId} onPick={onPick} />
    ) : (
      <LinkedRows projectId={projectId} column={column} value={value} />
    )
  }
  if (column.type === 'file') {
    return editable ? (
      <FilePanel {...editor} projectId={projectId} onPick={onPick} onUpload={onUpload} onPreview={onPreview} />
    ) : (
      <HeldFiles projectId={projectId} column={column} value={value} onPreview={onPreview} />
    )
  }
  if (!editable) return <FullCell column={column} value={value} />
  if (isTyped(column)) return <TypedPanel {...editor} />
  if (column.type === 'date') return <DatePanel {...editor} />
  return <ChoicePanel {...editor} onCreate={onCreate} onCreatedLate={onCreatedLate} />
}
