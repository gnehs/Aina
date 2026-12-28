import { Button } from '@aina/ui'
/** Whether what was changed in a table has been saved, or that it cannot be changed. */
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { SaveStatus } from '../../main/SaveStatus'
import type { TableState } from './session'

const t = text.database

export function Status({
  state,
  editable,
  onRetry,
  quiet = false,
}: {
  state: TableState
  editable: boolean
  onRetry: () => void
  /** Only what went wrong, where something else already says in the title bar whether all is saved. */
  quiet?: boolean
}) {
  const guest = useWorkspace((s) => s.guest)
  if (!editable) return guest ? null : <p className="db-status">{t.readOnly}</p>
  const { save } = state
  return (
    <>
      {quiet ? null : <SaveStatus is={save.kind} />}
      <p className="db-status" role="status" data-state={save.kind}>
        {save.kind === 'failed' || save.kind === 'offline' ? (
          <>
            <span className="db-status-text">
              {save.kind === 'failed' ? t.save.failed(save.message) : t.save.offline}
            </span>
            <Button small variant="ghost" onClick={onRetry}>
              {t.save.retry}
            </Button>
          </>
        ) : null}
      </p>
    </>
  )
}
