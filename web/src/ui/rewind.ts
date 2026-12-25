import type { ProjectId, RestorePointId } from '../domain'
import { notify } from '../state/feedback'
import { workspace } from '../state/workspace'
import { text } from '../text'

/** Rewinds a project and offers the way back to how it was. `label`: what it went back to. false: it did not. */
export async function rewindTo(projectId: ProjectId, pointId: RestorePointId, label: string): Promise<boolean> {
  const before = await workspace.rewind(projectId, pointId)
  if (!before) return false
  notify(text.timeMachine.rewound(label), {
    type: 'success',
    duration: 12000,
    action: {
      label: text.timeMachine.undoRewind,
      onAction: async () => {
        if (await workspace.rewind(projectId, before)) notify(text.timeMachine.undone, { type: 'success' })
      },
    },
  })
  return true
}
