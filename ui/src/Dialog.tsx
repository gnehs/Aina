import './base.css'
import './Overlay.css'
import {
  Dialog as Base,
  DialogClose as BaseClose,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@ui-sdk/react/dialog'
import { useRef } from 'react'
import { Button, IconButton } from './Button'
import { firstFocus } from './first-focus'
import { Close } from './glyphs'
import { Opened, Over } from './Over'
import { text } from './text'
import type { ButtonProps, DialogProps } from './types'

export function Dialog({ trigger, open, onOpenChange, onClosed, title, description, wide, children }: DialogProps) {
  const box = useRef<HTMLDivElement>(null)
  return (
    <Base
      open={open}
      onOpenChange={(o) => onOpenChange?.(o)}
      onOpenChangeComplete={(o) => !o && onClosed?.()}
      presentation="auto"
    >
      {trigger ? <DialogTrigger render={trigger} /> : null}
      <Over>
        <DialogBackdrop className="aina-backdrop" />
        <DialogContent
          ref={box}
          className="aina-dialog"
          initialFocus={() => firstFocus(box.current)}
          data-wide={wide || undefined}
        >
          <DialogTitle className="aina-dialog-title">{title}</DialogTitle>
          {description ? (
            <DialogDescription className="aina-dialog-description">{description}</DialogDescription>
          ) : null}
          <div className="aina-dialog-body">
            <Opened>{children}</Opened>
          </div>
          {/* Last, so opening it puts the focus in the first field; the style sheet puts it at the top. */}
          <BaseClose render={<IconButton label={text.closeDialog} className="aina-dialog-close" />}>
            <Close />
          </BaseClose>
        </DialogContent>
      </Over>
    </Base>
  )
}

export function DialogClose(props: ButtonProps) {
  return <BaseClose render={<Button {...props} />} />
}
