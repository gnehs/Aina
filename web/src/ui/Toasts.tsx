import { AinaIcon, Button, IconButton } from '@aina/ui'
import { Toast, ToastAction, ToastClose, ToastDescription, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { isValidElement } from 'react'
import { text as t } from '../text'
import { useIsWide } from './hooks'

/** One at a time on a phone, where three would take half the screen. `data` may be an agent's avatar, for what an agent did: it stands where the icon would. */
export function Toasts() {
  return (
    <ToastRegion
      className="aina-toasts"
      side="bottom"
      align="end"
      maxVisible={useIsWide() ? 3 : 1}
      aria-label={t.toast.region}
    >
      {(item) => (
        <Toast className="aina-toast">
          {isValidElement(item.data) ? (
            item.data
          ) : (
            <AinaIcon
              name={
                item.type === 'success'
                  ? 'check-circle'
                  : item.type === 'warning'
                    ? 'danger-triangle'
                    : item.type === 'error'
                      ? 'danger-circle'
                      : 'info-circle'
              }
            />
          )}
          <div>
            <ToastTitle className="aina-toast-title" />
            {item.description ? <ToastDescription className="aina-toast-description" /> : null}
          </div>
          {item.action ? <ToastAction render={<Button small />} /> : null}
          <ToastClose render={<IconButton small label={t.toast.close} />}>
            <AinaIcon name="close" />
          </ToastClose>
        </Toast>
      )}
    </ToastRegion>
  )
}
