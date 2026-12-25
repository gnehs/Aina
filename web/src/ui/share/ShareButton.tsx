import { AinaIcon, Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/sharing.css'
import type { ProjectId } from '../../domain'
import { openProjectSettings } from '../../state/router'
import { text } from '../../text'

/** The project page's entry to members and sharing. */
export function ShareButton({ projectId }: { projectId: ProjectId }) {
  return (
    <Button onClick={() => openProjectSettings({ projectId, section: 'members' })}>
      <AinaIcon name="users-group-rounded" />
      {text.share.open}
    </Button>
  )
}
