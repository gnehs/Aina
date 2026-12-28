import './base.css'
import './Overlay.css'
import {
  DialogClose as BaseClose,
  DialogBackdrop,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@ui-sdk/react/dialog'
import { useRef } from 'react'
import { Button, IconButton } from './Button'
import { firstFocus } from './first-focus'
import { Close } from './glyphs'
import { Opened, Over } from './Over'
import { SheetContent, SheetDialog } from './sheet'
import { text } from './text'
import type { ButtonProps, DialogProps } from './types'

export function Dialog({ trigger, open, onOpenChange, onClosed, title, description, wide, children }: DialogProps) {
  const body = useRef<HTMLDivElement>(null)
  return (
    <SheetDialog open={open} onOpenChange={(o) => onOpenChange?.(o)} onOpenChangeComplete={(o) => !o && onClosed?.()}>
      {trigger ? <DialogTrigger render={trigger} /> : null}
      <Over>
        <DialogBackdrop className="aina-backdrop" />
        <SheetContent
          className="aina-dialog"
          initialFocus={() => firstFocus(body.current?.closest<HTMLElement>('.aina-dialog') ?? null)}
          data-wide={wide || undefined}
        >
          <DialogTitle className="aina-dialog-title">{title}</DialogTitle>
          {description ? (
            <DialogDescription className="aina-dialog-description">{description}</DialogDescription>
          ) : null}
          <div className="aina-dialog-body" ref={body}>
            <Opened>{children}</Opened>
          </div>
          {/* Last, so opening it puts the focus in the first field; the style sheet puts it at the top. */}
          <BaseClose render={<IconButton label={text.closeDialog} className="aina-dialog-close" />}>
            <Close />
          </BaseClose>
        </SheetContent>
      </Over>
    </SheetDialog>
  )
}

export function DialogClose(props: ButtonProps) {
  return <BaseClose render={<Button {...props} />} />
}
