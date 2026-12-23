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
import { notify, takeBack } from '../../state/feedback'
import { openSettings } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

const t = text.settings
const NOTICE = 'way-in'
const leaving = createAlertDialogController<{ leave: () => void }>()

/** Asks first when nothing would let the person back in; with a way to log in it just leaves. */
export function leaveSafely(canLogIn: boolean, leave: () => void) {
  if (canLogIn) leave()
  else leaving.open({ payload: { leave } })
}

/**
 * For someone in by a link alone, such as the first admin: without a password or a passkey they are out for
 * good once they log out. It says so when Aina opens, stops nothing, and stops only the logging out.
 */
export function WayIn() {
  const missing = useWorkspace((s) => s.me?.canLogIn === false)
  useEffect(() => {
    if (!missing) return
    notify(t.noWayInTitle, {
      id: NOTICE,
      type: 'warning',
      description: t.noWayIn,
      duration: 20_000,
      action: { label: t.setWayIn, onAction: () => openSettings('login') },
    })
    return () => void takeBack(NOTICE)
  }, [missing])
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
