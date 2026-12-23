import { Dialog } from '@aina/ui'
import { useState } from 'react'
import { text } from '../text'
import { type Chunk, type Trouble, useChunk, useWayOut } from './OnDemand'

function TroubleDialog({ trouble, again, onClose }: { trouble: Trouble; again: () => void; onClose: () => void }) {
  const { body, button } = useWayOut(trouble, again)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={text.trouble.title} description={body}>
      {button}
    </Dialog>
  )
}

/**
 * Loads a dialog or panel the first time it opens and keeps it mounted after, so closing still animates.
 * `onClose` puts away the reason shown when it cannot be opened; without it nothing is said.
 */
export function OnOpen<P extends object>({
  of,
  open,
  props,
  onClose,
}: {
  of: Chunk<P>
  open: boolean
  props: P
  onClose?: () => void
}) {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  const { view: C, trouble, again } = useChunk(of, open)
  if (C) return opened ? <C {...props} /> : null
  return open && trouble && onClose ? <TroubleDialog trouble={trouble} again={again} onClose={onClose} /> : null
}
