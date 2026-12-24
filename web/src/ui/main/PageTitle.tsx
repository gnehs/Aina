import type { RowKey } from '../../domain'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'

/** The large name at the head of a page, a node's or a project's. Whoever may rename it presses it to do so. */
export function PageTitle({
  rowKey,
  name,
  canRename,
  onEnterNew,
}: {
  rowKey: RowKey
  name: string
  canRename: boolean
  /** After Enter on the name of something just made: the person goes on typing in it. */
  onEnterNew?: () => void
}) {
  const renaming = useWorkspace((s) => s.renaming)
  if (renaming?.key === rowKey && renaming.where === 'title')
    return (
      <InlineRename
        className="page-title-input"
        initial={name}
        onCommit={(v) => {
          workspace.stopRename()
          void workspace.rename(rowKey, v)
        }}
        onCancel={() => workspace.stopRename()}
        onEnter={renaming.isNew ? onEnterNew : undefined}
      />
    )
  return (
    <h1 id="page-title" className="page-title">
      {canRename ? (
        <button
          type="button"
          className="title-button"
          aria-description={text.nodeMenu.rename}
          onClick={() => workspace.startRename(rowKey, 'title')}
        >
          {name}
        </button>
      ) : (
        name
      )}
    </h1>
  )
}
