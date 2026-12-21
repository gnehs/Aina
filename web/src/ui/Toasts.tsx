import { Toast, ToastAction, ToastClose, ToastDescription, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { text as t } from '../text'
import { useIsWide } from './hooks'

const typeIcon = { success: CircleCheck, error: CircleAlert, warning: TriangleAlert } as const

export function Toasts() {
  const wide = useIsWide()
  return (
    <ToastRegion
      className="toast-region"
      side="bottom"
      align="end"
      maxVisible={wide ? 3 : 2}
      aria-label={t.toast.region}
    >
      {(item) => {
        const Icon = item.type && item.type in typeIcon ? typeIcon[item.type as keyof typeof typeIcon] : Info
        return (
          <Toast className="toast">
            <Icon className="toast-icon" size={18} strokeWidth={2} aria-hidden="true" />
            <div className="toast-body">
              <ToastTitle className="toast-title" />
              {item.description ? <ToastDescription className="toast-description" /> : null}
            </div>
            {item.action ? <ToastAction className="button small toast-action" /> : null}
            <ToastClose className="icon-button small toast-close" aria-label={t.toast.close}>
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </ToastClose>
          </Toast>
        )
      }}
    </ToastRegion>
  )
}
