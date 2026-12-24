import { AinaIcon, Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/sharing.css'
import type { ComponentProps } from 'react'
import type { ProjectId } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { chunk } from '../OnDemand'
import { OnOpen } from '../OnOpen'
import { openShare, setPanel, useDeleteTarget, usePanel, useShareTarget } from '../overlays'
import type DeleteDialog from './DeleteProject'
import type ShareDialog from './ShareDialog'

const shareDialog = chunk<ComponentProps<typeof ShareDialog>>(() => import('./ShareDialog'))
const deleteDialog = chunk<ComponentProps<typeof DeleteDialog>>(() => import('./DeleteProject'))

/** The project page's entry to members and sharing. */
export function ShareButton({ projectId }: { projectId: ProjectId }) {
  return (
    <Button onClick={() => openShare(projectId)}>
      <AinaIcon name="users-group-rounded" />
      {text.share.open}
    </Button>
  )
}

/** 成員與分享 and the question about deleting, for whichever project asked. Their code loads on first open. */
export function ProjectDialogs() {
  const projects = useWorkspace((s) => s.projects)
  const shareId = useShareTarget()
  const deleteId = useDeleteTarget()
  const shared = projects.find((p) => p.id === shareId)
  const doomed = projects.find((p) => p.id === deleteId)
  const sharing = usePanel('share')
  const deleting = usePanel('deleteProject')
  const setSharing = (o: boolean) => setPanel('share', o)
  const setDeleting = (o: boolean) => setPanel('deleteProject', o)
  return (
    <>
      {shared ? (
        <OnOpen
          key={shared.id}
          of={shareDialog}
          open={sharing}
          props={{ project: shared, open: sharing, onOpenChange: setSharing }}
          onClose={() => setSharing(false)}
        />
      ) : null}
      {doomed ? (
        <OnOpen
          key={doomed.id}
          of={deleteDialog}
          open={deleting}
          props={{ project: doomed, open: deleting, onOpenChange: setDeleting }}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </>
  )
}
