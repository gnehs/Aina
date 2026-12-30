import '@aina/ui/Overlay.css'
import { AinaIcon, IconButton } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { DialogBackdrop, DialogClose, DialogTitle } from '@ui-sdk/react/dialog'
import { type ReactNode, useState } from 'react'
import { text } from '../text'
import { useUnsaved } from './unsaved'

/**
 * The dialog of `@aina/ui`, which that one gives no way to keep open. While what is in it has unsaved
 * changes, Escape, a press outside and a swipe down ask first. Its buttons that close it never do, unless
 * `closeAsks`: then its cross does too, where it is not the way to say never mind.
 */
export function GuardedDialog({
  title,
  open,
  onClose,
  onClosed,
  closeAsks = false,
  className,
  finalFocus,
  children,
}: {
  title: string
  open: boolean
  onClose: () => void
  onClosed: () => void
  closeAsks?: boolean
  className?: string
  finalFocus?: (() => HTMLElement | null) | undefined
  children: (onDirty: (dirty: boolean) => void) => ReactNode
}) {
  const [dirty, setDirty] = useState(false)
  const [question, ask] = useUnsaved(open && dirty, { onDiscard: onClose })
  return (
    <SheetDialog
      open={open}
      onOpenChange={(o, details) => {
        if (o) return
        // Refused here and not with `dismissible`: a sheet on a touch screen lays itself out for that only as it
        // changes size, so turning it off while open lets a swipe take the sheet away and leave it open.
        if (dirty && (closeAsks || ['escape-key', 'outside-press', 'swipe', 'back'].includes(details.reason))) {
          details.cancel()
          ask()
        } else onClose()
      }}
      onOpenChangeComplete={(o) => !o && onClosed()}
    >
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent className={className ? `aina-dialog ${className}` : 'aina-dialog'} finalFocus={finalFocus}>
        <DialogTitle className="aina-dialog-title">{title}</DialogTitle>
        <div className="aina-dialog-body">{children(setDirty)}</div>
        {/* In here, so that it lies over this dialog. */}
        {question}
        {/* Last, so opening it puts the focus in the first field; the style sheet puts it at the top. */}
        <DialogClose render={<IconButton label={text.discard.close} className="aina-dialog-close" />}>
          <AinaIcon name="close" />
        </DialogClose>
      </SheetContent>
    </SheetDialog>
  )
}
