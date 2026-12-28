import './base.css'
import './Layout.css'
import './Overlay.css'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@ui-sdk/react/alert-dialog'
import { Button } from './Button'
import { Over } from './Over'
import { text } from './text'
import type { ConfirmDialogProps } from './types'

export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  confirm,
  danger,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => onOpenChange?.(o)}>
      {trigger ? <AlertDialogTrigger render={trigger} /> : null}
      <Over>
        <AlertDialogBackdrop className="aina-backdrop" />
        <AlertDialogContent className="aina-dialog">
          <AlertDialogTitle className="aina-dialog-title">{title}</AlertDialogTitle>
          {description ? (
            <AlertDialogDescription className="aina-dialog-description">{description}</AlertDialogDescription>
          ) : null}
          <div className="aina-dialog-body aina-inline" data-end="">
            <AlertDialogClose render={<Button autoFocus />}>{text.cancel}</AlertDialogClose>
            <AlertDialogClose render={<Button variant="primary" danger={danger} onClick={onConfirm} />}>
              {confirm}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </Over>
    </AlertDialog>
  )
}
