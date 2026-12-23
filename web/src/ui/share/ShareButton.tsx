import { Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/sharing.css'
import { Users } from 'lucide-react'
import { type ComponentProps, useState } from 'react'
import type { Project } from '../../domain'
import { text } from '../../text'
import { chunk } from '../OnDemand'
import { OnOpen } from '../OnOpen'
import { AgentAvatar } from '../parts'
import type ShareDialog from './ShareDialog'

const shareDialog = chunk<ComponentProps<typeof ShareDialog>>(() => import('./ShareDialog'))

/** The project page's entry to members and sharing. The dialog's code loads on first open. */
export function ShareButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button className="share-button" small onClick={() => setOpen(true)}>
        <Users size={14} strokeWidth={1.75} aria-hidden="true" />
        {text.share.open}
      </Button>
      <OnOpen
        of={shareDialog}
        open={open}
        props={{ project, open, onOpenChange: setOpen }}
        onClose={() => setOpen(false)}
      />
    </>
  )
}

/** Who made a draft and the reason it gave, labelled as the agent's own words. */
export function DraftOrigin({ project }: { project: Project }) {
  const { draft, createdByAgent } = project
  if (!draft) return null
  const { agentName: name, agentSystem, reason, ...picture } = draft
  return (
    <p>
      {createdByAgent ? <AgentAvatar agent={{ ...picture, id: createdByAgent, name }} size={20} beside /> : null}{' '}
      {text.draft.origin(text.agents.label(name, agentSystem), reason)}
    </p>
  )
}
