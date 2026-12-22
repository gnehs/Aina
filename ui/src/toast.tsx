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
import CircleAlert from 'lucide-react/icons/circle-alert'
import CircleCheck from 'lucide-react/icons/circle-check'
import Info from 'lucide-react/icons/info'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import X from 'lucide-react/icons/x'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, IconButton } from './Button'
import { text } from './text'
import type { ToastOptions } from './types'

const icons = { success: CircleCheck, warning: TriangleAlert, error: CircleAlert } as const
const iconOf = (type: string | undefined) =>
  type === 'success' || type === 'warning' || type === 'error' ? icons[type] : Info

/** Its own queue, so a page that shows toasts of its own never shows these twice. */
let toaster: Toaster<ReactNode> | null = null

/** The region is put on the page with the first toast, so an app only ever calls a function. */
function start() {
  const made = createToaster()
  const host = document.createElement('div')
  document.body.append(host)
  createRoot(host).render(
    <ToastRegion toaster={made} className="aina-toasts" side="top" maxVisible={3} aria-label={text.toasts}>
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
              <X />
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
  toaster(title, options)
}
