import './base.css'
import './Overlay.css'
import {
  createToaster,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  type Toaster,
  ToastRegion,
  ToastTitle,
} from '@ui-sdk/react/toast'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, IconButton } from './Button'
import { CheckCircle, Close, DangerCircle, DangerTriangle, InfoCircle } from './glyphs'
import { text } from './text'
import type { ToastOptions } from './types'

const icons = { success: CheckCircle, warning: DangerTriangle, error: DangerCircle } as const
const iconOf = (type: string | undefined) =>
  type === 'success' || type === 'warning' || type === 'error' ? icons[type] : InfoCircle

/** Its own queue, so a page that shows toasts of its own never shows these twice. */
let toaster: Toaster<ReactNode> | null = null

/** The region is put on the page with the first toast, so an app only ever calls a function. */
function start() {
  const made = createToaster()
  const host = document.createElement('div')
  document.body.append(host)
  createRoot(host).render(
    <ToastRegion toaster={made} className="aina-toasts" side="bottom" maxVisible={3} aria-label={text.toasts}>
      {(item) => {
        const Icon = iconOf(item.type)
        return (
          <Toast className="aina-toast">
            <Icon />
            <div>
              <ToastTitle className="aina-toast-title" />
              {item.description ? <ToastDescription className="aina-toast-description" /> : null}
            </div>
            {item.action ? <ToastAction render={<Button small />} /> : null}
            <ToastClose render={<IconButton small label={text.closeToast} />}>
              <Close />
            </ToastClose>
          </Toast>
        )
      }}
    </ToastRegion>,
  )
  return made
}

export function toast(title: string, options: ToastOptions = {}) {
  toaster ??= start()
  toaster(title, {
    ...options,
    duration: options.type === 'error' ? Number.POSITIVE_INFINITY : options.action ? 8000 : 5000,
  })
}
