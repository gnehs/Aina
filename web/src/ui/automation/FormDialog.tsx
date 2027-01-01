/** Making or changing an automation of one app, over the app's details. */
import { useState } from 'react'
import type { NodeId, Project } from '../../domain'
import { text } from '../../text'
import { GuardedDialog } from '../GuardedDialog'
import type { Trigger } from './listing'
import { TriggerForm } from './TriggerForm'

const f = text.automation.form

export type FormDialogProps = {
  project: Project
  app: NodeId
  /** null: it is closed. */
  editing: Trigger | 'new' | null
  /** With the id of what was saved, or null. */
  onClose: (saved: string | null) => void
}

export default function FormDialog({ project, app, editing, onClose }: FormDialogProps) {
  // What stays on screen while the dialog fades out.
  const [shown, setShown] = useState(editing)
  if (editing && editing !== shown) setShown(editing)
  return (
    <GuardedDialog
      title={shown === 'new' ? f.newTitle : f.editTitle}
      open={editing !== null}
      onClose={() => onClose(null)}
      onClosed={() => setShown(null)}
    >
      {(onDirty) =>
        shown ? (
          <TriggerForm
            project={project}
            trigger={shown === 'new' ? null : shown}
            app={app}
            onDirty={onDirty}
            onClose={onClose}
          />
        ) : null
      }
    </GuardedDialog>
  )
}
