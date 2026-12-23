import { Button, Inline } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createAlertDialogController,
} from '@ui-sdk/react/alert-dialog'
import { useEffect } from 'react'
import { api } from '../../api/client'
import { notify, takeBack } from '../../state/feedback'
import { openSettings, useSettingsSection } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

const t = text.settings
const NOTICE = 'aina-way-in'
const leaving = createAlertDialogController<{ leave: () => void }>()

/** Asks first when nothing would let the person back in; with a way to log in it just leaves. */
export async function leaveSafely(leave: () => void) {
  // It may have been set since, in another tab or on another device.
  const me = await api.call('account.me', {}).catch(() => null)
  if (me?.canLogIn === false) leaving.open({ payload: { leave } })
  else leave()
}

/**
 * For someone in by a link alone, such as the first admin: without a password or a passkey they are out for
 * good once they log out. It says so once in each tab and at 登入方式 in the settings, and is in the way of
 * nothing but the logging out: the settings fill a phone, where the notice would lie over their way back.
 */
export function WayIn() {
  const missing = useWorkspace((s) => s.me?.canLogIn === false)
  const inSettings = useSettingsSection() !== null
  useEffect(() => {
    if (!missing || inSettings) return takeBack(NOTICE)
    if (sessionStorage.getItem(NOTICE)) return
    sessionStorage.setItem(NOTICE, 'said')
    notify(t.noWayInTitle, {
      id: NOTICE,
      type: 'warning',
      description: t.noWayIn,
      duration: 12_000,
      action: { label: t.setWayIn, onAction: () => openSettings('login') },
    })
  }, [missing, inSettings])
  return (
    <AlertDialog controller={leaving}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent<{ leave: () => void }> className="aina-dialog">
        {({ payload }) => (
          <>
            <AlertDialogTitle className="aina-dialog-title">{t.leaveTitle}</AlertDialogTitle>
            <AlertDialogDescription className="aina-dialog-description">{t.leaveBody}</AlertDialogDescription>
            <Inline end>
              <AlertDialogClose render={<Button variant="ghost" danger onClick={() => payload?.leave()} />}>
                {t.leaveAnyway}
              </AlertDialogClose>
              <AlertDialogClose render={<Button variant="primary" onClick={() => openSettings('login')} />}>
                {t.setWayIn}
              </AlertDialogClose>
            </Inline>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
