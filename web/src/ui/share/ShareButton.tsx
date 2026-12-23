import { AinaIcon, Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/sharing.css'
import type { ComponentProps } from 'react'
import type { Project } from '../../domain'
import { text } from '../../text'
import { chunk } from '../OnDemand'
import { OnOpen } from '../OnOpen'
import { setPanel, usePanel } from '../overlays'
import type ShareDialog from './ShareDialog'

const shareDialog = chunk<ComponentProps<typeof ShareDialog>>(() => import('./ShareDialog'))

/** The project page's entry to members and sharing. The dialog's code loads on first open. */
export function ShareButton({ project }: { project: Project }) {
  const open = usePanel('share')
  const setOpen = (o: boolean) => setPanel('share', o)
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <AinaIcon name="users-group-rounded" />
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
