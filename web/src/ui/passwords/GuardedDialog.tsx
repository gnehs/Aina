import '@aina/ui/Overlay.css'
import { AinaIcon, IconButton } from '@aina/ui'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { type ReactNode, useRef, useState } from 'react'
import { text } from '../../text'
import { Confirm } from '../share/parts'

const t = text.secrets

/**
 * The dialog of `@aina/ui`, which that one gives no way to keep open. While what is in it has unsaved
 * changes, Escape, a press outside and a swipe down ask first. Its buttons that close it never do.
 */
export function GuardedDialog({
  title,
  open,
  onClose,
  onClosed,
  children,
}: {
  title: string
  open: boolean
  onClose: () => void
  onClosed: () => void
  children: (onDirty: (dirty: boolean) => void) => ReactNode
}) {
  const [dirty, setDirty] = useState(false)
  const [asking, setAsking] = useState(false)
  // It may close under the question, when a save that was on its way arrives.
  if (asking && !open) setAsking(false)
  const content = useRef<HTMLDivElement>(null)
  const keep = () => {
    setAsking(false)
    // A refused swipe that was still moving can leave a sheet resting partly under the screen.
    const sheet = content.current
    if (sheet?.dataset.presentation !== 'sheet') return
    const under = sheet.getBoundingClientRect().bottom - window.innerHeight
    if (under > 1) sheet.parentElement?.scrollBy(0, under)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o, details) => {
        if (o) return
        // Refused here and not with `dismissible`: a sheet on a touch screen lays itself out for that only as it
        // changes size, so turning it off while open lets a swipe take the sheet away and leave it open.
        if (dirty && ['escape-key', 'outside-press', 'swipe', 'back'].includes(details.reason)) {
          details.cancel()
          setAsking(true)
        } else onClose()
      }}
      onOpenChangeComplete={(o) => !o && onClosed()}
      presentation="auto"
    >
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent ref={content} className="aina-dialog">
        <DialogTitle className="aina-dialog-title">{title}</DialogTitle>
        <div className="aina-dialog-body">{children(setDirty)}</div>
        {/* In here, so that it lies over this dialog. */}
        <Confirm
          open={open && asking}
          title={t.discardTitle}
          body={t.discardBody}
          confirm={t.discard}
          danger
          onClose={keep}
          onConfirm={() => {
            setAsking(false)
            onClose()
          }}
        />
        {/* Last, so opening it puts the focus in the first field; the style sheet puts it at the top. */}
        <DialogClose render={<IconButton label={t.close} className="aina-dialog-close" />}>
          <AinaIcon name="close" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
